use crate::fs_scan::normalize_dir_path;
use crate::models::ClipboardState;
use crate::win_util::{
    is_invalid_win_filename_char, is_reserved_dos_name, to_wide, wide_to_string,
};
use std::collections::HashMap;
use std::ffi::c_void;
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{GlobalFree, BOOL, HANDLE, HGLOBAL, HWND, POINT};
use windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_DIRECTORY;
use windows::Win32::System::Com::{
    IDataObject, IStream, DVASPECT_CONTENT, FORMATETC, STGMEDIUM, TYMED_HGLOBAL, TYMED_ISTREAM,
};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
    RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{
    GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE, GMEM_ZEROINIT,
};
use windows::Win32::System::Ole::{
    OleGetClipboard, OleInitialize, OleUninitialize, ReleaseStgMedium, CF_HDROP,
};
use windows::Win32::UI::Shell::{
    DragQueryFileW, DROPFILES, FD_ATTRIBUTES, FD_FILESIZE, FILEDESCRIPTORW, FILEGROUPDESCRIPTORW,
    HDROP,
};

struct OleGuard {
    should_uninit: bool,
}

impl OleGuard {
    fn init() -> Self {
        let hr = unsafe { OleInitialize(None) };
        Self {
            should_uninit: hr.is_ok(),
        }
    }
}

impl Drop for OleGuard {
    fn drop(&mut self) {
        if self.should_uninit {
            unsafe {
                OleUninitialize();
            }
        }
    }
}

struct StgMediumGuard(STGMEDIUM);

impl Drop for StgMediumGuard {
    fn drop(&mut self) {
        unsafe {
            ReleaseStgMedium(&mut self.0);
        }
    }
}

struct GlobalMemGuard(Option<HGLOBAL>);

impl GlobalMemGuard {
    fn new(handle: HGLOBAL) -> Self {
        Self(Some(handle))
    }

    fn handle(&self) -> HGLOBAL {
        self.0.unwrap_or_default()
    }

    fn disarm(&mut self) {
        self.0 = None;
    }
}

impl Drop for GlobalMemGuard {
    fn drop(&mut self) {
        if let Some(h) = self.0.take() {
            unsafe {
                let _ = GlobalFree(h);
            }
        }
    }
}

unsafe fn open_clipboard_with_retry() -> Result<(), String> {
    let mut last_msg = String::new();
    for attempt in 0..3 {
        match OpenClipboard(HWND::default()) {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_msg = e.message().to_string();
                if attempt < 2 {
                    std::thread::sleep(std::time::Duration::from_millis(15));
                }
            }
        }
    }
    Err(format!("OpenClipboard failed: {}", last_msg))
}

fn sanitize_relative_path(raw: &str) -> Result<Vec<String>, String> {
    let mut parts = Vec::new();
    for seg in raw.split(['\\', '/']) {
        if seg.is_empty() || seg == "." {
            continue;
        }
        let trimmed_tail = seg.trim_end_matches(['.', ' ']);
        if seg.ends_with(['.', ' '])
            || trimmed_tail.is_empty()
            || trimmed_tail == "."
            || trimmed_tail == ".."
            || seg.chars().any(is_invalid_win_filename_char)
            || is_reserved_dos_name(seg)
        {
            return Err(format!("Rejected unsafe clipboard path segment: '{}'", raw));
        }
        parts.push(seg.to_string());
    }
    if parts.is_empty() {
        return Err("Empty virtual file path in clipboard".to_string());
    }
    Ok(parts)
}

