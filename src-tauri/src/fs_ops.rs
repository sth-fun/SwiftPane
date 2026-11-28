use crate::fs_scan::normalize_dir_path;
use crate::win_util::{create_shell_item, run_sta, to_wide};
use serde::Serialize;
use std::fs::File;
use std::path::Path;
use std::process::Command;
use windows::core::{HRESULT, PCWSTR};
use windows::Win32::Foundation::{ERROR_CANCELLED, HWND};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
use windows::Win32::UI::Shell::{
    FileOperation, IFileOperation, SHOpenWithDialog, ShellExecuteExW, FOF_ALLOWUNDO,
    FOF_NOCONFIRMATION, OAIF_ALLOW_REGISTRATION, OAIF_EXEC, OAIF_REGISTER_EXT, OPENASINFO,
    SEE_MASK_FLAG_NO_UI, SEE_MASK_INVOKEIDLIST, SHELLEXECUTEINFOW,
};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

#[tauri::command]
pub async fn copy_items(sources: Vec<String>, dest_dir: String) -> Result<(), String> {
    if sources.is_empty() {
        return Ok(());
    }
    tokio::task::spawn_blocking(move || {
        run_sta(move || unsafe {
            let op: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)
                .map_err(|e| format!("IFileOperation init failed: {}", e.message()))?;
            let _ = op.SetOperationFlags(FOF_ALLOWUNDO);
            let dest_item = create_shell_item(&dest_dir)?;

            for src in &sources {
                let src_item = create_shell_item(src)?;
                op.CopyItem(&src_item, &dest_item, PCWSTR::null(), None)
                    .map_err(|e| format!("Queue copy '{}' failed: {}", src, e.message()))?;
            }
            op.PerformOperations()
                .map_err(|e| format!("Copy failed: {}", e.message()))?;
            Ok(())
        })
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
        run_sta(move || unsafe {
            let op: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)
                .map_err(|e| format!("IFileOperation init failed: {}", e.message()))?;
            let _ = op.SetOperationFlags(FOF_ALLOWUNDO);
            let dest_item = create_shell_item(&dest_dir)?;

            for src in &sources {
                let src_item = create_shell_item(src)?;
                op.MoveItem(&src_item, &dest_item, PCWSTR::null(), None)
                    .map_err(|e| format!("Queue move '{}' failed: {}", src, e.message()))?;
            }
            op.PerformOperations()
                .map_err(|e| format!("Move failed: {}", e.message()))?;
            Ok(())
        })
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
        run_sta(move || unsafe {
            let op: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)
                .map_err(|e| format!("IFileOperation init failed: {}", e.message()))?;
            let flags = if permanent {
                FOF_NOCONFIRMATION
            } else {
                FOF_ALLOWUNDO
            };
            let _ = op.SetOperationFlags(flags);

            for p in &paths {
                let item = create_shell_item(p)?;
                op.DeleteItem(&item, None)
                    .map_err(|e| format!("Queue delete '{}' failed: {}", p, e.message()))?;
            }
            op.PerformOperations()
                .map_err(|e| format!("Delete failed: {}", e.message()))?;
            Ok(())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn rename_item(path: String, new_name: String) -> Result<(), String> {
    let trimmed = new_name.trim().to_string();
    if trimmed.is_empty() {
        return Err("File name cannot be empty".to_string());
    }
    tokio::task::spawn_blocking(move || {
        run_sta(move || unsafe {
            let op: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)
                .map_err(|e| format!("IFileOperation init failed: {}", e.message()))?;
            let _ = op.SetOperationFlags(FOF_ALLOWUNDO);
            let item = create_shell_item(&path)?;
            let wide_name = to_wide(&trimmed);
            op.RenameItem(&item, PCWSTR(wide_name.as_ptr()), None)
                .map_err(|e| format!("Queue rename failed: {}", e.message()))?;
            op.PerformOperations()
                .map_err(|e| format!("Rename failed: {}", e.message()))?;
            Ok(())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn create_folder(parent: String, name: String) -> Result<String, String> {
    let trimmed = name.trim().to_string();
    if trimmed.is_empty() {
        return Err("Folder name cannot be empty".to_string());
    }
    tokio::task::spawn_blocking(move || {
        let base = normalize_dir_path(&parent);
        let target = Path::new(&base).join(&trimmed);
        std::fs::create_dir(&target).map_err(|e| format!("Create folder failed: {}", e))?;
        Ok(target.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn create_file(parent: String, name: String) -> Result<String, String> {
    let trimmed = name.trim().to_string();
    if trimmed.is_empty() {
        return Err("File name cannot be empty".to_string());
    }
    tokio::task::spawn_blocking(move || {
        let base = normalize_dir_path(&parent);
        let target = Path::new(&base).join(&trimmed);
        if target.exists() {
            return Err("A file with that name already exists".to_string());
        }
        File::create(&target).map_err(|e| format!("Create file failed: {}", e))?;
        Ok(target.to_string_lossy().into_owned())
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

fn is_internal_wsl_distro(name: &str) -> bool {
    name.eq_ignore_ascii_case("docker-desktop")
        || name.eq_ignore_ascii_case("docker-desktop-data")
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

fn spawn_cmd_in_dir(clean: &str) -> Result<(), String> {
    if clean.starts_with(r"\\") {
        if Command::new("wt.exe")
            .args(["--", "cmd.exe", "/K", "pushd", clean])
            .spawn()
            .is_ok()
        {
            return Ok(());
        }
        Command::new("cmd.exe")
            .args(["/K", "pushd", clean])
            .spawn()
            .map_err(|e| format!("Failed to open Command Prompt: {}", e))?;
        return Ok(());
    }

    if Command::new("wt.exe")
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
    if Command::new("wt.exe")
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
    if Command::new("wt.exe")
        .args(["-d", clean, "--", "powershell.exe"])
        .spawn()
        .is_ok()
    {
        return Ok(());
    }
    if Command::new("powershell.exe")
        .args([
            "-NoExit",
            "-Command",
            &format!("Set-Location -LiteralPath '{}'", clean.replace('\'', "''")),
        ])
        .spawn()
        .is_ok()
    {
        return Ok(());
    }
    spawn_cmd_in_dir(clean)
}

fn spawn_wsl_in_dir(clean: &str, distro: &str) -> bool {
    let cd_target = resolve_wsl_cd_target(clean, distro);
    let mut wsl_args = vec!["-d", distro];
    if let Some(ref target) = cd_target {
        wsl_args.push("--cd");
        wsl_args.push(target);
    }

    let mut wt_args = vec!["--", "wsl.exe"];
    wt_args.extend(wsl_args.iter().copied());
    if Command::new("wt.exe").args(&wt_args).spawn().is_ok() {
        return true;
    }
    Command::new("wsl.exe").args(&wsl_args).spawn().is_ok()
}

#[tauri::command]
pub async fn open_in_terminal(dir: String, profile: Option<String>) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let clean = normalize_dir_path(&dir);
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

#[tauri::command]
pub async fn show_properties(path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        run_sta(move || unsafe {
            let verb = to_wide("properties");
            let target = to_wide(&path);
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
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::{is_internal_wsl_distro, parse_wsl_unc_path, resolve_wsl_cd_target};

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
}
