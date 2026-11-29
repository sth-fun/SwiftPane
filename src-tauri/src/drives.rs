use crate::fs_watch::WatchManager;
use crate::models::{DriveInfo, KnownFolderInfo, NetworkEntry, WslDistro};
use crate::win_util::{run_sta, to_wide, utf16_bytes_to_string, wide_to_string};
use std::collections::HashMap;
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::sync::{mpsc, OnceLock};
use std::time::{Duration, Instant};
use tauri::Emitter;
use windows::core::{GUID, HRESULT, PCWSTR, PWSTR};
use windows::Win32::Foundation::{
    ERROR_CANCELLED, ERROR_CONNECTION_UNAVAIL, ERROR_SUCCESS, HWND, LPARAM, LRESULT, MAX_PATH,
    WPARAM,
};
use windows::Win32::NetworkManagement::WNet::{
    WNetCancelConnection2W, WNetGetConnectionW, CONNECT_UPDATE_PROFILE,
};
use windows::Win32::Storage::FileSystem::{
    GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDriveStringsW, GetLogicalDrives,
    GetVolumeInformationW,
};
use windows::Win32::System::Com::CoTaskMemFree;
use windows::Win32::System::Environment::ExpandEnvironmentStringsW;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Registry::{
    RegCloseKey, RegEnumKeyExW, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER,
    HKEY_LOCAL_MACHINE, KEY_READ, REG_SZ, REG_VALUE_TYPE,
};
use windows::Win32::UI::Shell::{
    FOLDERID_Desktop, FOLDERID_Documents, FOLDERID_Downloads, FOLDERID_Music, FOLDERID_Pictures,
    FOLDERID_Videos, SHGetKnownFolderPath, ShellExecuteExW, KF_FLAG_DEFAULT, SEE_MASK_INVOKEIDLIST,
    SHELLEXECUTEINFOW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, RegisterClassW,
    TranslateMessage, MSG, SW_HIDE, WM_DEVICECHANGE, WNDCLASSW, WS_EX_TOOLWINDOW, WS_POPUP,
};

const DRIVE_REMOVABLE: u32 = 2;
const DRIVE_FIXED: u32 = 3;
const DRIVE_REMOTE: u32 = 4;
const DRIVE_CDROM: u32 = 5;
const DRIVE_RAMDISK: u32 = 6;

const DRIVE_PROBE_TIMEOUT_MS: u64 = 700;

unsafe fn known_folder(id: &GUID) -> Option<String> {
    let pwstr: PWSTR = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?;
    let mut len = 0usize;
    while *pwstr.0.add(len) != 0 {
        len += 1;
    }
    let slice = std::slice::from_raw_parts(pwstr.0, len);
    let path = OsString::from_wide(slice).to_string_lossy().into_owned();
    CoTaskMemFree(Some(pwstr.0 as *const _));
    Some(path)
}

pub fn get_known_folders_sync() -> Vec<KnownFolderInfo> {
    let defs: [(&str, &str, &GUID); 6] = [
        ("desktop", "Desktop", &FOLDERID_Desktop),
        ("downloads", "Downloads", &FOLDERID_Downloads),
        ("documents", "Documents", &FOLDERID_Documents),
        ("pictures", "Pictures", &FOLDERID_Pictures),
        ("music", "Music", &FOLDERID_Music),
        ("videos", "Videos", &FOLDERID_Videos),
    ];

    let mut result = Vec::with_capacity(defs.len());
    unsafe {
        for (id, name, guid) in defs {
            if let Some(path) = known_folder(guid) {
                result.push(KnownFolderInfo {
                    id: id.to_string(),
                    name: name.to_string(),
                    path,
                });
            }
        }
    }
    result
}

#[tauri::command]
pub async fn get_known_folders() -> Vec<KnownFolderInfo> {
    tokio::task::spawn_blocking(get_known_folders_sync)
        .await
        .unwrap_or_default()
}

