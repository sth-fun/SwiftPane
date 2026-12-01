use crate::models::{UpdateCheckResult, UpdateProgressEvent};
use crate::AppRuntimeState;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::ffi::OsString;
use std::fs::{self, OpenOptions};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE};

const PRIMARY_FEED_URL: &str = "https://swiftpane.sthfun.app/api/latest-release";
const GITHUB_FALLBACK_URL: &str = "https://api.github.com/repos/sth-fun/SwiftPane/releases/latest";
const ALLOWED_DOWNLOAD_PREFIX: &str = "https://github.com/sth-fun/SwiftPane/releases/download/";
const ALLOWED_PROXY_DOWNLOAD_PREFIX: &str = "https://swiftpane.sthfun.app/downloads/";
const ALLOWED_RELEASE_PREFIX: &str = "https://github.com/sth-fun/SwiftPane/releases/";
const DEFAULT_RELEASES_URL: &str = "https://github.com/sth-fun/SwiftPane/releases";
const MAX_UPDATE_BYTES: u64 = 100 * 1024 * 1024;
const FINISH_UPDATE_FLAG: &str = "--finish-update";
const USER_AGENT: &str = concat!("SwiftPane/", env!("CARGO_PKG_VERSION"));
const UPDATE_PROGRESS_EVENT: &str = "update:progress";
const PROCESS_WAIT_TIMEOUT_MS: u32 = 10_000;
const CLEANUP_RETRY_COUNT: usize = 10;
const CLEANUP_RETRY_DELAY_MS: u64 = 150;

static UPDATE_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

struct UpdateLockGuard {
    armed: bool,
}

