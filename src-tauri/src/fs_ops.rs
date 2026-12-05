use crate::drives::is_internal_wsl_distro;
use crate::fs_scan::normalize_dir_path;
use crate::win_util::{
    create_shell_item, is_invalid_win_filename_char, is_reserved_dos_name, run_file_operation,
    run_sta, to_wide, OleGuard,
};
use serde::Serialize;
use std::ffi::c_void;
use std::fs::OpenOptions;
use std::io::ErrorKind;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;
use windows::core::{w, HRESULT, PCWSTR};
use windows::Win32::Foundation::{ERROR_CANCELLED, HWND};
use windows::Win32::System::Com::{CoTaskMemFree, IDataObject};
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{
    BHID_DataObject, IShellItemArray, SHCreateShellItemArrayFromIDLists, SHMultiFileProperties,
    SHOpenWithDialog, SHParseDisplayName, ShellExecuteExW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION,
    OAIF_ALLOW_REGISTRATION, OAIF_EXEC, OAIF_REGISTER_EXT, OPENASINFO, SEE_MASK_FLAG_NO_UI,
    SEE_MASK_INVOKEIDLIST, SHELLEXECUTEINFOW,
};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

fn transfer_items_sync(sources: &[String], dest_dir: &str, is_move: bool) -> Result<(), String> {
    if sources.is_empty() {
        return Ok(());
    }
    let op_name = if is_move { "Move" } else { "Copy" };
    let owned_sources = sources.to_vec();
    let owned_dest = dest_dir.to_string();
    run_file_operation(FOF_ALLOWUNDO, op_name, move |op| unsafe {
        let dest_item = create_shell_item(&owned_dest)?;
        for src in &owned_sources {
            let src_item = create_shell_item(src)?;
            if is_move {
                op.MoveItem(&src_item, &dest_item, PCWSTR::null(), None)
                    .map_err(|e| format!("Queue move '{}' failed: {}", src, e.message()))?;
            } else {
                op.CopyItem(&src_item, &dest_item, PCWSTR::null(), None)
                    .map_err(|e| format!("Queue copy '{}' failed: {}", src, e.message()))?;
            }
        }
        Ok(())
    })
}

pub(crate) fn copy_items_sync(sources: &[String], dest_dir: &str) -> Result<(), String> {
    transfer_items_sync(sources, dest_dir, false)
}

pub(crate) fn move_items_sync(sources: &[String], dest_dir: &str) -> Result<(), String> {
    transfer_items_sync(sources, dest_dir, true)
}

pub(crate) fn delete_items_sync(paths: &[String], permanent: bool) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    let owned_paths = paths.to_vec();
    let flags = if permanent {
        FOF_NOCONFIRMATION
    } else {
        FOF_ALLOWUNDO
    };
    run_file_operation(flags, "Delete", move |op| unsafe {
        for p in &owned_paths {
            let item = create_shell_item(p)?;
            op.DeleteItem(&item, None)
                .map_err(|e| format!("Queue delete '{}' failed: {}", p, e.message()))?;
        }
        Ok(())
    })
}

pub(crate) fn rename_item_sync(path: &str, new_name: &str) -> Result<(), String> {
    let trimmed = validate_entry_name(new_name, "File")?;
    let owned_path = path.to_string();
    run_file_operation(FOF_ALLOWUNDO, "Rename", move |op| unsafe {
        let item = create_shell_item(&owned_path)?;
        let wide_name = to_wide(&trimmed);
        op.RenameItem(&item, PCWSTR(wide_name.as_ptr()), None)
            .map_err(|e| format!("Queue rename failed: {}", e.message()))?;
        Ok(())
    })
}