fn unique_copy_path(dest_root: &Path, name: &str, is_dir: bool) -> (String, PathBuf) {
    let direct = dest_root.join(name);
    if !direct.exists() {
        return (name.to_string(), direct);
    }
    let (stem, ext) = if is_dir {
        (name, "")
    } else if let Some(dot) = name.rfind('.') {
        if dot > 0 {
            (&name[..dot], &name[dot..])
        } else {
            (name, "")
        }
    } else {
        (name, "")
    };

    let first_name = format!("{} - Copy{}", stem, ext);
    let first_path = dest_root.join(&first_name);
    if !first_path.exists() {
        return (first_name, first_path);
    }

    let mut n = 2usize;
    loop {
        let cand_name = format!("{} - Copy ({}){}", stem, n, ext);
        let cand_path = dest_root.join(&cand_name);
        if !cand_path.exists() {
            return (cand_name, cand_path);
        }
        n += 1;
    }
}

unsafe fn write_stream_to_file(stream: &IStream, target: &Path) -> Result<(), String> {
    let file = File::create(target)
        .map_err(|e| format!("Failed to create '{}': {}", target.display(), e))?;
    let mut writer = BufWriter::new(file);
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let mut read_bytes = 0u32;
        let hr = stream.Read(
            buf.as_mut_ptr() as *mut c_void,
            buf.len() as u32,
            Some(&mut read_bytes),
        );
        if hr.is_err() {
            return Err(format!(
                "Stream read failed for '{}': 0x{:08X}",
                target.display(),
                hr.0
            ));
        }
        if read_bytes == 0 {
            break;
        }
        writer
            .write_all(&buf[..read_bytes as usize])
            .map_err(|e| format!("Write failed '{}': {}", target.display(), e))?;
    }
    writer
        .flush()
        .map_err(|e| format!("Flush failed '{}': {}", target.display(), e))?;
    Ok(())
}

#[tauri::command]
pub async fn clipboard_set_files(paths: Vec<String>, is_cut: bool) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        unsafe {
            let mut wide_list: Vec<u16> = Vec::new();
            for p in &paths {
                let norm = normalize_dir_path(p);
                wide_list.extend(norm.encode_utf16());
                wide_list.push(0);
            }
            wide_list.push(0);

            let header_size = std::mem::size_of::<DROPFILES>();
            let data_bytes = wide_list.len() * 2;
            let total_size = header_size + data_bytes;

            let mut hmem_guard = GlobalMemGuard::new(
                GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, total_size)
                    .map_err(|e| format!("GlobalAlloc failed: {}", e.message()))?,
            );
            let ptr = GlobalLock(hmem_guard.handle()) as *mut u8;
            if ptr.is_null() {
                return Err("GlobalLock failed".to_string());
            }

            let df = DROPFILES {
                pFiles: header_size as u32,
                pt: POINT { x: 0, y: 0 },
                fNC: BOOL(0),
                fWide: BOOL(1),
            };
            std::ptr::copy_nonoverlapping(&df as *const DROPFILES as *const u8, ptr, header_size);
            std::ptr::copy_nonoverlapping(
                wide_list.as_ptr() as *const u8,
                ptr.add(header_size),
                data_bytes,
            );
            let _ = GlobalUnlock(hmem_guard.handle());

            let eff_name = to_wide("Preferred DropEffect");
            let eff_fmt = RegisterClipboardFormatW(PCWSTR(eff_name.as_ptr()));
            let mut heff_guard = GlobalMemGuard::new(
                GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, 4)
                    .map_err(|e| format!("GlobalAlloc DropEffect failed: {}", e.message()))?,
            );
            let eff_ptr = GlobalLock(heff_guard.handle()) as *mut u32;
            if !eff_ptr.is_null() {
                *eff_ptr = if is_cut { 2 } else { 1 };
                let _ = GlobalUnlock(heff_guard.handle());
            }

            open_clipboard_with_retry()?;
            let _ = EmptyClipboard();
            let set1 = SetClipboardData(CF_HDROP.0 as u32, HANDLE(hmem_guard.handle().0));
            if set1.is_ok() {
                hmem_guard.disarm();
                if eff_fmt != 0 && SetClipboardData(eff_fmt, HANDLE(heff_guard.handle().0)).is_ok()
                {
                    heff_guard.disarm();
                }
            }
            let _ = CloseClipboard();

            set1.map_err(|e| format!("SetClipboardData failed: {}", e.message()))?;
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Clipboard task failed: {}", e))?
}