impl UpdateLockGuard {
    fn try_acquire() -> Result<Self, String> {
        if UPDATE_IN_PROGRESS
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err("An update is already in progress".to_string());
        }
        Ok(Self { armed: true })
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for UpdateLockGuard {
    fn drop(&mut self) {
        if self.armed {
            UPDATE_IN_PROGRESS.store(false, Ordering::SeqCst);
        }
    }
}

struct HandleGuard(HANDLE);

impl Drop for HandleGuard {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RemoteRelease {
    version: String,
    build_number: u64,
    release_name: String,
    published_at: String,
    release_url: String,
    asset_name: String,
    asset_size: u64,
    download_url: String,
    sha256: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkerFeedResponse {
    #[serde(default)]
    tag: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    build_number: u64,
    #[serde(default)]
    name: String,
    #[serde(default)]
    published_at: String,
    #[serde(default)]
    release_url: String,
    #[serde(default)]
    assets: HashMap<String, WorkerFeedAsset>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkerFeedAsset {
    #[serde(default)]
    name: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    url: String,
    #[serde(default)]
    proxy_url: String,
    #[serde(default)]
    sha256: String,
}

#[derive(Debug, Deserialize)]
struct GitHubReleaseResponse {
    #[serde(default)]
    tag_name: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    html_url: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<GitHubReleaseAsset>,
}

#[derive(Debug, Deserialize)]
struct GitHubReleaseAsset {
    #[serde(default)]
    name: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    browser_download_url: String,
    #[serde(default)]
    digest: Option<String>,
}

fn current_arch_key() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "amd64"
    }
}

fn current_build_number() -> u64 {
    env!("SWIFTPANE_BUILD_NUMBER")
        .trim()
        .parse::<u64>()
        .unwrap_or(0)
}

fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let trimmed = raw.trim();
    let without_v = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    let core = without_v.split(['-', '+']).next().unwrap_or("").trim();
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

fn is_newer_release(cur_ver: &str, cur_build: u64, remote_ver: &str, remote_build: u64) -> bool {
    let Some(c_ver) = parse_semver(cur_ver) else {
        return false;
    };
    let Some(r_ver) = parse_semver(remote_ver) else {
        return false;
    };
    if r_ver != c_ver {
        return r_ver > c_ver;
    }
    cur_build > 0 && remote_build > cur_build
}

fn validate_download_url(url: &str) -> Result<(), String> {
    if url.trim() != url
        || url.chars().any(|c| c.is_whitespace() || c.is_control())
        || url.contains("..")
        || url.contains('?')
        || url.contains('#')
    {
        return Err("Invalid update download URL".to_string());
    }
    if !url.starts_with(ALLOWED_PROXY_DOWNLOAD_PREFIX) && !url.starts_with(ALLOWED_DOWNLOAD_PREFIX)
    {
        return Err("Untrusted update download URL".to_string());
    }
    if !url.to_ascii_lowercase().ends_with(".exe") {
        return Err("Update asset is not a Windows executable".to_string());
    }
    Ok(())
}

fn sanitize_release_url(url: &str) -> String {
    let trimmed = url.trim();
    if trimmed.starts_with(ALLOWED_RELEASE_PREFIX)
        && !trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        trimmed.to_string()
    } else {
        DEFAULT_RELEASES_URL.to_string()
    }
}

fn validate_sha256_hex(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let hex_part = if let Some(prefix) = trimmed.get(..7) {
        if prefix.eq_ignore_ascii_case("sha256:") {
            trimmed[7..].trim()
        } else {
            trimmed
        }
    } else {
        trimmed
    };
    if hex_part.len() != 64 || !hex_part.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    Some(hex_part.to_ascii_lowercase())
}

fn extract_build_number(text: &str) -> u64 {
    let lower = text.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let needle = b"build";
    let mut i = 0;
    while i + needle.len() < bytes.len() {
        if &bytes[i..i + needle.len()] == needle {
            let mut j = i + needle.len();
            while j < bytes.len() && matches!(bytes[j], b' ' | b'-' | b'_' | b':') {
                j += 1;
            }
            let start = j;
            while j < bytes.len() && bytes[j].is_ascii_digit() {
                j += 1;
            }
            if j > start {
                if let Ok(parsed) = lower[start..j].parse::<u64>() {
                    return parsed;
                }
            }
        }
        i += 1;
    }
    0
}

fn parse_worker_feed(body: &str, arch_key: &str) -> Result<RemoteRelease, String> {
    let feed: WorkerFeedResponse =
        serde_json::from_str(body).map_err(|e| format!("Invalid update feed JSON: {e}"))?;
    let asset = feed
        .assets
        .get(arch_key)
        .ok_or_else(|| format!("Update feed missing binary for {arch_key}"))?;

    let raw_version = if feed.version.trim().is_empty() {
        feed.tag.trim()
    } else {
        feed.version.trim()
    };
    let (maj, min, patch) =
        parse_semver(raw_version).ok_or_else(|| "Invalid version in update feed".to_string())?;
    let normalized_version = format!("{maj}.{min}.{patch}");
    let build_number = if feed.build_number > 0 {
        feed.build_number
    } else {
        let from_name = extract_build_number(&feed.name);
        if from_name > 0 {
            from_name
        } else {
            extract_build_number(&asset.name)
        }
    };
    let release_name = if feed.name.trim().is_empty() {
        format!("SwiftPane v{normalized_version}")
    } else {
        feed.name.trim().to_string()
    };
    let sha256 = validate_sha256_hex(&asset.sha256).unwrap_or_default();
    let raw_proxy_url = asset.proxy_url.trim();
    let download_url = if !raw_proxy_url.is_empty() && validate_download_url(raw_proxy_url).is_ok()
    {
        raw_proxy_url.to_string()
    } else {
        asset.url.trim().to_string()
    };

    Ok(RemoteRelease {
        version: normalized_version,
        build_number,
        release_name,
        published_at: feed.published_at,
        release_url: sanitize_release_url(&feed.release_url),
        asset_name: asset.name.clone(),
        asset_size: asset.size,
        download_url,
        sha256,
    })
}

fn parse_github_release(body: &str, arch_key: &str) -> Result<RemoteRelease, String> {
    let release: GitHubReleaseResponse =
        serde_json::from_str(body).map_err(|e| format!("Invalid GitHub release JSON: {e}"))?;
    if release.draft || release.prerelease {
        return Err("Latest GitHub release is not stable".to_string());
    }
    let suffix = format!("windows-{arch_key}.exe");
    let asset = release
        .assets
        .iter()
        .find(|item| item.name.to_ascii_lowercase().ends_with(&suffix))
        .ok_or_else(|| format!("Release missing binary for {arch_key}"))?;

    let (maj, min, patch) = parse_semver(&release.tag_name)
        .ok_or_else(|| "Invalid tag version in GitHub release".to_string())?;
    let normalized_version = format!("{maj}.{min}.{patch}");
    let raw_name = release.name.as_deref().unwrap_or("").trim();
    let release_name = if raw_name.is_empty() {
        format!("SwiftPane v{normalized_version}")
    } else {
        raw_name.to_string()
    };
    let build_number = {
        let from_name = extract_build_number(&release_name);
        if from_name > 0 {
            from_name
        } else {
            extract_build_number(&asset.name)
        }
    };
    let sha256 = asset
        .digest
        .as_deref()
        .and_then(validate_sha256_hex)
        .unwrap_or_default();

    Ok(RemoteRelease {
        version: normalized_version,
        build_number,
        release_name,
        published_at: release.published_at.unwrap_or_default(),
        release_url: sanitize_release_url(&release.html_url),
        asset_name: asset.name.clone(),
        asset_size: asset.size,
        download_url: asset.browser_download_url.trim().to_string(),
        sha256,
    })
}

fn parse_finish_update_pid(args: &[String]) -> Option<u32> {
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        if arg == FINISH_UPDATE_FLAG {
            let pid_str = iter.next()?;
            let pid = pid_str.trim().parse::<u32>().ok()?;
            return (pid != 0).then_some(pid);
        }
    }
    None
}

