use crate::drives::list_local_drive_paths;
use crate::models::RecycleBinEntry;
use crate::win_util::{
    create_shell_item, filetime_i64_to_unix_ms, run_file_operation, run_sta, to_wide,
    utf16_bytes_to_string,
};
use std::cmp::Reverse;
use std::ffi::c_void;
use std::fs::File;
use std::io::Read;
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND};
use windows::Win32::Security::{
    GetSidIdentifierAuthority, GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation,
    IsValidSid, TokenUser, PSID, TOKEN_QUERY, TOKEN_USER,
};
use windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_DIRECTORY;
use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
use windows::Win32::UI::Shell::{
    SHEmptyRecycleBinW, FOF_SILENT, SHERB_NOCONFIRMATION, SHERB_NOPROGRESSUI, SHERB_NOSOUND,
};

const MAX_RECYCLE_METADATA_BYTES: u64 = 64 * 1024;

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

unsafe fn format_sid(sid: PSID) -> Option<String> {
    if sid.is_invalid() || !IsValidSid(sid).as_bool() {
        return None;
    }
    let auth = &*GetSidIdentifierAuthority(sid);
    let sub_count = *GetSidSubAuthorityCount(sid) as u32;
    let mut out = String::from("S-1-");
    if auth.Value[0] == 0 && auth.Value[1] == 0 {
        let val = u32::from_be_bytes([auth.Value[2], auth.Value[3], auth.Value[4], auth.Value[5]]);
        out.push_str(&val.to_string());
    } else {
        let val = ((auth.Value[0] as u64) << 40)
            | ((auth.Value[1] as u64) << 32)
            | ((auth.Value[2] as u64) << 24)
            | ((auth.Value[3] as u64) << 16)
            | ((auth.Value[4] as u64) << 8)
            | (auth.Value[5] as u64);
        out.push_str(&format!("0x{:x}", val));
    }
    for i in 0..sub_count {
        let sub = *GetSidSubAuthority(sid, i);
        out.push('-');
        out.push_str(&sub.to_string());
    }
    Some(out)
}

fn current_user_sid_string() -> Option<String> {
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).ok()?;
        let _token_guard = HandleGuard(token);

        let mut needed: u32 = 0;
        let _ = GetTokenInformation(token, TokenUser, None, 0, &mut needed);
        if needed == 0 {
            return None;
        }

        let mut buf = vec![0u8; needed as usize];
        GetTokenInformation(
            token,
            TokenUser,
            Some(buf.as_mut_ptr() as *mut c_void),
            needed,
            &mut needed,
        )
        .ok()?;
        let token_user = &*(buf.as_ptr() as *const TOKEN_USER);
        format_sid(token_user.User.Sid)
    }
}

fn collect_recycle_metadata_from_dir(dir: &Path, paths: &mut Vec<PathBuf>) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.file_name()
                .and_then(|s| s.to_str())
                .is_some_and(|fname| fname.starts_with("$I"))
            {
                paths.push(p);
            }
        }
    }
}

fn collect_recycle_metadata_paths() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    let user_sid = current_user_sid_string();
    for drive_path in list_local_drive_paths() {
        let bin_root = Path::new(&drive_path).join("$Recycle.Bin");
        if let Some(ref sid) = user_sid {
            let sid_dir = bin_root.join(sid);
            if std::fs::symlink_metadata(&sid_dir).is_ok_and(|m| m.is_dir()) {
                collect_recycle_metadata_from_dir(&sid_dir, &mut paths);
            }
            continue;
        }
        if let Ok(sid_dirs) = std::fs::read_dir(&bin_root) {
            for sid_entry in sid_dirs.flatten() {
                let sid_path = sid_entry.path();
                if std::fs::symlink_metadata(&sid_path).is_ok_and(|m| m.is_dir()) {
                    collect_recycle_metadata_from_dir(&sid_path, &mut paths);
                }
            }
        }
    }
    paths
}