struct DriveMetadataStub {
    drive_path: String,
    dtype_raw: u32,
    drive_type: &'static str,
    letter: String,
    is_system: bool,
    fallback_label: &'static str,
}

fn describe_drive_stub(drive_path: String, sys_drive: &str) -> DriveMetadataStub {
    let wide = to_wide(&drive_path);
    let dtype_raw = unsafe { GetDriveTypeW(PCWSTR(wide.as_ptr())) };
    let drive_type = match dtype_raw {
        x if x == DRIVE_FIXED => "fixed",
        x if x == DRIVE_REMOVABLE => "removable",
        x if x == DRIVE_REMOTE => "network",
        x if x == DRIVE_CDROM => "cdrom",
        x if x == DRIVE_RAMDISK => "ramdisk",
        _ => "unknown",
    };

    let letter = drive_path
        .chars()
        .next()
        .unwrap_or('C')
        .to_ascii_uppercase()
        .to_string();
    let drive_tag = format!("{}:", letter);
    let is_system = drive_tag == sys_drive;

    let fallback_label = match dtype_raw {
        x if x == DRIVE_REMOVABLE => "Removable Disk",
        x if x == DRIVE_REMOTE => "Network Drive",
        x if x == DRIVE_CDROM => "CD/DVD Drive",
        _ if is_system => "System",
        _ => "Local Disk",
    };

    DriveMetadataStub {
        drive_path,
        dtype_raw,
        drive_type,
        letter,
        is_system,
        fallback_label,
    }
}

fn probe_drive_volume_and_space(drive_path: &str, dtype_raw: u32) -> (String, u64, u64) {
    let wide_inner = to_wide(drive_path);
    let mut vol_buf = vec![0u16; MAX_PATH as usize + 1];
    let mut label = String::new();
    if unsafe {
        GetVolumeInformationW(
            PCWSTR(wide_inner.as_ptr()),
            Some(&mut vol_buf),
            None,
            None,
            None,
            None,
        )
    }
    .is_ok()
    {
        label = wide_to_string(&vol_buf);
    }

    let mut free_avail: u64 = 0;
    let mut total_bytes: u64 = 0;
    let mut free_bytes: u64 = 0;
    if dtype_raw != DRIVE_CDROM {
        let _ = unsafe {
            GetDiskFreeSpaceExW(
                PCWSTR(wide_inner.as_ptr()),
                Some(&mut free_avail),
                Some(&mut total_bytes),
                Some(&mut free_bytes),
            )
        };
    }
    (label, total_bytes, free_avail)
}

fn list_logical_drive_paths() -> Vec<String> {
    let mut buf = vec![0u16; 512];
    let len = unsafe { GetLogicalDriveStringsW(Some(&mut buf)) } as usize;
    if len == 0 {
        return Vec::new();
    }

    let mut raw_paths = Vec::new();
    let mut start = 0usize;
    while start < len {
        let mut end = start;
        while end < len && buf[end] != 0 {
            end += 1;
        }
        if end == start {
            break;
        }
        let drive_path = OsString::from_wide(&buf[start..end])
            .to_string_lossy()
            .into_owned();
        raw_paths.push(drive_path);
        start = end + 1;
    }
    raw_paths
}

pub fn list_local_drive_paths() -> Vec<String> {
    list_logical_drive_paths()
        .into_iter()
        .filter(|drive_path| {
            let wide = to_wide(drive_path);
            let dtype = unsafe { GetDriveTypeW(PCWSTR(wide.as_ptr())) };
            dtype == DRIVE_FIXED || dtype == DRIVE_REMOVABLE
        })
        .collect()
}