fn sibling_update_paths(exe_path: &Path) -> (PathBuf, PathBuf) {
    let mut new_os = OsString::from(exe_path.as_os_str());
    new_os.push(".new");
    let mut old_os = OsString::from(exe_path.as_os_str());
    old_os.push(".old");
    (PathBuf::from(new_os), PathBuf::from(old_os))
}

fn can_write_to_exe_dir(exe_path: &Path) -> bool {
    let Some(dir) = exe_path.parent() else {
        return false;
    };
    let probe = dir.join(format!(".swiftpane-update-probe-{}", std::process::id()));
    match OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(file) => {
            drop(file);
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

fn swap_executable_files(current_exe: &Path, new_exe: &Path, old_exe: &Path) -> Result<(), String> {
    if !new_exe.is_file() {
        return Err("Downloaded update executable is missing".to_string());
    }
    if old_exe.exists() {
        fs::remove_file(old_exe)
            .map_err(|e| format!("Failed to remove stale backup executable: {e}"))?;
    }
    fs::rename(current_exe, old_exe)
        .map_err(|e| format!("Failed to move current executable aside: {e}"))?;
    if let Err(err) = fs::rename(new_exe, current_exe) {
        let _ = fs::rename(old_exe, current_exe);
        return Err(format!(
            "Failed to move updated executable into place: {err}"
        ));
    }
    Ok(())
}

fn wait_for_process_exit(pid: u32, timeout_ms: u32) {
    if pid == 0 || pid == std::process::id() {
        return;
    }
    if let Ok(handle) = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, pid) } {
        let guard = HandleGuard(handle);
        if !guard.0.is_invalid() {
            unsafe {
                let _ = WaitForSingleObject(guard.0, timeout_ms);
            }
        }
    }
}

fn remove_file_with_retry(path: &Path) {
    for attempt in 0..CLEANUP_RETRY_COUNT {
        if !path.exists() {
            return;
        }
        if fs::remove_file(path).is_ok() {
            return;
        }
        if attempt + 1 < CLEANUP_RETRY_COUNT {
            std::thread::sleep(Duration::from_millis(CLEANUP_RETRY_DELAY_MS));
        }
    }
}

pub fn handle_post_update_startup() {
    let args: Vec<String> = std::env::args().collect();
    if let Some(old_pid) = parse_finish_update_pid(&args) {
        wait_for_process_exit(old_pid, PROCESS_WAIT_TIMEOUT_MS);
        if let Ok(exe_path) = std::env::current_exe() {
            let (new_exe, old_exe) = sibling_update_paths(&exe_path);
            remove_file_with_retry(&old_exe);
            if new_exe.exists() {
                let _ = fs::remove_file(&new_exe);
            }
        }
        return;
    }

    if let Ok(exe_path) = std::env::current_exe() {
        let (_, old_exe) = sibling_update_paths(&exe_path);
        if old_exe.exists() {
            let _ = fs::remove_file(&old_exe);
        }
    }
}