#[tauri::command]
pub async fn clipboard_get_files() -> ClipboardState {
    tokio::task::spawn_blocking(move || {
        let mut paths = Vec::new();
        let mut is_cut = false;
        unsafe {
            if IsClipboardFormatAvailable(CF_HDROP.0 as u32).is_err() {
                return ClipboardState { paths, is_cut };
            }
            if open_clipboard_with_retry().is_err() {
                return ClipboardState { paths, is_cut };
            }
            if let Ok(handle) = GetClipboardData(CF_HDROP.0 as u32) {
                let hdrop = HDROP(handle.0);
                let count = DragQueryFileW(hdrop, 0xFFFFFFFF, None);
                for i in 0..count {
                    let len = DragQueryFileW(hdrop, i, None) as usize;
                    if len > 0 {
                        let mut buf = vec![0u16; len + 1];
                        DragQueryFileW(hdrop, i, Some(&mut buf));
                        paths.push(wide_to_string(&buf));
                    }
                }
            }
            let eff_name = to_wide("Preferred DropEffect");
            let eff_fmt = RegisterClipboardFormatW(PCWSTR(eff_name.as_ptr()));
            if eff_fmt != 0 {
                if let Ok(eff_handle) = GetClipboardData(eff_fmt) {
                    let hglob = HGLOBAL(eff_handle.0);
                    if GlobalSize(hglob) >= std::mem::size_of::<u32>() {
                        let ptr = GlobalLock(hglob) as *const u32;
                        if !ptr.is_null() {
                            if (std::ptr::read_unaligned(ptr) & 2) != 0 {
                                is_cut = true;
                            }
                            let _ = GlobalUnlock(hglob);
                        }
                    }
                }
            }
            let _ = CloseClipboard();
        }
        ClipboardState { paths, is_cut }
    })
    .await
    .unwrap_or(ClipboardState {
        paths: Vec::new(),
        is_cut: false,
    })
}

