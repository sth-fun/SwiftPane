use crate::fs_scan::normalize_dir_path;
use crate::models::ClipboardState;
use crate::win_util::{to_wide, wide_to_string};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{BOOL, HANDLE, HGLOBAL, HWND, POINT};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
    RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{
    GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE, GMEM_ZEROINIT,
};
use windows::Win32::System::Ole::CF_HDROP;
use windows::Win32::UI::Shell::{DragQueryFileW, DROPFILES, HDROP};

#[tauri::command]
pub fn clipboard_set_files(paths: Vec<String>, is_cut: bool) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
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

        let hmem = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, total_size)
            .map_err(|e| format!("GlobalAlloc failed: {}", e.message()))?;
        let ptr = GlobalLock(hmem) as *mut u8;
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
        let _ = GlobalUnlock(hmem);

        let eff_name = to_wide("Preferred DropEffect");
        let eff_fmt = RegisterClipboardFormatW(PCWSTR(eff_name.as_ptr()));
        let heff = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, 4)
            .map_err(|e| format!("GlobalAlloc DropEffect failed: {}", e.message()))?;
        let eff_ptr = GlobalLock(heff) as *mut u32;
        if !eff_ptr.is_null() {
            *eff_ptr = if is_cut { 2 } else { 1 };
            let _ = GlobalUnlock(heff);
        }

        OpenClipboard(HWND::default())
            .map_err(|e| format!("OpenClipboard failed: {}", e.message()))?;
        let _ = EmptyClipboard();
        let set1 = SetClipboardData(CF_HDROP.0 as u32, HANDLE(hmem.0));
        if eff_fmt != 0 {
            let _ = SetClipboardData(eff_fmt, HANDLE(heff.0));
        }
        let _ = CloseClipboard();

        set1.map_err(|e| format!("SetClipboardData failed: {}", e.message()))?;
    }
    Ok(())
}

#[tauri::command]
pub fn clipboard_get_files() -> ClipboardState {
    let mut paths = Vec::new();
    let mut is_cut = false;
    unsafe {
        if IsClipboardFormatAvailable(CF_HDROP.0 as u32).is_err() {
            return ClipboardState { paths, is_cut };
        }
        if OpenClipboard(HWND::default()).is_err() {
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
                let ptr = GlobalLock(hglob) as *const u32;
                if !ptr.is_null() {
                    if (*ptr & 2) != 0 {
                        is_cut = true;
                    }
                    let _ = GlobalUnlock(hglob);
                }
            }
        }
        let _ = CloseClipboard();
    }
    ClipboardState { paths, is_cut }
}

#[tauri::command]
pub fn clipboard_copy_text(text: String) -> Result<(), String> {
    unsafe {
        let wide = to_wide(&text);
        let bytes = wide.len() * 2;
        let hmem = GlobalAlloc(GMEM_MOVEABLE, bytes)
            .map_err(|e| format!("GlobalAlloc failed: {}", e.message()))?;
        let ptr = GlobalLock(hmem) as *mut u8;
        if ptr.is_null() {
            return Err("GlobalLock failed".to_string());
        }
        std::ptr::copy_nonoverlapping(wide.as_ptr() as *const u8, ptr, bytes);
        let _ = GlobalUnlock(hmem);

        OpenClipboard(HWND::default())
            .map_err(|e| format!("OpenClipboard failed: {}", e.message()))?;
        let _ = EmptyClipboard();
        let res = SetClipboardData(13, HANDLE(hmem.0)); // CF_UNICODETEXT = 13
        let _ = CloseClipboard();
        res.map_err(|e| format!("SetClipboardData text failed: {}", e.message()))?;
    }
    Ok(())
}