fn build_http_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {e}"))
}

async fn fetch_remote_release(
    client: &reqwest::Client,
    arch_key: &str,
) -> Result<RemoteRelease, String> {
    let primary = async {
        let resp = client
            .get(PRIMARY_FEED_URL)
            .send()
            .await
            .map_err(|e| format!("Failed to reach update server: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Update server returned HTTP {}", resp.status()));
        }
        let body = resp
            .text()
            .await
            .map_err(|e| format!("Failed to read update response: {e}"))?;
        parse_worker_feed(&body, arch_key)
    }
    .await;

    if let Ok(release) = primary {
        return Ok(release);
    }

    let fallback_resp = client
        .get(GITHUB_FALLBACK_URL)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Failed to reach GitHub Releases API: {e}"))?;
    if !fallback_resp.status().is_success() {
        return Err(format!(
            "GitHub Releases API returned HTTP {}",
            fallback_resp.status()
        ));
    }
    let body = fallback_resp
        .text()
        .await
        .map_err(|e| format!("Failed to read GitHub release response: {e}"))?;
    parse_github_release(&body, arch_key)
}

#[tauri::command]
pub async fn check_for_update() -> Result<UpdateCheckResult, String> {
    let client = build_http_client(12)?;
    let arch_key = current_arch_key();
    let release = fetch_remote_release(&client, arch_key).await?;

    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let current_build = current_build_number();
    let update_available = is_newer_release(
        &current_version,
        current_build,
        &release.version,
        release.build_number,
    );

    let dir_writable = tokio::task::spawn_blocking(|| {
        std::env::current_exe()
            .map(|exe| can_write_to_exe_dir(&exe))
            .unwrap_or(false)
    })
    .await
    .unwrap_or(false);

    let can_self_update = dir_writable
        && !release.sha256.is_empty()
        && validate_download_url(&release.download_url).is_ok();

    Ok(UpdateCheckResult {
        update_available,
        current_version,
        current_build,
        latest_version: release.version,
        latest_build: release.build_number,
        release_name: release.release_name,
        published_at: release.published_at,
        release_url: release.release_url,
        asset_name: release.asset_name,
        asset_size: release.asset_size,
        download_url: release.download_url,
        sha256: release.sha256,
        can_self_update,
    })
}

fn emit_progress(
    app: &AppHandle,
    stage: &str,
    downloaded_bytes: u64,
    total_bytes: u64,
    percent: u8,
) {
    let _ = app.emit(
        UPDATE_PROGRESS_EVENT,
        UpdateProgressEvent {
            stage: stage.to_string(),
            downloaded_bytes,
            total_bytes,
            percent,
        },
    );
}

fn bytes_to_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