#[tauri::command]
pub async fn copy_items(sources: Vec<String>, dest_dir: String) -> Result<(), String> {
    if sources.is_empty() {
        return Ok(());
    }
    tokio::task::spawn_blocking(move || {
        crate::vfs::registry::ProviderRegistry::global().copy_items(&sources, &dest_dir)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn move_items(sources: Vec<String>, dest_dir: String) -> Result<(), String> {
    if sources.is_empty() {
        return Ok(());
    }
    tokio::task::spawn_blocking(move || {
        crate::vfs::registry::ProviderRegistry::global().move_items(&sources, &dest_dir)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn delete_items(paths: Vec<String>, permanent: bool) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    tokio::task::spawn_blocking(move || {
        crate::vfs::registry::ProviderRegistry::global().delete_items(&paths, permanent)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn rename_item(path: String, new_name: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        crate::vfs::registry::ProviderRegistry::global().rename_item(&path, &new_name)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn validate_entry_name(name: &str, kind: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(format!("{} name cannot be empty", kind));
    }
    if trimmed == "." || trimmed == ".." {
        return Err(format!("Invalid {} name", kind.to_ascii_lowercase()));
    }
    if trimmed.chars().any(is_invalid_win_filename_char) {
        return Err(format!(
            "{} name contains invalid characters (< > : \" / \\ | ? *)",
            kind
        ));
    }
    if trimmed.ends_with(['.', ' ']) {
        return Err(format!("{} name cannot end with a dot or space", kind));
    }
    if is_reserved_dos_name(trimmed) {
        return Err(format!("{} name is a reserved Windows device name", kind));
    }
    Ok(trimmed.to_string())
}

pub(crate) fn create_folder_sync(parent: &str, name: &str) -> Result<String, String> {
    let trimmed = validate_entry_name(name, "Folder")?;
    let base = normalize_dir_path(parent);
    let target = Path::new(&base).join(&trimmed);
    std::fs::create_dir(&target).map_err(|e| format!("Create folder failed: {}", e))?;
    Ok(target.to_string_lossy().into_owned())
}

pub(crate) fn create_file_sync(parent: &str, name: &str) -> Result<String, String> {
    let trimmed = validate_entry_name(name, "File")?;
    let base = normalize_dir_path(parent);
    let target = Path::new(&base).join(&trimmed);
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map_err(|e| {
            if e.kind() == ErrorKind::AlreadyExists {
                "A file with that name already exists".to_string()
            } else {
                format!("Create file failed: {}", e)
            }
        })?;
    Ok(target.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn create_folder(parent: String, name: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        crate::vfs::registry::ProviderRegistry::global().create_folder(&parent, &name)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn create_file(parent: String, name: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        crate::vfs::registry::ProviderRegistry::global().create_file(&parent, &name)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn open_item(path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        run_sta(move || unsafe {
            let target = to_wide(&path);
            let parent_wide = Path::new(&path)
                .parent()
                .and_then(|p| p.to_str())
                .filter(|s| !s.is_empty())
                .map(to_wide);
            let lp_dir = parent_wide
                .as_ref()
                .map(|w| PCWSTR(w.as_ptr()))
                .unwrap_or(PCWSTR::null());
            let mut exec_info = SHELLEXECUTEINFOW {
                cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
                fMask: SEE_MASK_INVOKEIDLIST,
                hwnd: HWND::default(),
                lpVerb: PCWSTR::null(),
                lpFile: PCWSTR(target.as_ptr()),
                lpParameters: PCWSTR::null(),
                lpDirectory: lp_dir,
                nShow: SW_SHOWNORMAL.0,
                ..Default::default()
            };
            if let Err(e) = ShellExecuteExW(&mut exec_info) {
                if e.code() != HRESULT::from_win32(ERROR_CANCELLED.0) {
                    return Err(format!("Failed to open '{}': {}", path, e.message()));
                }
            }
            Ok(())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn open_with(path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        run_sta(move || unsafe {
            let verb = to_wide("openas");
            let target = to_wide(&path);
            let mut exec_info = SHELLEXECUTEINFOW {
                cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
                fMask: SEE_MASK_INVOKEIDLIST | SEE_MASK_FLAG_NO_UI,
                hwnd: HWND::default(),
                lpVerb: PCWSTR(verb.as_ptr()),
                lpFile: PCWSTR(target.as_ptr()),
                lpParameters: PCWSTR::null(),
                lpDirectory: PCWSTR::null(),
                nShow: SW_SHOWNORMAL.0,
                ..Default::default()
            };
            if ShellExecuteExW(&mut exec_info).is_ok() {
                return Ok(());
            }

            let info = OPENASINFO {
                pcszFile: PCWSTR(target.as_ptr()),
                pcszClass: PCWSTR::null(),
                oaifInFlags: OAIF_ALLOW_REGISTRATION | OAIF_REGISTER_EXT | OAIF_EXEC,
            };
            if let Err(e) = SHOpenWithDialog(HWND::default(), &info) {
                if e.code() != HRESULT::from_win32(ERROR_CANCELLED.0) {
                    return Err(format!("Failed to open '{}': {}", path, e.message()));
                }
            }
            Ok(())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalProfile {
    pub id: String,
    pub label: String,
    pub kind: String,
}

fn is_in_path(exe: &str) -> bool {
    let Some(path_var) = std::env::var_os("PATH") else {
        return false;
    };
    std::env::split_paths(&path_var)
        .filter(|dir| !dir.as_os_str().is_empty())
        .any(|dir| {
            dir.join(exe)
                .symlink_metadata()
                .map(|m| !m.is_dir())
                .unwrap_or(false)
        })
}

fn parse_wsl_unc_path(path: &str) -> Option<(String, String)> {
    const PREFIXES: [&str; 2] = [r"\\wsl.localhost\", r"\\wsl$\"];
    let rest = PREFIXES.iter().find_map(|prefix| {
        let head = path.get(..prefix.len())?;
        if head.eq_ignore_ascii_case(prefix) {
            Some(&path[prefix.len()..])
        } else {
            None
        }
    })?;

    let mut segments = rest.split(['\\', '/']).filter(|s| !s.is_empty());
    let distro = segments.next()?.to_string();
    let sub: Vec<&str> = segments.collect();
    let linux_dir = if sub.is_empty() {
        "/".to_string()
    } else {
        format!("/{}", sub.join("/"))
    };
    Some((distro, linux_dir))
}

fn resolve_wsl_cd_target(clean_dir: &str, target_distro: &str) -> Option<String> {
    if let Some((path_distro, linux_dir)) = parse_wsl_unc_path(clean_dir) {
        if path_distro.eq_ignore_ascii_case(target_distro) {
            Some(linux_dir)
        } else {
            None
        }
    } else if clean_dir.starts_with(r"\\") {
        None
    } else {
        Some(clean_dir.to_string())
    }
}

fn get_available_terminals_sync() -> Vec<TerminalProfile> {
    let mut list = vec![TerminalProfile {
        id: "powershell".into(),
        label: "Windows PowerShell".into(),
        kind: "powershell".into(),
    }];
    if is_in_path("pwsh.exe") {
        list.push(TerminalProfile {
            id: "pwsh".into(),
            label: "PowerShell 7 (pwsh)".into(),
            kind: "pwsh".into(),
        });
    }
    list.push(TerminalProfile {
        id: "cmd".into(),
        label: "Command Prompt (CMD)".into(),
        kind: "cmd".into(),
    });
    if is_in_path("wsl.exe") {
        let mut distros = crate::drives::get_wsl_distros_sync();
        distros.retain(|d| !is_internal_wsl_distro(&d.name));
        distros.sort_by_key(|a| a.name.to_ascii_lowercase());
        for d in distros {
            list.push(TerminalProfile {
                id: format!("wsl:{}", d.name),
                label: format!("WSL: {}", d.name),
                kind: "wsl".into(),
            });
        }
    }
    list
}

#[tauri::command]
pub async fn get_available_terminals() -> Vec<TerminalProfile> {
    tokio::task::spawn_blocking(get_available_terminals_sync)
        .await
        .unwrap_or_default()
}

fn has_control_chars(s: &str) -> bool {
    s.chars().any(|c| matches!(c, '\0' | '\r' | '\n'))
}

fn validate_external_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || has_control_chars(trimmed) || trimmed.chars().any(char::is_whitespace)
    {
        return Err("Invalid external URL".to_string());
    }
    let Some(prefix) = trimmed.get(..8) else {
        return Err("Only https:// URLs are allowed".to_string());
    };
    if !prefix.eq_ignore_ascii_case("https://") {
        return Err("Only https:// URLs are allowed".to_string());
    }
    let rest = &trimmed[8..];
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.is_empty() || host.contains('\\') || host.starts_with('.') {
        return Err("External URL must include a valid host".to_string());
    }
    Ok(format!("https://{}", rest))
}

#[tauri::command]
pub async fn open_external_url(url: String) -> Result<(), String> {
    let validated = validate_external_url(&url)?;
    tokio::task::spawn_blocking(move || {
        run_sta(move || unsafe {
            let target = to_wide(&validated);
            let mut exec_info = SHELLEXECUTEINFOW {
                cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
                hwnd: HWND::default(),
                lpVerb: w!("open"),
                lpFile: PCWSTR(target.as_ptr()),
                lpParameters: PCWSTR::null(),
                lpDirectory: PCWSTR::null(),
                nShow: SW_SHOWNORMAL.0,
                ..Default::default()
            };
            if let Err(e) = ShellExecuteExW(&mut exec_info) {
                if e.code() != HRESULT::from_win32(ERROR_CANCELLED.0) {
                    return Err(format!("Failed to open '{}': {}", validated, e.message()));
                }
            }
            Ok(())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

fn can_use_wt(arg: &str) -> bool {
    !has_control_chars(arg) && !arg.contains(';') && !arg.contains('"')
}

fn is_safe_cmd_inline_path(path: &str) -> bool {
    can_use_wt(path)
        && !path.chars().any(|c| {
            matches!(
                c,
                '&' | '|' | '<' | '>' | '^' | '%' | '(' | ')' | '!' | ',' | '='
            )
        })
}

fn spawn_cmd_in_dir(clean: &str) -> Result<(), String> {
    if clean.starts_with(r"\\") {
        if is_safe_cmd_inline_path(clean)
            && Command::new("wt.exe")
                .args(["--", "cmd.exe", "/K", "pushd", clean])
                .spawn()
                .is_ok()
        {
            return Ok(());
        }
        if clean.contains('"') || has_control_chars(clean) {
            return Err("Directory path contains unsupported characters for CMD".to_string());
        }
        Command::new("cmd.exe")
            .env("SWIFTPANE_CD", clean)
            .raw_arg(r#"/K pushd "%SWIFTPANE_CD%" & set "SWIFTPANE_CD=""#)
            .spawn()
            .map_err(|e| format!("Failed to open Command Prompt: {}", e))?;
        return Ok(());
    }

    if can_use_wt(clean)
        && Command::new("wt.exe")
            .args(["-d", clean, "--", "cmd.exe"])
            .spawn()
            .is_ok()
    {
        return Ok(());
    }
    Command::new("cmd.exe")
        .current_dir(clean)
        .args(["/K"])
        .spawn()
        .map_err(|e| format!("Failed to open Command Prompt: {}", e))?;
    Ok(())
}

fn spawn_pwsh_in_dir(clean: &str) -> bool {
    if !is_in_path("pwsh.exe") {
        return false;
    }
    if can_use_wt(clean)
        && Command::new("wt.exe")
            .args(["-d", clean, "--", "pwsh.exe"])
            .spawn()
            .is_ok()
    {
        return true;
    }
    Command::new("pwsh.exe")
        .args(["-NoExit", "-WorkingDirectory", clean])
        .spawn()
        .is_ok()
}

fn spawn_powershell_in_dir(clean: &str) -> Result<(), String> {
    if can_use_wt(clean)
        && Command::new("wt.exe")
            .args(["-d", clean, "--", "powershell.exe"])
            .spawn()
            .is_ok()
    {
        return Ok(());
    }
    if Command::new("powershell.exe")
        .env("SWIFTPANE_CD", clean)
        .args([
            "-NoExit",
            "-Command",
            "Set-Location -LiteralPath $env:SWIFTPANE_CD; Remove-Item Env:SWIFTPANE_CD -ErrorAction SilentlyContinue",
        ])
        .spawn()
        .is_ok()
    {
        return Ok(());
    }
    spawn_cmd_in_dir(clean)
}

fn is_valid_wsl_distro_arg(distro: &str) -> bool {
    !distro.is_empty() && !distro.starts_with('-') && !distro.chars().any(char::is_control)
}

fn spawn_wsl_in_dir(clean: &str, distro: &str) -> bool {
    if !is_valid_wsl_distro_arg(distro) {
        return false;
    }
    let cd_target = resolve_wsl_cd_target(clean, distro);
    let mut wsl_args = vec!["-d", distro];
    if let Some(ref target) = cd_target {
        if has_control_chars(target) {
            return false;
        }
        wsl_args.push("--cd");
        wsl_args.push(target);
    }

    let wt_safe = can_use_wt(distro) && cd_target.as_deref().is_none_or(can_use_wt);
    if wt_safe {
        let mut wt_args = vec!["--", "wsl.exe"];
        wt_args.extend(wsl_args.iter().copied());
        if Command::new("wt.exe").args(&wt_args).spawn().is_ok() {
            return true;
        }
    }
    Command::new("wsl.exe").args(&wsl_args).spawn().is_ok()
}

#[tauri::command]
pub async fn open_in_terminal(dir: String, profile: Option<String>) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let clean = normalize_dir_path(&dir);
        if clean.is_empty() || has_control_chars(&clean) {
            return Err("Invalid terminal directory path".to_string());
        }
        let selected = profile.as_deref().unwrap_or("powershell");

        if let Some(distro) = selected.strip_prefix("wsl:") {
            if spawn_wsl_in_dir(&clean, distro) {
                return Ok(());
            }
        } else if selected == "pwsh" {
            if spawn_pwsh_in_dir(&clean) {
                return Ok(());
            }
        } else if selected == "cmd" {
            return spawn_cmd_in_dir(&clean);
        }

        spawn_powershell_in_dir(&clean)
    })
    .await
    .map_err(|e| e.to_string())?
}

struct PidlListGuard(Vec<*mut ITEMIDLIST>);

impl Drop for PidlListGuard {
    fn drop(&mut self) {
        for pidl in self.0.drain(..) {
            if !pidl.is_null() {
                unsafe {
                    CoTaskMemFree(Some(pidl as *const c_void));
                }
            }
        }
    }
}

fn normalize_property_paths(paths: &[String]) -> Vec<String> {
    paths
        .iter()
        .map(|p| normalize_dir_path(p))
        .filter(|p| !p.is_empty())
        .collect()
}

#[tauri::command]
pub async fn show_properties(paths: Vec<String>) -> Result<(), String> {
    let normalized = normalize_property_paths(&paths);
    if normalized.is_empty() {
        return Ok(());
    }
    if normalized.len() == 1 {
        let single_path = normalized.into_iter().next().unwrap_or_default();
        return tokio::task::spawn_blocking(move || {
            run_sta(move || unsafe {
                let verb = to_wide("properties");
                let target = to_wide(&single_path);
                let mut info = SHELLEXECUTEINFOW {
                    cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
                    fMask: SEE_MASK_INVOKEIDLIST,
                    hwnd: HWND::default(),
                    lpVerb: PCWSTR(verb.as_ptr()),
                    lpFile: PCWSTR(target.as_ptr()),
                    lpParameters: PCWSTR::null(),
                    lpDirectory: PCWSTR::null(),
                    nShow: SW_SHOWNORMAL.0,
                    ..Default::default()
                };
                ShellExecuteExW(&mut info)
                    .map_err(|e| format!("Properties failed: {}", e.message()))?;
                Ok(())
            })
        })
        .await
        .map_err(|e| e.to_string())?;
    }

    tokio::task::spawn_blocking(move || {
        // Isolate multi-item property sheets and third-party shell extensions on a one-shot STA thread.
        std::thread::spawn(move || unsafe {
            let _ole = OleGuard::init();
            let mut pidls = PidlListGuard(Vec::with_capacity(normalized.len()));
            for p in &normalized {
                let wide = to_wide(p);
                let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
                if SHParseDisplayName(PCWSTR(wide.as_ptr()), None, &mut pidl, 0, None).is_ok()
                    && !pidl.is_null()
                {
                    pidls.0.push(pidl);
                }
            }
            if pidls.0.is_empty() {
                return Err("No valid items for properties".to_string());
            }
            let const_pidls: Vec<*const ITEMIDLIST> =
                pidls.0.iter().map(|&p| p as *const ITEMIDLIST).collect();
            let arr: IShellItemArray = SHCreateShellItemArrayFromIDLists(&const_pidls)
                .map_err(|e| format!("ShellItemArray failed: {}", e.message()))?;
            let data_obj: IDataObject = arr
                .BindToHandler(None, &BHID_DataObject)
                .map_err(|e| format!("Bind properties data object failed: {}", e.message()))?;
            SHMultiFileProperties(&data_obj, 0)
                .map_err(|e| format!("Properties failed: {}", e.message()))?;
            Ok(())
        })
        .join()
        .map_err(|_| "Properties thread panicked".to_string())?
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn filter_directories(paths: Vec<String>) -> Vec<String> {
    tokio::task::spawn_blocking(move || {
        paths
            .into_iter()
            .filter(|p| {
                let norm = normalize_dir_path(p);
                !norm.is_empty() && Path::new(&norm).is_dir()
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::{
        can_use_wt, has_control_chars, is_internal_wsl_distro, is_safe_cmd_inline_path,
        is_valid_wsl_distro_arg, normalize_property_paths, parse_wsl_unc_path,
        resolve_wsl_cd_target, validate_entry_name, validate_external_url,
    };

    #[test]
    fn parse_wsl_unc_path_cases() {
        assert_eq!(
            parse_wsl_unc_path(r"\\wsl.localhost\Ubuntu\home\user\project"),
            Some(("Ubuntu".to_string(), "/home/user/project".to_string()))
        );
        assert_eq!(
            parse_wsl_unc_path(r"\\wsl$\Debian"),
            Some(("Debian".to_string(), "/".to_string()))
        );
        assert_eq!(
            parse_wsl_unc_path(r"\\WSL.LOCALHOST\Ubuntu-22.04\var\log\"),
            Some(("Ubuntu-22.04".to_string(), "/var/log".to_string()))
        );
        assert_eq!(parse_wsl_unc_path(r"D:\Projects\foo"), None);
        assert_eq!(parse_wsl_unc_path(r"\\server\share\dir"), None);
        assert_eq!(parse_wsl_unc_path(r"\\wsl.localhost\"), None);
    }

    #[test]
    fn wsl_helper_cases() {
        assert!(is_internal_wsl_distro("docker-desktop"));
        assert!(is_internal_wsl_distro("Docker-Desktop-Data"));
        assert!(!is_internal_wsl_distro("Ubuntu-24.04"));

        assert_eq!(
            resolve_wsl_cd_target(r"\\wsl.localhost\Ubuntu\home\me", "ubuntu"),
            Some("/home/me".to_string())
        );
        assert_eq!(
            resolve_wsl_cd_target(r"\\wsl.localhost\Debian\etc", "Ubuntu"),
            None
        );
        assert_eq!(
            resolve_wsl_cd_target(r"D:\Projects\SwiftPane", "Ubuntu"),
            Some(r"D:\Projects\SwiftPane".to_string())
        );
        assert_eq!(
            resolve_wsl_cd_target(r"\\fileserver\share\docs", "Ubuntu"),
            None
        );
    }

    #[test]
    fn validate_entry_name_cases() {
        assert_eq!(
            validate_entry_name("  notes.txt  ", "File").unwrap(),
            "notes.txt"
        );
        assert_eq!(
            validate_entry_name(".gitignore", "File").unwrap(),
            ".gitignore"
        );
        assert!(validate_entry_name("   ", "Folder").is_err());
        assert!(validate_entry_name(".", "File").is_err());
        assert!(validate_entry_name("..", "Folder").is_err());
        assert!(validate_entry_name(r"a\b", "Folder").is_err());
        assert!(validate_entry_name("a/b", "File").is_err());
        assert!(validate_entry_name("D:foo", "File").is_err());
        assert!(validate_entry_name("bad\0name", "File").is_err());
        assert!(validate_entry_name("trailing.", "File").is_err());
        for bad in ["bad<name", "bad*name", "bad?name", "CON", "nul.txt", "COM1"] {
            assert!(
                validate_entry_name(bad, "File").is_err(),
                "expected err: {}",
                bad
            );
        }
    }

    #[test]
    fn terminal_safety_helpers_cases() {
        assert!(!has_control_chars(r"D:\Projects\SwiftPane"));
        assert!(has_control_chars("line1\nline2"));
        assert!(has_control_chars("line1\rline2"));
        assert!(has_control_chars("bad\0path"));

        assert!(is_valid_wsl_distro_arg("Ubuntu-24.04"));
        assert!(!is_valid_wsl_distro_arg(""));
        assert!(!is_valid_wsl_distro_arg("-d"));
        assert!(!is_valid_wsl_distro_arg("Ubuntu\n"));
        assert!(!can_use_wt("Ubuntu ; calc.exe"));

        assert!(can_use_wt(r"D:\My Folder\foo"));
        assert!(!can_use_wt(r"D:\foo;calc.exe"));
        assert!(!can_use_wt(r#"D:\foo"bar"#));
        assert!(!can_use_wt("D:\\foo\ncmd"));

        assert!(is_safe_cmd_inline_path(r"\\server\share\My Folder"));
        for bad in [
            "a&b", "a|b", "a<b", "a>b", "a^b", "%TEMP%", "a(b)", "a!b", "a;b", "a\"b", "a\nb",
            "a,b", "a=b",
        ] {
            assert!(!is_safe_cmd_inline_path(bad), "expected unsafe: {}", bad);
        }
    }

    #[test]
    fn validate_external_url_cases() {
        assert_eq!(
            validate_external_url("  https://github.com/sth-fun/SwiftPane  ").unwrap(),
            "https://github.com/sth-fun/SwiftPane"
        );
        assert_eq!(
            validate_external_url("HTTPS://github.com/sth-fun/SwiftPane/releases").unwrap(),
            "https://github.com/sth-fun/SwiftPane/releases"
        );
        for bad in [
            "",
            "   ",
            "http://github.com/sth-fun/SwiftPane",
            "file:///C:/Windows/win.ini",
            "javascript:alert(1)",
            r"C:\Windows\System32\calc.exe",
            "https://",
            "https:///path-only",
            "https://bad host/path",
            "https://github.com/a\ncmd",
        ] {
            assert!(validate_external_url(bad).is_err(), "expected err: {}", bad);
        }
    }

    #[test]
    fn normalize_property_paths_cases() {
        assert!(normalize_property_paths(&[]).is_empty());
        assert!(normalize_property_paths(&["   ".to_string(), "".to_string()]).is_empty());
        assert_eq!(
            normalize_property_paths(&["  C:/Docs/report.txt  ".to_string()]),
            vec![r"C:\Docs\report.txt".to_string()]
        );
        assert_eq!(
            normalize_property_paths(&["c:".to_string(), r"D:\Work\Sub\".to_string()]),
            vec![r"c:\".to_string(), r"D:\Work\Sub".to_string()]
        );
        assert_eq!(
            normalize_property_paths(&[
                " ".to_string(),
                r"D:/Games/a.7z".to_string(),
                r"D:\Games\b.7z".to_string(),
            ]),
            vec![r"D:\Games\a.7z".to_string(), r"D:\Games\b.7z".to_string()]
        );
    }
}
