use crate::drives::get_drives_sync;
use crate::models::RecycleBinEntry;
use crate::win_util::{
    create_shell_item, filetime_i64_to_unix_ms, run_sta, to_wide, utf16_bytes_to_string,
};
use std::cmp::Reverse;
use std::fs::File;
use std::io::Read;
use std::path::Path;
use windows::core::PCWSTR;
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
use windows::Win32::UI::Shell::{
    FileOperation, IFileOperation, SHEmptyRecycleBinW, FOF_SILENT, SHERB_NOCONFIRMATION,
    SHERB_NOPROGRESSUI, SHERB_NOSOUND,
};

fn parse_recycle_metadata(i_path: &Path) -> Option<RecycleBinEntry> {
    let mut f = File::open(i_path).ok()?;
    let mut buf = Vec::new();
    f.read_to_end(&mut buf).ok()?;
    if buf.len() < 24 {
        return None;
    }
    let version = u64::from_le_bytes(buf[0..8].try_into().ok()?);
    let size = i64::from_le_bytes(buf[8..16].try_into().ok()?).max(0) as u64;
    let deleted_ft = i64::from_le_bytes(buf[16..24].try_into().ok()?);
    let deleted_ms = filetime_i64_to_unix_ms(deleted_ft);

    let orig_path = if version == 2 && buf.len() >= 28 {
        let char_count = u32::from_le_bytes(buf[24..28].try_into().ok()?) as usize;
        let end = (28 + char_count * 2).min(buf.len());
        utf16_bytes_to_string(&buf[28..end])
    } else if version == 1 && buf.len() >= 544 {
        utf16_bytes_to_string(&buf[24..544])
    } else {
        return None;
    };

    if orig_path.is_empty() {
        return None;
    }

    let i_name = i_path.file_name()?.to_string_lossy();
    let suffix = i_name.strip_prefix("$I")?;
    let r_path = i_path.with_file_name(format!("$R{}", suffix));
    if !r_path.exists() {
        return None;
    }

    let is_dir = r_path.is_dir();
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
        let mut items = Vec::new();
        for drive in get_drives_sync() {
            if drive.drive_type != "fixed" && drive.drive_type != "removable" {
                continue;
            }
            let bin_root = Path::new(&drive.path).join("$Recycle.Bin");
            if let Ok(sid_dirs) = std::fs::read_dir(&bin_root) {
                for sid_entry in sid_dirs.flatten() {
                    let sid_path = sid_entry.path();
                    if !sid_path.is_dir() {
                        continue;
                    }
                    if let Ok(entries) = std::fs::read_dir(&sid_path) {
                        for entry in entries.flatten() {
                            let p = entry.path();
                            if let Some(fname) = p.file_name().and_then(|s| s.to_str()) {
                                if fname.starts_with("$I") {
                                    if let Some(parsed) = parse_recycle_metadata(&p) {
                                        items.push(parsed);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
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
        run_sta(move || unsafe {
            let op: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)
                .map_err(|e| format!("IFileOperation init failed: {}", e.message()))?;
            let _ = op.SetOperationFlags(FOF_SILENT);

            let mut meta_to_remove = Vec::new();

            for item in &items {
                let r_path = Path::new(&item.recycle_path);
                let orig_path = Path::new(&item.original_path);
                if !r_path.exists() {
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
                            meta_to_remove.push(r_path.with_file_name(format!("$I{}", suffix)));
                        }
                    }
                }
            }

            op.PerformOperations()
                .map_err(|e| format!("Restore failed: {}", e.message()))?;

            for meta in meta_to_remove {
                let _ = std::fs::remove_file(meta);
            }
            Ok(())
        })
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
                let remaining: usize = get_drives_sync()
                    .into_iter()
                    .filter_map(|drive| std::fs::read_dir(Path::new(&drive.path).join("$Recycle.Bin")).ok())
                    .flatten()
                    .flatten()
                    .filter_map(|sid| std::fs::read_dir(sid.path()).ok())
                    .flatten()
                    .flatten()
                    .filter(|e| e.file_name().to_string_lossy().starts_with("$I"))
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