async fn download_and_verify_exe(
    app: &AppHandle,
    download_url: &str,
    expected_sha256: &str,
    expected_size: u64,
    new_exe: &Path,
) -> Result<(), String> {
    let client = build_http_client(300)?;
    let mut resp = client
        .get(download_url)
        .send()
        .await
        .map_err(|e| format!("Failed to download update: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Download failed with HTTP {}", resp.status()));
    }
    if resp.url().scheme() != "https" {
        return Err("Update download redirected to a non-HTTPS URL".to_string());
    }

    let total_bytes = resp.content_length().unwrap_or(expected_size);
    if total_bytes > MAX_UPDATE_BYTES {
        return Err("Update binary exceeds maximum allowed size".to_string());
    }

    if new_exe.exists() {
        let _ = tokio::fs::remove_file(new_exe).await;
    }

    let mut file = tokio::fs::File::create(new_exe)
        .await
        .map_err(|e| format!("Failed to create temporary update file: {e}"))?;

    emit_progress(app, "downloading", 0, total_bytes, 0);

    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut last_pct: u8 = 0;
    let mut last_emit = Instant::now();

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("Download interrupted: {e}"))?
    {
        downloaded = downloaded
            .checked_add(chunk.len() as u64)
            .ok_or_else(|| "Download size overflow".to_string())?;
        if downloaded > MAX_UPDATE_BYTES {
            return Err("Downloaded file exceeds maximum allowed size".to_string());
        }
        hasher.update(&chunk);
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("Failed to write update file: {e}"))?;

        let pct = downloaded
            .saturating_mul(100)
            .checked_div(total_bytes)
            .unwrap_or(0)
            .min(100) as u8;
        if pct > last_pct || last_emit.elapsed() >= Duration::from_millis(80) {
            emit_progress(app, "downloading", downloaded, total_bytes, pct);
            last_pct = pct;
            last_emit = Instant::now();
        }
    }

    if downloaded == 0 {
        return Err("Downloaded update file is empty".to_string());
    }

    file.flush()
        .await
        .map_err(|e| format!("Failed to flush update file: {e}"))?;
    file.sync_all()
        .await
        .map_err(|e| format!("Failed to sync update file: {e}"))?;
    drop(file);

    emit_progress(
        app,
        "verifying",
        downloaded,
        downloaded.max(total_bytes),
        100,
    );

    let actual_sha256 = bytes_to_hex(&hasher.finalize());
    if actual_sha256 != expected_sha256 {
        return Err("Update checksum verification failed".to_string());
    }

    Ok(())
}