pub fn get_drives_sync() -> Vec<DriveInfo> {
    let sys_drive = std::env::var("SystemDrive")
        .unwrap_or_else(|_| "C:".to_string())
        .to_uppercase();

    let stubs: Vec<DriveMetadataStub> = list_logical_drive_paths()
        .into_iter()
        .map(|p| describe_drive_stub(p, &sys_drive))
        .collect();
    if stubs.is_empty() {
        return Vec::new();
    }

    // Probe all drives concurrently under a shared deadline (N worker threads total).
    let (tx, rx) = mpsc::channel::<(String, String, u64, u64)>();
    for stub in &stubs {
        let tx = tx.clone();
        let drive_path = stub.drive_path.clone();
        let dtype_raw = stub.dtype_raw;
        std::thread::spawn(move || {
            let (label, total_bytes, free_avail) =
                probe_drive_volume_and_space(&drive_path, dtype_raw);
            let _ = tx.send((drive_path, label, total_bytes, free_avail));
        });
    }
    drop(tx);

    let deadline = Instant::now() + Duration::from_millis(DRIVE_PROBE_TIMEOUT_MS);
    let mut resolved = HashMap::with_capacity(stubs.len());
    for _ in 0..stubs.len() {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break;
        }
        match rx.recv_timeout(remaining) {
            Ok((drive_path, label, total_bytes, free_avail)) => {
                resolved.insert(drive_path, (label, total_bytes, free_avail));
            }
            Err(_) => break,
        }
    }

    stubs
        .into_iter()
        .map(|stub| {
            let (label, total_bytes, free_bytes) = resolved
                .remove(&stub.drive_path)
                .unwrap_or_else(|| (String::new(), 0, 0));
            let effective_label = if label.is_empty() {
                stub.fallback_label.to_string()
            } else {
                label
            };
            let display_name = format!("{} ({}:)", effective_label, stub.letter);
            DriveInfo {
                letter: stub.letter,
                path: stub.drive_path,
                label: effective_label,
                display_name,
                is_system: stub.is_system,
                drive_type: stub.drive_type.to_string(),
                total_bytes,
                free_bytes,
            }
        })
        .collect()
}

#[tauri::command]
pub async fn get_drives() -> Vec<DriveInfo> {
    tokio::task::spawn_blocking(get_drives_sync)
        .await
        .unwrap_or_default()
}

fn windows_build_number() -> Option<u32> {
    let subkey = to_wide(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion");
    let val_name = to_wide("CurrentBuildNumber");
    let mut hkey = HKEY::default();
    if unsafe {
        RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            PCWSTR(subkey.as_ptr()),
            0,
            KEY_READ,
            &mut hkey,
        )
    } != ERROR_SUCCESS
    {
        return None;
    }

    let mut val_type = REG_VALUE_TYPE::default();
    let mut data_buf = vec![0u8; 64];
    let mut data_len = data_buf.len() as u32;
    let q_res = unsafe {
        RegQueryValueExW(
            hkey,
            PCWSTR(val_name.as_ptr()),
            None,
            Some(&mut val_type),
            Some(data_buf.as_mut_ptr()),
            Some(&mut data_len),
        )
    };
    unsafe {
        let _ = RegCloseKey(hkey);
    }
    if q_res == ERROR_SUCCESS && val_type == REG_SZ && data_len >= 2 {
        let text = utf16_bytes_to_string(&data_buf[..data_len as usize]);
        return text.trim().parse::<u32>().ok();
    }
    None
}

fn wsl_unc_prefix() -> &'static str {
    static PREFIX: OnceLock<&'static str> = OnceLock::new();
    PREFIX.get_or_init(|| {
        if windows_build_number().unwrap_or(22000) >= 22000 {
            r"\\wsl.localhost\"
        } else {
            r"\\wsl$\"
        }
    })
}

pub fn is_internal_wsl_distro(name: &str) -> bool {
    name.eq_ignore_ascii_case("docker-desktop") || name.eq_ignore_ascii_case("docker-desktop-data")
}

