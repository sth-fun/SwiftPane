use crate::fs_scan::normalize_dir_path;
use crate::win_util::{run_sta, to_wide};
use std::ffi::c_void;
use windows::core::{Interface, PCWSTR};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::System::Com::CoTaskMemFree;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{
    BHID_SFUIObject, IContextMenu, IContextMenu2, IContextMenu3, IShellItem, IShellItemArray,
    SHCreateItemFromParsingName, SHCreateShellItemArrayFromIDLists, SHParseDisplayName,
    CMINVOKECOMMANDINFOEX, CMF_EXPLORE, CMF_NORMAL,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyMenu, DestroyWindow,
    GetWindowLongPtrW, RegisterClassW, SetForegroundWindow, SetWindowLongPtrW, TrackPopupMenuEx,
    CS_DBLCLKS, GWLP_USERDATA, SW_SHOWNORMAL, TPM_RETURNCMD, TPM_RIGHTBUTTON, WM_DRAWITEM,
    WM_INITMENUPOPUP, WM_MEASUREITEM, WM_MENUCHAR, WNDCLASSW, WS_EX_TOOLWINDOW, WS_POPUP,
};

const CMIC_MASK_UNICODE: u32 = 0x0000_4000;

struct MenuHostState {
    cm2: Option<IContextMenu2>,
    cm3: Option<IContextMenu3>,
}

unsafe extern "system" fn menu_host_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const MenuHostState;
    if !ptr.is_null() {
        let state = &*ptr;
        match msg {
            WM_INITMENUPOPUP | WM_DRAWITEM | WM_MEASUREITEM => {
                if let Some(cm3) = &state.cm3 {
                    let mut res = LRESULT(0);
                    if cm3.HandleMenuMsg2(msg, wparam, lparam, Some(&mut res)).is_ok() {
                        return res;
                    }
                } else if let Some(cm2) = &state.cm2 {
                    if cm2.HandleMenuMsg(msg, wparam, lparam).is_ok() {
                        return LRESULT(0);
                    }
                }
            }
            WM_MENUCHAR => {
                if let Some(cm3) = &state.cm3 {
                    let mut res = LRESULT(0);
                    if cm3.HandleMenuMsg2(msg, wparam, lparam, Some(&mut res)).is_ok() {
                        return res;
                    }
                }
            }
            _ => {}
        }
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

#[tauri::command]
pub async fn show_native_context_menu(paths: Vec<String>, x: i32, y: i32) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    tokio::task::spawn_blocking(move || {
        run_sta(move || unsafe {
            let context_menu: IContextMenu = if paths.len() == 1 {
                let norm = normalize_dir_path(&paths[0]);
                let wide = to_wide(&norm);
                let item: IShellItem = SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()), None)
                    .map_err(|e| format!("Failed to locate item: {}", e.message()))?;
                item.BindToHandler(None, &BHID_SFUIObject)
                    .map_err(|e| format!("Bind IContextMenu failed: {}", e.message()))?
            } else {
                let mut pidls: Vec<*mut ITEMIDLIST> = Vec::with_capacity(paths.len());
                for p in &paths {
                    let norm = normalize_dir_path(p);
                    let wide = to_wide(&norm);
                    let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
                    if SHParseDisplayName(PCWSTR(wide.as_ptr()), None, &mut pidl, 0, None).is_ok()
                        && !pidl.is_null()
                    {
                        pidls.push(pidl);
                    }
                }
                if pidls.is_empty() {
                    return Err("No valid items for context menu".to_string());
                }
                let const_pidls: Vec<*const ITEMIDLIST> =
                    pidls.iter().map(|&p| p as *const ITEMIDLIST).collect();
                let arr: IShellItemArray = SHCreateShellItemArrayFromIDLists(&const_pidls)
                    .map_err(|e| {
                        for p in &pidls {
                            CoTaskMemFree(Some(*p as *const c_void));
                        }
                        format!("ShellItemArray failed: {}", e.message())
                    })?;
                for p in pidls {
                    CoTaskMemFree(Some(p as *const c_void));
                }
                arr.BindToHandler(None, &BHID_SFUIObject)
                    .map_err(|e| format!("Bind multi IContextMenu failed: {}", e.message()))?
            };

            let class_name = to_wide("SwiftPaneNativeMenuHost");
            let hinst = GetModuleHandleW(None).unwrap_or_default();
            let wc = WNDCLASSW {
                style: CS_DBLCLKS,
                lpfnWndProc: Some(menu_host_wnd_proc),
                hInstance: hinst.into(),
                lpszClassName: PCWSTR(class_name.as_ptr()),
                ..Default::default()
            };
            let _ = RegisterClassW(&wc);

            let host_hwnd = CreateWindowExW(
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
            )
            .map_err(|e| format!("Create menu host failed: {}", e.message()))?;

            let host_state = MenuHostState {
                cm2: context_menu.cast::<IContextMenu2>().ok(),
                cm3: context_menu.cast::<IContextMenu3>().ok(),
            };
            SetWindowLongPtrW(
                host_hwnd,
                GWLP_USERDATA,
                &host_state as *const MenuHostState as isize,
            );

            let hmenu = CreatePopupMenu()
                .map_err(|e| format!("CreatePopupMenu failed: {}", e.message()))?;

            const ID_MIN: u32 = 1;
            const ID_MAX: u32 = 0x7FFF;
            if let Err(e) = context_menu.QueryContextMenu(
                hmenu,
                0,
                ID_MIN,
                ID_MAX,
                CMF_NORMAL | CMF_EXPLORE,
            ) {
                let _ = DestroyMenu(hmenu);
                let _ = DestroyWindow(host_hwnd);
                return Err(format!("QueryContextMenu failed: {}", e.message()));
            }

            let _ = SetForegroundWindow(host_hwnd);
            let cmd = TrackPopupMenuEx(
                hmenu,
                (TPM_RETURNCMD | TPM_RIGHTBUTTON).0,
                x,
                y,
                host_hwnd,
                None,
            );

            if cmd.as_bool() && (cmd.0 as u32) >= ID_MIN {
                let id_offset = (cmd.0 as u32) - ID_MIN;
                let invoke = CMINVOKECOMMANDINFOEX {
                    cbSize: std::mem::size_of::<CMINVOKECOMMANDINFOEX>() as u32,
                    fMask: CMIC_MASK_UNICODE,
                    hwnd: host_hwnd,
                    lpVerb: windows::core::PCSTR(id_offset as usize as *const u8),
                    lpVerbW: PCWSTR(id_offset as usize as *const u16),
                    nShow: SW_SHOWNORMAL.0,
                    ptInvoke: POINT { x, y },
                    ..Default::default()
                };
                let _ = context_menu.InvokeCommand(&invoke as *const CMINVOKECOMMANDINFOEX as *const _);
            }

            SetWindowLongPtrW(host_hwnd, GWLP_USERDATA, 0);
            let _ = DestroyMenu(hmenu);
            let _ = DestroyWindow(host_hwnd);
            Ok(())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