#[tauri::command]
pub async fn clipboard_copy_text(text: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        unsafe {
            let wide = to_wide(&text);
            let bytes = wide.len() * 2;
            let mut hmem_guard = GlobalMemGuard::new(
                GlobalAlloc(GMEM_MOVEABLE, bytes)
                    .map_err(|e| format!("GlobalAlloc failed: {}", e.message()))?,
            );
            let ptr = GlobalLock(hmem_guard.handle()) as *mut u8;
            if ptr.is_null() {
                return Err("GlobalLock failed".to_string());
            }
            std::ptr::copy_nonoverlapping(wide.as_ptr() as *const u8, ptr, bytes);
            let _ = GlobalUnlock(hmem_guard.handle());

            open_clipboard_with_retry()?;
            let _ = EmptyClipboard();
            let res = SetClipboardData(13, HANDLE(hmem_guard.handle().0)); // CF_UNICODETEXT = 13
            if res.is_ok() {
                hmem_guard.disarm();
            }
            let _ = CloseClipboard();
            res.map_err(|e| format!("SetClipboardData text failed: {}", e.message()))?;
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Clipboard task failed: {}", e))?
}

#[tauri::command]
pub async fn clipboard_paste_virtual_files(dest_dir: String) -> Result<usize, String> {
    tokio::task::spawn_blocking(move || {
        std::thread::spawn(move || unsafe {
            let _ole = OleGuard::init();
            let clean_dest = normalize_dir_path(&dest_dir);
            let dest_root = Path::new(&clean_dest);
            if !dest_root.is_dir() {
                return Err(format!(
                    "Destination directory does not exist: {}",
                    clean_dest
                ));
            }

            let data_obj: IDataObject = OleGetClipboard()
                .map_err(|e| format!("OleGetClipboard failed: {}", e.message()))?;

            let fgd_name = to_wide("FileGroupDescriptorW");
            let fc_name = to_wide("FileContents");
            let cf_fgdw = RegisterClipboardFormatW(PCWSTR(fgd_name.as_ptr()));
            let cf_fc = RegisterClipboardFormatW(PCWSTR(fc_name.as_ptr()));
            if cf_fgdw == 0 || cf_fc == 0 {
                return Ok(0);
            }

            let fgd_fmt = FORMATETC {
                cfFormat: cf_fgdw as u16,
                ptd: std::ptr::null_mut(),
                dwAspect: DVASPECT_CONTENT.0,
                lindex: -1,
                tymed: TYMED_HGLOBAL.0 as u32,
            };

            let fgd_medium = match data_obj.GetData(&fgd_fmt) {
                Ok(m) => StgMediumGuard(m),
                Err(_) => return Ok(0),
            };

            if fgd_medium.0.tymed != TYMED_HGLOBAL.0 as u32 {
                return Ok(0);
            }

            let descriptors: Vec<FILEDESCRIPTORW> = {
                let hglob = fgd_medium.0.u.hGlobal;
                let byte_size = GlobalSize(hglob);
                if byte_size < std::mem::size_of::<u32>() {
                    return Err("Invalid FileGroupDescriptorW buffer size".to_string());
                }
                let ptr = GlobalLock(hglob) as *const FILEGROUPDESCRIPTORW;
                if ptr.is_null() {
                    return Err("GlobalLock failed for FileGroupDescriptorW".to_string());
                }
                let count = std::ptr::read_unaligned(std::ptr::addr_of!((*ptr).cItems)) as usize;
                let base = std::ptr::addr_of!((*ptr).fgd) as *const FILEDESCRIPTORW;
                let header_bytes = (base as usize).saturating_sub(ptr as usize);
                let total_bytes = count
                    .checked_mul(std::mem::size_of::<FILEDESCRIPTORW>())
                    .and_then(|items_bytes| header_bytes.checked_add(items_bytes));
                if total_bytes.is_none_or(|total| total > byte_size) {
                    let _ = GlobalUnlock(hglob);
                    return Err("Truncated FileGroupDescriptorW clipboard data".to_string());
                }
                let mut items = Vec::with_capacity(count);
                for i in 0..count {
                    items.push(std::ptr::read_unaligned(base.add(i)));
                }
                let _ = GlobalUnlock(hglob);
                items
            };
            drop(fgd_medium);

            if descriptors.is_empty() {
                return Ok(0);
            }

            let mut root_remap: HashMap<String, String> = HashMap::new();
            let mut pasted_count = 0usize;

            for (i, desc) in descriptors.iter().enumerate() {
                let file_name_buf = desc.cFileName;
                let raw_rel = wide_to_string(&file_name_buf);
                let parts = sanitize_relative_path(&raw_rel)?;
                let is_dir = ((desc.dwFlags & FD_ATTRIBUTES.0 as u32) != 0
                    && (desc.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY.0) != 0)
                    || raw_rel.ends_with('\\')
                    || raw_rel.ends_with('/');

                let root_orig = &parts[0];
                let root_key = root_orig.to_lowercase();
                let mapped_root = if let Some(existing) = root_remap.get(&root_key) {
                    existing.clone()
                } else {
                    let root_is_dir = parts.len() > 1 || is_dir;
                    let (chosen_name, _) = unique_copy_path(dest_root, root_orig, root_is_dir);
                    root_remap.insert(root_key, chosen_name.clone());
                    chosen_name
                };

                let mut target_path = dest_root.join(&mapped_root);
                for seg in &parts[1..] {
                    target_path.push(seg);
                }

                if is_dir {
                    std::fs::create_dir_all(&target_path).map_err(|e| {
                        format!("Failed to create folder '{}': {}", target_path.display(), e)
                    })?;
                    pasted_count += 1;
                    continue;
                }

                if let Some(parent) = target_path.parent() {
                    std::fs::create_dir_all(parent).map_err(|e| {
                        format!("Failed to create parent '{}': {}", parent.display(), e)
                    })?;
                }

                let fc_fmt = FORMATETC {
                    cfFormat: cf_fc as u16,
                    ptd: std::ptr::null_mut(),
                    dwAspect: DVASPECT_CONTENT.0,
                    lindex: i as i32,
                    tymed: (TYMED_ISTREAM.0 | TYMED_HGLOBAL.0) as u32,
                };

                let medium = StgMediumGuard(data_obj.GetData(&fc_fmt).map_err(|e| {
                    format!("GetData FileContents '{}' failed: {}", raw_rel, e.message())
                })?);

                if medium.0.tymed == TYMED_ISTREAM.0 as u32 {
                    let stream_opt: &Option<IStream> = &medium.0.u.pstm;
                    let stream = stream_opt
                        .as_ref()
                        .ok_or_else(|| format!("Empty IStream for '{}'", raw_rel))?;
                    write_stream_to_file(stream, &target_path)?;
                } else if medium.0.tymed == TYMED_HGLOBAL.0 as u32 {
                    let hglob = medium.0.u.hGlobal;
                    let global_len = GlobalSize(hglob);
                    let ptr = GlobalLock(hglob) as *const u8;
                    if ptr.is_null() && global_len > 0 {
                        return Err(format!("GlobalLock failed for FileContents '{}'", raw_rel));
                    }
                    let write_len = if (desc.dwFlags & FD_FILESIZE.0 as u32) != 0 {
                        let declared =
                            ((desc.nFileSizeHigh as u64) << 32) | (desc.nFileSizeLow as u64);
                        if declared <= global_len as u64 {
                            declared as usize
                        } else {
                            global_len
                        }
                    } else {
                        global_len
                    };
                    let write_res = (|| -> Result<(), String> {
                        let mut file = File::create(&target_path).map_err(|e| {
                            format!("Failed to create '{}': {}", target_path.display(), e)
                        })?;
                        if write_len > 0 {
                            let slice = std::slice::from_raw_parts(ptr, write_len);
                            file.write_all(slice).map_err(|e| {
                                format!("Write failed '{}': {}", target_path.display(), e)
                            })?;
                        }
                        Ok(())
                    })();
                    let _ = GlobalUnlock(hglob);
                    write_res?;
                } else {
                    return Err(format!(
                        "Unsupported clipboard medium tymed {} for '{}'",
                        medium.0.tymed, raw_rel
                    ));
                }

                pasted_count += 1;
            }

            Ok(pasted_count)
        })
        .join()
        .map_err(|_| "OLE clipboard STA thread panicked".to_string())?
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::sanitize_relative_path;

    #[test]
    fn sanitize_relative_path_allows_valid_nested_paths() {
        assert_eq!(
            sanitize_relative_path(r"folder\sub\report.txt").unwrap(),
            vec!["folder", "sub", "report.txt"]
        );
        assert_eq!(
            sanitize_relative_path("./docs/README.md").unwrap(),
            vec!["docs", "README.md"]
        );
    }

    #[test]
    fn sanitize_relative_path_rejects_traversal_and_invalid_segments() {
        for bad in [
            "",
            ".",
            "..",
            r".. \payload.txt",
            r"a\..\b",
            r"a\.. \b",
            r"a\file.",
            r"a\file ",
            r"C:\evil.txt",
            r"a\b:c",
            "a\\bad*name.txt",
            "a\\bad\0name.txt",
            "CON",
            "con.txt",
            r"sub\NUL.bin",
            r"sub\COM1",
            r"sub\lpt9.log",
        ] {
            assert!(
                sanitize_relative_path(bad).is_err(),
                "expected rejection for '{}'",
                bad
            );
        }
    }
}