pub fn get_wsl_distros_sync() -> Vec<WslDistro> {
    let mut distros = Vec::new();
    let subkey = to_wide("Software\\Microsoft\\Windows\\CurrentVersion\\Lxss");
    let mut hkey = HKEY::default();

    let open_res = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey.as_ptr()),
            0,
            KEY_READ,
            &mut hkey,
        )
    };
    if open_res != ERROR_SUCCESS {
        return distros;
    }

    let mut index = 0u32;
    let val_name = to_wide("DistributionName");
    loop {
        let mut name_buf = vec![0u16; 256];
        let mut name_len = name_buf.len() as u32;
        let enum_res = unsafe {
            RegEnumKeyExW(
                hkey,
                index,
                PWSTR(name_buf.as_mut_ptr()),
                &mut name_len,
                None,
                PWSTR::null(),
                None,
                None,
            )
        };
        if enum_res != ERROR_SUCCESS {
            break;
        }
        index += 1;

        let mut child_key = HKEY::default();
        if unsafe { RegOpenKeyExW(hkey, PCWSTR(name_buf.as_ptr()), 0, KEY_READ, &mut child_key) }
            == ERROR_SUCCESS
        {
            let mut val_type = REG_VALUE_TYPE::default();
            let mut data_buf = vec![0u8; 512];
            let mut data_len = data_buf.len() as u32;
            let q_res = unsafe {
                RegQueryValueExW(
                    child_key,
                    PCWSTR(val_name.as_ptr()),
                    None,
                    Some(&mut val_type),
                    Some(data_buf.as_mut_ptr()),
                    Some(&mut data_len),
                )
            };
            unsafe {
                let _ = RegCloseKey(child_key);
            }
            if q_res == ERROR_SUCCESS && val_type == REG_SZ && data_len >= 2 {
                let distro_name = utf16_bytes_to_string(&data_buf[..data_len as usize]);
                if !distro_name.is_empty() && !is_internal_wsl_distro(&distro_name) {
                    distros.push(WslDistro {
                        path: format!("{}{}", wsl_unc_prefix(), distro_name),
                        name: distro_name,
                    });
                }
            }
        }
    }

    unsafe {
        let _ = RegCloseKey(hkey);
    }
    distros.sort_by_key(|d| d.name.to_ascii_lowercase());
    distros
}

#[tauri::command]
pub async fn get_wsl_distros() -> Vec<WslDistro> {
    tokio::task::spawn_blocking(get_wsl_distros_sync)
        .await
        .unwrap_or_default()
}

pub fn get_network_locations_sync() -> Vec<NetworkEntry> {
    let remote_drives: Vec<(String, String)> = list_logical_drive_paths()
        .into_iter()
        .filter(|drive_path| {
            let wide = to_wide(drive_path);
            unsafe { GetDriveTypeW(PCWSTR(wide.as_ptr())) == DRIVE_REMOTE }
        })
        .map(|drive_path| {
            let letter = drive_path
                .chars()
                .next()
                .unwrap_or('Z')
                .to_ascii_uppercase()
                .to_string();
            (letter, drive_path)
        })
        .collect();

    if remote_drives.is_empty() {
        return Vec::new();
    }

    let (tx, rx) = mpsc::channel::<NetworkEntry>();
    let count = remote_drives.len();
    for (letter, drive_path) in &remote_drives {
        let tx = tx.clone();
        let letter_for_thread = letter.clone();
        let path_for_thread = drive_path.clone();
        std::thread::spawn(move || {
            let local = to_wide(&format!("{}:", letter_for_thread));
            let mut remote_buf = vec![0u16; 1024];
            let mut remote_len = remote_buf.len() as u32;
            let res = unsafe {
                WNetGetConnectionW(
                    PCWSTR(local.as_ptr()),
                    PWSTR(remote_buf.as_mut_ptr()),
                    &mut remote_len,
                )
            };
            let unc = if res == ERROR_SUCCESS || res == ERROR_CONNECTION_UNAVAIL {
                let s = wide_to_string(&remote_buf);
                if s.is_empty() {
                    path_for_thread.clone()
                } else {
                    s
                }
            } else {
                path_for_thread.clone()
            };
            let _ = tx.send(NetworkEntry {
                name: format!("{} ({}:)", unc, letter_for_thread),
                path: path_for_thread,
                kind: "mapped".to_string(),
            });
        });
    }
    drop(tx);

    let deadline = Instant::now() + Duration::from_millis(DRIVE_PROBE_TIMEOUT_MS);
    let mut resolved = HashMap::new();
    for _ in 0..count {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break;
        }
        match rx.recv_timeout(remaining) {
            Ok(entry) => {
                resolved.insert(entry.path.clone(), entry);
            }
            Err(_) => break,
        }
    }

    let mut entries: Vec<NetworkEntry> = remote_drives
        .into_iter()
        .map(|(letter, drive_path)| {
            resolved
                .remove(&drive_path)
                .unwrap_or_else(|| NetworkEntry {
                    name: format!("{} ({}:)", drive_path, letter),
                    path: drive_path,
                    kind: "mapped".to_string(),
                })
        })
        .collect();
    entries.sort_by_key(|e| e.path.to_ascii_lowercase());
    entries
}