fn parse_recycle_metadata_bytes(buf: &[u8]) -> Option<(u64, i64, String)> {
    if buf.len() < 24 {
        return None;
    }
    let version = u64::from_le_bytes(buf[0..8].try_into().ok()?);
    let size = i64::from_le_bytes(buf[8..16].try_into().ok()?).max(0) as u64;
    let deleted_ft = i64::from_le_bytes(buf[16..24].try_into().ok()?);
    let deleted_ms = filetime_i64_to_unix_ms(deleted_ft);

    let orig_path = if version == 2 && buf.len() >= 28 {
        let char_count = u32::from_le_bytes(buf[24..28].try_into().ok()?) as usize;
        let end = char_count
            .saturating_mul(2)
            .saturating_add(28)
            .min(buf.len());
        utf16_bytes_to_string(&buf[28..end])
    } else if version == 1 && buf.len() >= 544 {
        utf16_bytes_to_string(&buf[24..544])
    } else {
        return None;
    };

    if orig_path.is_empty() {
        return None;
    }

    Some((size, deleted_ms, orig_path))
}

fn parse_recycle_metadata(i_path: &Path) -> Option<RecycleBinEntry> {
    let f = File::open(i_path).ok()?;
    let mut buf = Vec::new();
    f.take(MAX_RECYCLE_METADATA_BYTES)
        .read_to_end(&mut buf)
        .ok()?;
    let (size, deleted_ms, orig_path) = parse_recycle_metadata_bytes(&buf)?;

    let i_name = i_path.file_name()?.to_string_lossy();
    let suffix = i_name.strip_prefix("$I")?;
    let r_path = i_path.with_file_name(format!("$R{}", suffix));
    let Ok(r_meta) = std::fs::symlink_metadata(&r_path) else {
        return None;
    };

    let is_dir = (r_meta.file_attributes() & FILE_ATTRIBUTE_DIRECTORY.0) != 0;
    let name = Path::new(&orig_path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| orig_path.clone());

    Some(RecycleBinEntry {
        name,
        original_path: orig_path,
        recycle_path: r_path.to_string_lossy().into_owned(),
        deleted_ms,
        size,
        is_dir,
    })
}