#[tauri::command]
pub async fn download_and_install_update(
    app: AppHandle,
    download_url: String,
    expected_sha256: String,
    expected_size: u64,
) -> Result<(), String> {
    let mut lock = UpdateLockGuard::try_acquire()?;
    validate_download_url(&download_url)?;
    let normalized_sha256 = validate_sha256_hex(&expected_sha256)
        .ok_or_else(|| "Missing or invalid SHA-256 checksum for update".to_string())?;
    if expected_size > MAX_UPDATE_BYTES {
        return Err("Update binary exceeds maximum allowed size".to_string());
    }

    let (current_exe, new_exe, old_exe) = tokio::task::spawn_blocking(|| {
        let exe = std::env::current_exe()
            .map_err(|e| format!("Failed to locate current executable: {e}"))?;
        if !can_write_to_exe_dir(&exe) {
            return Err("Current directory is read-only; download update manually".to_string());
        }
        let (new_path, old_path) = sibling_update_paths(&exe);
        Ok((exe, new_path, old_path))
    })
    .await
    .map_err(|e| format!("Update preparation failed: {e}"))??;

    if let Err(err) = download_and_verify_exe(
        &app,
        &download_url,
        &normalized_sha256,
        expected_size,
        &new_exe,
    )
    .await
    {
        let _ = tokio::fs::remove_file(&new_exe).await;
        return Err(err);
    }

    emit_progress(&app, "installing", expected_size, expected_size, 100);

    tokio::task::spawn_blocking(move || {
        swap_executable_files(&current_exe, &new_exe, &old_exe)?;
        let pid_arg = std::process::id().to_string();
        if let Err(err) = Command::new(&current_exe)
            .args([FINISH_UPDATE_FLAG, &pid_arg])
            .spawn()
        {
            let _ = fs::rename(&current_exe, &new_exe);
            let _ = fs::rename(&old_exe, &current_exe);
            let _ = fs::remove_file(&new_exe);
            return Err(format!("Failed to launch updated executable: {err}"));
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Update install worker failed: {e}"))??;

    emit_progress(&app, "restarting", expected_size, expected_size, 100);
    app.state::<AppRuntimeState>()
        .is_quitting
        .store(true, Ordering::Relaxed);
    lock.disarm();

    let app_for_exit = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(250)).await;
        app_for_exit.exit(0);
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "swiftpane-updater-test-{label}-{}-{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn parse_semver_handles_prefixes_and_invalid_inputs() {
        assert_eq!(parse_semver("0.1.0"), Some((0, 1, 0)));
        assert_eq!(parse_semver(" v1.2.3 "), Some((1, 2, 3)));
        assert_eq!(parse_semver("V2.0.1-rc.1+build.5"), Some((2, 0, 1)));
        assert_eq!(parse_semver("1.2"), None);
        assert_eq!(parse_semver("1.2.3.4"), None);
        assert_eq!(parse_semver("1.2.a"), None);
    }

    #[test]
    fn is_newer_release_compares_semver_then_build_number() {
        assert!(is_newer_release("0.1.0", 60, "0.2.0", 1));
        assert!(is_newer_release("0.1.0", 60, "0.1.1", 60));
        assert!(!is_newer_release("0.2.0", 1, "0.1.9", 999));

        // Same SemVer falls back to positive build comparison
        assert!(is_newer_release("0.1.0", 60, "0.1.0", 61));
        assert!(!is_newer_release("0.1.0", 60, "0.1.0", 60));
        assert!(!is_newer_release("0.1.0", 60, "0.1.0", 59));

        // Local dev builds (build 0) do not trigger same-SemVer updates
        assert!(!is_newer_release("0.1.0", 0, "0.1.0", 99));
        assert!(is_newer_release("0.1.0", 0, "0.1.1", 99));
    }

    #[test]
    fn validate_download_url_restricts_prefix_extension_and_chars() {
        assert!(validate_download_url(
            "https://swiftpane.sthfun.app/downloads/v0.1.2/swift-pane-v0.1.2-build80-windows-amd64.exe"
        )
        .is_ok());
        assert!(validate_download_url(
            "https://github.com/sth-fun/SwiftPane/releases/download/v0.1.0/swift-pane-v0.1.0-build60-windows-amd64.exe"
        )
        .is_ok());
        assert!(validate_download_url(
            "http://github.com/sth-fun/SwiftPane/releases/download/v0.1.0/app.exe"
        )
        .is_err());
        assert!(validate_download_url(
            "https://evil.example.com/sth-fun/SwiftPane/releases/download/v0.1.0/app.exe"
        )
        .is_err());
        assert!(validate_download_url(
            "https://swiftpane.sthfun.app/downloads/v0.1.2/../v0.1.1/app.exe"
        )
        .is_err());
        assert!(validate_download_url(
            "https://swiftpane.sthfun.app/downloads/v0.1.2/app.exe?foo=1"
        )
        .is_err());
        assert!(validate_download_url(
            "https://swiftpane.sthfun.app/downloads/v0.1.2/app.exe#frag"
        )
        .is_err());
        assert!(validate_download_url(
            "https://github.com/sth-fun/SwiftPane/releases/download/v0.1.0/app.zip"
        )
        .is_err());
        assert!(validate_download_url(
            "https://github.com/sth-fun/SwiftPane/releases/download/v0.1.0/app.exe "
        )
        .is_err());
    }

    #[test]
    fn validate_sha256_hex_normalizes_and_validates() {
        let upper = "ABCDEF0123456789".repeat(4);
        assert_eq!(
            validate_sha256_hex(&upper),
            Some(upper.to_ascii_lowercase())
        );
        assert_eq!(
            validate_sha256_hex(&format!("sha256:{upper}")),
            Some(upper.to_ascii_lowercase())
        );
        assert_eq!(validate_sha256_hex("short"), None);
        assert_eq!(validate_sha256_hex(&"z".repeat(64)), None);
    }

    #[test]
    fn parse_worker_feed_selects_arch_and_parses_fields() {
        let sha = "a".repeat(64);
        let json = format!(
            r#"{{
              "tag": "v0.2.0",
              "version": "0.2.0",
              "buildNumber": 75,
              "name": "SwiftPane v0.2.0 (build 75)",
              "publishedAt": "2026-12-01T00:00:00Z",
              "releaseUrl": "https://github.com/sth-fun/SwiftPane/releases/tag/v0.2.0",
              "assets": {{
                "amd64": {{
                  "name": "swift-pane-v0.2.0-build75-windows-amd64.exe",
                  "size": 7000000,
                  "url": "https://github.com/sth-fun/SwiftPane/releases/download/v0.2.0/swift-pane-v0.2.0-build75-windows-amd64.exe",
                  "proxyUrl": "https://swiftpane.sthfun.app/downloads/v0.2.0/swift-pane-v0.2.0-build75-windows-amd64.exe",
                  "sha256": "{sha}"
                }},
                "arm64": {{
                  "name": "swift-pane-v0.2.0-build75-windows-arm64.exe",
                  "size": 6500000,
                  "url": "https://github.com/sth-fun/SwiftPane/releases/download/v0.2.0/swift-pane-v0.2.0-build75-windows-arm64.exe",
                  "sha256": "{sha}"
                }}
              }}
            }}"#
        );

        let amd64 = parse_worker_feed(&json, "amd64").expect("parse amd64");
        assert_eq!(amd64.version, "0.2.0");
        assert_eq!(amd64.build_number, 75);
        assert_eq!(amd64.asset_size, 7_000_000);
        assert_eq!(
            amd64.download_url,
            "https://swiftpane.sthfun.app/downloads/v0.2.0/swift-pane-v0.2.0-build75-windows-amd64.exe"
        );
        assert_eq!(amd64.sha256, sha);

        let arm64 = parse_worker_feed(&json, "arm64").expect("parse arm64");
        assert!(arm64.asset_name.ends_with("windows-arm64.exe"));
        assert_eq!(arm64.asset_size, 6_500_000);
        assert_eq!(
            arm64.download_url,
            "https://github.com/sth-fun/SwiftPane/releases/download/v0.2.0/swift-pane-v0.2.0-build75-windows-arm64.exe"
        );

        assert!(parse_worker_feed(&json, "x86").is_err());
    }

    #[test]
    fn parse_github_release_extracts_build_and_digest() {
        let sha = "b".repeat(64);
        let json = format!(
            r#"{{
              "tag_name": "v0.1.2",
              "name": "SwiftPane v0.1.2 (build 64)",
              "published_at": "2026-12-01T00:00:00Z",
              "html_url": "https://github.com/sth-fun/SwiftPane/releases/tag/v0.1.2",
              "draft": false,
              "prerelease": false,
              "assets": [
                {{
                  "name": "swift-pane-v0.1.2-build64-windows-amd64.exe",
                  "size": 6745088,
                  "browser_download_url": "https://github.com/sth-fun/SwiftPane/releases/download/v0.1.2/swift-pane-v0.1.2-build64-windows-amd64.exe",
                  "digest": "sha256:{sha}"
                }}
              ]
            }}"#
        );
        let parsed = parse_github_release(&json, "amd64").expect("parse github");
        assert_eq!(parsed.version, "0.1.2");
        assert_eq!(parsed.build_number, 64);
        assert_eq!(parsed.sha256, sha);
    }

    #[test]
    fn parse_finish_update_pid_and_sibling_paths_work() {
        let args = vec![
            "swift-pane.exe".to_string(),
            "--finish-update".to_string(),
            "4321".to_string(),
        ];
        assert_eq!(parse_finish_update_pid(&args), Some(4321));
        assert_eq!(
            parse_finish_update_pid(&[
                "swift-pane.exe".to_string(),
                "--finish-update".to_string(),
                "0".to_string()
            ]),
            None
        );

        let exe = Path::new(r"C:\Tools\swift-pane.exe");
        let (new_p, old_p) = sibling_update_paths(exe);
        assert_eq!(new_p, Path::new(r"C:\Tools\swift-pane.exe.new"));
        assert_eq!(old_p, Path::new(r"C:\Tools\swift-pane.exe.old"));
    }

    #[test]
    fn swap_executable_files_swaps_and_rolls_back_on_error() {
        let dir = make_temp_dir("swap");
        let cur = dir.join("swift-pane.exe");
        let new = dir.join("swift-pane.exe.new");
        let old = dir.join("swift-pane.exe.old");

        fs::write(&cur, b"old-binary").expect("write cur");
        fs::write(&new, b"new-binary").expect("write new");

        swap_executable_files(&cur, &new, &old).expect("swap should succeed");
        assert_eq!(fs::read(&cur).expect("read swapped"), b"new-binary");
        assert_eq!(fs::read(&old).expect("read backup"), b"old-binary");
        assert!(!new.exists());

        // Missing new_exe returns error and keeps current executable intact
        let err = swap_executable_files(&cur, &new, &old);
        assert!(err.is_err());
        assert_eq!(fs::read(&cur).expect("cur still intact"), b"new-binary");

        let _ = fs::remove_dir_all(&dir);
    }
}
