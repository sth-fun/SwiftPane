use crate::fs_scan::normalize_dir_path;
use crate::win_util::{create_shell_item, run_sta, to_wide};
use std::fs::File;
use std::path::Path;
use windows::core::PCWSTR;
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
use windows::Win32::UI::Shell::{
    FileOperation, IFileOperation, ShellExecuteExW, ShellExecuteW, FILEOPERATION_FLAGS,
    FOF_ALLOWUNDO, SEE_MASK_INVOKEIDLIST, SHELLEXECUTEINFOW,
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
                FILEOPERATION_FLAGS(0)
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
            let verb = to_wide("open");
            let target = to_wide(&path);
            let res = ShellExecuteW(
                HWND::default(),
                PCWSTR(verb.as_ptr()),
                PCWSTR(target.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            );
            if (res.0 as isize) <= 32 {
                return Err(format!("Failed to open '{}'", path));
            }
            Ok(())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn open_in_terminal(dir: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let clean = normalize_dir_path(&dir);
        if std::process::Command::new("wt.exe")
            .args(["-d", &clean, "pwsh.exe"])
            .spawn()
            .is_ok()
        {
            return Ok(());
        }
        if std::process::Command::new("pwsh.exe")
            .args(["-NoExit", "-WorkingDirectory", &clean])
            .spawn()
            .is_ok()
        {
            return Ok(());
        }
        std::process::Command::new("powershell.exe")
            .args([
                "-NoExit",
                "-Command",
                &format!("Set-Location -LiteralPath '{}'", clean.replace('\'', "''")),
            ])
            .spawn()
            .map_err(|e| format!("Failed to open terminal: {}", e))?;
        Ok(())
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