#[tauri::command]
pub async fn list_recycle_bin() -> Result<Vec<RecycleBinEntry>, String> {
    tokio::task::spawn_blocking(|| {
        let mut items: Vec<RecycleBinEntry> = collect_recycle_metadata_paths()
            .into_iter()
            .filter_map(|p| parse_recycle_metadata(&p))
            .collect();
        items.sort_by_key(|item| Reverse(item.deleted_ms));
        Ok(items)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn restore_recycle_items(items: Vec<RecycleBinEntry>) -> Result<(), String> {
    if items.is_empty() {
        return Ok(());
    }
    tokio::task::spawn_blocking(move || {
        let meta_to_remove = run_file_operation(FOF_SILENT, "Restore", move |op| unsafe {
            let mut meta_to_remove = Vec::new();

            for item in &items {
                let r_path = Path::new(&item.recycle_path);
                let orig_path = Path::new(&item.original_path);
                if std::fs::symlink_metadata(r_path).is_err() {
                    continue;
                }
                if let Some(parent) = orig_path.parent() {
                    let _ = std::fs::create_dir_all(parent);
                    let src_shell = create_shell_item(&item.recycle_path)?;
                    let dest_shell = create_shell_item(&parent.to_string_lossy())?;
                    let new_name = to_wide(&item.name);
                    op.MoveItem(&src_shell, &dest_shell, PCWSTR(new_name.as_ptr()), None)
                        .map_err(|e| {
                            format!("Queue restore '{}' failed: {}", item.name, e.message())
                        })?;

                    if let Some(r_name) = r_path.file_name().and_then(|s| s.to_str()) {
                        if let Some(suffix) = r_name.strip_prefix("$R") {
                            meta_to_remove.push((
                                r_path.to_path_buf(),
                                r_path.with_file_name(format!("$I{}", suffix)),
                            ));
                        }
                    }
                }
            }

            Ok(meta_to_remove)
        })?;

        for (r_path, meta) in meta_to_remove {
            if std::fs::symlink_metadata(&r_path).is_err() {
                let _ = std::fs::remove_file(meta);
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn empty_recycle_bin() -> Result<(), String> {
    tokio::task::spawn_blocking(|| {
        run_sta(|| unsafe {
            let hr = SHEmptyRecycleBinW(
                HWND::default(),
                PCWSTR::null(),
                SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND,
            );
            if let Err(err) = hr {
                let remaining = collect_recycle_metadata_paths()
                    .into_iter()
                    .filter_map(|p| parse_recycle_metadata(&p))
                    .count();
                if remaining > 0 {
                    return Err(format!("Empty recycle bin failed: {}", err.message()));
                }
            }
            Ok(())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::{current_user_sid_string, parse_recycle_metadata_bytes};

    fn make_header(version: u64, size: i64, deleted_ticks: i64) -> Vec<u8> {
        let mut buf = Vec::new();
        buf.extend_from_slice(&version.to_le_bytes());
        buf.extend_from_slice(&size.to_le_bytes());
        buf.extend_from_slice(&deleted_ticks.to_le_bytes());
        buf
    }

    #[test]
    fn parses_v2_and_v1_metadata_safely() {
        let ticks = 116_444_736_000_000_000i64 + 5_000 * 10_000;
        let path_v2 = r"C:\测试\report.txt";
        let utf16: Vec<u16> = path_v2.encode_utf16().chain(std::iter::once(0)).collect();
        let mut v2 = make_header(2, 4096, ticks);
        v2.extend_from_slice(&(utf16.len() as u32).to_le_bytes());
        for u in utf16 {
            v2.extend_from_slice(&u.to_le_bytes());
        }
        assert_eq!(
            parse_recycle_metadata_bytes(&v2),
            Some((4096, 5_000, path_v2.to_string()))
        );

        let mut v1 = make_header(1, -50, ticks);
        v1.resize(544, 0);
        for (idx, u) in r"D:\old.bin".encode_utf16().enumerate() {
            let bytes = u.to_le_bytes();
            v1[24 + idx * 2] = bytes[0];
            v1[24 + idx * 2 + 1] = bytes[1];
        }
        assert_eq!(
            parse_recycle_metadata_bytes(&v1),
            Some((0, 5_000, r"D:\old.bin".to_string()))
        );
    }

    #[test]
    fn rejects_invalid_and_overflow_metadata() {
        assert_eq!(parse_recycle_metadata_bytes(&[0u8; 23]), None);
        assert_eq!(parse_recycle_metadata_bytes(&make_header(2, 10, 0)), None);
        assert_eq!(parse_recycle_metadata_bytes(&make_header(1, 10, 0)), None);
        assert_eq!(parse_recycle_metadata_bytes(&make_header(99, 10, 0)), None);

        let mut empty_v2 = make_header(2, 10, 0);
        empty_v2.extend_from_slice(&1u32.to_le_bytes());
        empty_v2.extend_from_slice(&0u16.to_le_bytes());
        assert_eq!(parse_recycle_metadata_bytes(&empty_v2), None);

        let mut overflow_v2 = make_header(2, 128, 0);
        overflow_v2.extend_from_slice(&u32::MAX.to_le_bytes());
        for u in r"C:\ok.txt".encode_utf16().chain(std::iter::once(0)) {
            overflow_v2.extend_from_slice(&u.to_le_bytes());
        }
        assert_eq!(
            parse_recycle_metadata_bytes(&overflow_v2),
            Some((128, 0, r"C:\ok.txt".to_string()))
        );
    }

    #[test]
    fn current_user_sid_has_valid_prefix() {
        let sid = current_user_sid_string().expect("current process user SID");
        assert!(sid.starts_with("S-1-5-"));
    }
}