#[tauri::command]
pub async fn get_network_locations() -> Vec<NetworkEntry> {
    tokio::task::spawn_blocking(get_network_locations_sync)
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub async fn resolve_env_path(input: String) -> String {
    tokio::task::spawn_blocking(move || {
        let trimmed = input.trim();
        if trimmed.is_empty() {
            return String::new();
        }
        let wide_in = to_wide(trimmed);
        let mut out = vec![0u16; 4096];
        let len = unsafe { ExpandEnvironmentStringsW(PCWSTR(wide_in.as_ptr()), Some(&mut out)) };
        if len == 0 || len as usize > out.len() {
            return trimmed.to_string();
        }
        wide_to_string(&out)
    })
    .await
    .unwrap_or_default()
}

const DBT_DEVICEARRIVAL: usize = 0x8000;
const DBT_DEVICEREMOVECOMPLETE: usize = 0x8004;
const DBT_DEVTYP_VOLUME: u32 = 0x0000_0002;

#[repr(C)]
struct DevBroadcastHdr {
    dbch_size: u32,
    dbch_devicetype: u32,
    dbch_reserved: u32,
}

static DRIVE_CHANGE_TX: OnceLock<mpsc::Sender<()>> = OnceLock::new();

unsafe extern "system" fn drive_watch_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if msg == WM_DEVICECHANGE
        && (wparam.0 == DBT_DEVICEARRIVAL || wparam.0 == DBT_DEVICEREMOVECOMPLETE)
    {
        let is_volume = if lparam.0 == 0 {
            true
        } else {
            let hdr = &*(lparam.0 as *const DevBroadcastHdr);
            hdr.dbch_size >= std::mem::size_of::<DevBroadcastHdr>() as u32
                && hdr.dbch_devicetype == DBT_DEVTYP_VOLUME
        };
        if is_volume {
            if let Some(tx) = DRIVE_CHANGE_TX.get() {
                let _ = tx.send(());
            }
        }
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

pub fn start_drive_watcher(app: tauri::AppHandle) {
    let (tx, rx) = mpsc::channel::<()>();
    if DRIVE_CHANGE_TX.set(tx).is_err() {
        return;
    }

    std::thread::spawn(|| unsafe {
        let class_name = to_wide("SwiftPaneDriveWatch");
        let hinst = GetModuleHandleW(None).unwrap_or_default();
        let wc = WNDCLASSW {
            lpfnWndProc: Some(drive_watch_wnd_proc),
            hInstance: hinst.into(),
            lpszClassName: PCWSTR(class_name.as_ptr()),
            ..Default::default()
        };
        let _ = RegisterClassW(&wc);

        let Ok(_hwnd) = CreateWindowExW(
            WS_EX_TOOLWINDOW,
            PCWSTR(class_name.as_ptr()),
            PCWSTR::null(),
            WS_POPUP,
            0,
            0,
            0,
            0,
            None,
            None,
            hinst,
            None,
        ) else {
            return;
        };

        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    });

    std::thread::spawn(move || {
        let mut last_mask = unsafe { GetLogicalDrives() };
        loop {
            match rx.recv_timeout(Duration::from_secs(2)) {
                Ok(()) => {
                    std::thread::sleep(Duration::from_millis(350));
                    while rx.try_recv().is_ok() {}
                    last_mask = unsafe { GetLogicalDrives() };
                    let _ = app.emit("drives:changed", ());
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    let cur_mask = unsafe { GetLogicalDrives() };
                    if cur_mask != last_mask {
                        if (cur_mask & !last_mask) != 0 {
                            std::thread::sleep(Duration::from_millis(350));
                        }
                        last_mask = unsafe { GetLogicalDrives() };
                        let _ = app.emit("drives:changed", ());
                    }
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
    });
}

fn normalize_drive_root(path: &str) -> Option<(String, String)> {
    let bytes = path.trim().as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        let letter = (bytes[0] as char).to_ascii_uppercase();
        return Some((format!("{}:", letter), format!("{}:\\", letter)));
    }
    None
}

#[tauri::command]
pub async fn eject_drive(
    state: tauri::State<'_, WatchManager>,
    path: String,
) -> Result<(), String> {
    let (_local, root) =
        normalize_drive_root(&path).ok_or_else(|| format!("Invalid drive path '{}'", path))?;
    let watch_mgr = state.inner().clone();

    tokio::task::spawn_blocking(move || {
        watch_mgr.unwatch_prefix(&root);
        run_sta(move || unsafe {
            let verb = to_wide("eject");
            let target = to_wide(&root);
            let mut info = SHELLEXECUTEINFOW {
                cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
                fMask: SEE_MASK_INVOKEIDLIST,
                hwnd: HWND::default(),
                lpVerb: PCWSTR(verb.as_ptr()),
                lpFile: PCWSTR(target.as_ptr()),
                lpParameters: PCWSTR::null(),
                lpDirectory: PCWSTR::null(),
                nShow: SW_HIDE.0,
                ..Default::default()
            };
            if let Err(e) = ShellExecuteExW(&mut info) {
                if e.code() != HRESULT::from_win32(ERROR_CANCELLED.0) {
                    return Err(format!("Failed to eject '{}': {}", root, e.message()));
                }
            }
            Ok(())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn disconnect_network_drive(
    state: tauri::State<'_, WatchManager>,
    path: String,
) -> Result<(), String> {
    let (local, root) =
        normalize_drive_root(&path).ok_or_else(|| format!("Invalid network drive '{}'", path))?;
    let watch_mgr = state.inner().clone();

    tokio::task::spawn_blocking(move || {
        watch_mgr.unwatch_prefix(&root);
        let local_wide = to_wide(&local);
        let res = unsafe {
            WNetCancelConnection2W(PCWSTR(local_wide.as_ptr()), CONNECT_UPDATE_PROFILE, false)
        };
        if res != ERROR_SUCCESS {
            let err = windows::core::Error::from_hresult(HRESULT::from_win32(res.0));
            return Err(format!(
                "Failed to disconnect '{}': {}",
                local,
                err.message()
            ));
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::{is_internal_wsl_distro, normalize_drive_root};

    #[test]
    fn normalize_drive_root_cases() {
        assert_eq!(
            normalize_drive_root(r"f:\"),
            Some(("F:".to_string(), r"F:\".to_string()))
        );
        assert_eq!(
            normalize_drive_root("Z:"),
            Some(("Z:".to_string(), r"Z:\".to_string()))
        );
        assert_eq!(
            normalize_drive_root(r"E:\Others\file.iso"),
            Some(("E:".to_string(), r"E:\".to_string()))
        );
        assert_eq!(normalize_drive_root(r"\\server\share"), None);
    }

    #[test]
    fn internal_wsl_distro_cases() {
        assert!(is_internal_wsl_distro("docker-desktop"));
        assert!(is_internal_wsl_distro("Docker-Desktop-Data"));
        assert!(!is_internal_wsl_distro("Ubuntu"));
        assert!(!is_internal_wsl_distro("Debian"));
        assert!(!is_internal_wsl_distro("Ubuntu-24.04"));
    }
}
