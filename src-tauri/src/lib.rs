mod clipboard;
mod context_menu;
mod drives;
mod fs_ops;
mod fs_scan;
mod fs_watch;
mod icons;
mod models;
mod preview;
mod recycle_bin;
mod win_util;

use fs_watch::WatchManager;
use icons::IconCache;
use percent_encoding::percent_decode_str;
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_window_state::StateFlags;
use windows::core::w;
use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;

pub struct AppRuntimeState {
    pub minimize_to_tray: AtomicBool,
    pub is_quitting: AtomicBool,
    pub window_ready: AtomicBool,
    pub current_shortcut: Mutex<String>,
}

impl Default for AppRuntimeState {
    fn default() -> Self {
        Self {
            minimize_to_tray: AtomicBool::new(true),
            is_quitting: AtomicBool::new(false),
            window_ready: AtomicBool::new(false),
            current_shortcut: Mutex::new("Alt+E".to_string()),
        }
    }
}

fn parse_query_params(query: Option<&str>) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Some(q) = query else {
        return map;
    };
    for pair in q.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            let decoded_v = percent_decode_str(v).decode_utf8_lossy().into_owned();
            map.insert(k.to_string(), decoded_v);
        }
    }
    map
}

fn mime_for_path(path: &str) -> &'static str {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        _ => "application/octet-stream",
    }
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let visible = win.is_visible().unwrap_or(false);
        let minimized = win.is_minimized().unwrap_or(false);
        if visible && !minimized {
            let _ = win.hide();
        } else {
            show_main_window(app);
        }
    }
}

fn show_main_window(app: &AppHandle) {
    app.state::<AppRuntimeState>()
        .window_ready
        .store(true, Ordering::Release);
    if let Some(win) = app.get_webview_window("main") {
        if win.is_minimized().unwrap_or(false) {
            let _ = win.unminimize();
        }
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[tauri::command]
fn set_minimize_to_tray(state: tauri::State<'_, AppRuntimeState>, enabled: bool) {
    state.minimize_to_tray.store(enabled, Ordering::Relaxed);
}

#[tauri::command]
fn set_global_shortcut(
    app: AppHandle,
    state: tauri::State<'_, AppRuntimeState>,
    shortcut: String,
) -> Result<(), String> {
    let trimmed = shortcut.trim().to_string();
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    if !trimmed.is_empty() {
        gs.register(trimmed.as_str())
            .map_err(|e| format!("Failed to register shortcut '{}': {}", trimmed, e))?;
    }
    if let Ok(mut guard) = state.current_shortcut.lock() {
        *guard = trimmed;
    }
    Ok(())
}

#[tauri::command]
fn reveal_main_window(app: AppHandle) {
    show_main_window(&app);
}

#[tauri::command]
fn quit_app(app: AppHandle, state: tauri::State<'_, AppRuntimeState>) {
    state.is_quitting.store(true, Ordering::Relaxed);
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    unsafe {
        let _ = SetCurrentProcessExplicitAppUserModelID(w!("com.swiftpane.explorer"));
    }

    tauri::Builder::default()
        .manage(WatchManager::default())
        .manage(AppRuntimeState::default())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() - StateFlags::VISIBLE)
                .build(),
        )
        .plugin(tauri_plugin_drag::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        toggle_main_window(app);
                    }
                })
                .build(),
        )
        .register_asynchronous_uri_scheme_protocol("swifticon", |_ctx, req, responder| {
            let params = parse_query_params(req.uri().query());
            let path = params.get("path").cloned().unwrap_or_default();
            let size = params
                .get("size")
                .and_then(|s| s.parse::<i32>().ok())
                .unwrap_or(24);
            let is_dir_hint = params
                .get("kind")
                .map(|v| v == "dir")
                .or_else(|| params.get("dir").map(|v| v == "1"));
            let ext_hint = params.get("ext").cloned();
            tauri::async_runtime::spawn_blocking(move || {
                let bytes = IconCache::global().get_icon_png(
                    &path,
                    size,
                    is_dir_hint,
                    ext_hint.as_deref(),
                );
                let resp = match bytes {
                    Some(data) => tauri::http::Response::builder()
                        .status(200)
                        .header("Content-Type", "image/png")
                        .header("Cache-Control", "max-age=3600")
                        .header("Access-Control-Allow-Origin", "*")
                        .body(data)
                        .unwrap(),
                    None => tauri::http::Response::builder()
                        .status(404)
                        .header("Access-Control-Allow-Origin", "*")
                        .body(Vec::new())
                        .unwrap(),
                };
                responder.respond(resp);
            });
        })
        .register_asynchronous_uri_scheme_protocol("swiftthumb", |_ctx, req, responder| {
            let params = parse_query_params(req.uri().query());
            let path = params.get("path").cloned().unwrap_or_default();
            let size = params
                .get("size")
                .and_then(|s| s.parse::<i32>().ok())
                .unwrap_or(128);
            tauri::async_runtime::spawn_blocking(move || {
                let bytes = IconCache::global().get_thumb_png(&path, size);
                let resp = match bytes {
                    Some(data) => tauri::http::Response::builder()
                        .status(200)
                        .header("Content-Type", "image/png")
                        .header("Cache-Control", "max-age=3600")
                        .header("Access-Control-Allow-Origin", "*")
                        .body(data)
                        .unwrap(),
                    None => tauri::http::Response::builder()
                        .status(404)
                        .header("Access-Control-Allow-Origin", "*")
                        .body(Vec::new())
                        .unwrap(),
                };
                responder.respond(resp);
            });
        })
        .register_asynchronous_uri_scheme_protocol("swiftfile", |_ctx, req, responder| {
            const MAX_SWIFTFILE_BYTES: u64 = 50 * 1024 * 1024;
            let params = parse_query_params(req.uri().query());
            let path = params.get("path").cloned().unwrap_or_default();
            tauri::async_runtime::spawn_blocking(move || {
                let mime = mime_for_path(&path);
                let resp = if mime == "application/octet-stream" {
                    tauri::http::Response::builder()
                        .status(403)
                        .header("Access-Control-Allow-Origin", "*")
                        .body(Vec::new())
                        .unwrap()
                } else {
                    match std::fs::metadata(&path) {
                        Ok(meta) if meta.is_file() => {
                            if meta.len() > MAX_SWIFTFILE_BYTES {
                                tauri::http::Response::builder()
                                    .status(413)
                                    .header("Access-Control-Allow-Origin", "*")
                                    .body(Vec::new())
                                    .unwrap()
                            } else {
                                match std::fs::read(&path) {
                                    Ok(data) => tauri::http::Response::builder()
                                        .status(200)
                                        .header("Content-Type", mime)
                                        .header("Access-Control-Allow-Origin", "*")
                                        .body(data)
                                        .unwrap(),
                                    Err(_) => tauri::http::Response::builder()
                                        .status(404)
                                        .header("Access-Control-Allow-Origin", "*")
                                        .body(Vec::new())
                                        .unwrap(),
                                }
                            }
                        }
                        _ => tauri::http::Response::builder()
                            .status(404)
                            .header("Access-Control-Allow-Origin", "*")
                            .body(Vec::new())
                            .unwrap(),
                    }
                };
                responder.respond(resp);
            });
        })
        .setup(|app| {
            let app_icon = tauri::image::Image::from_bytes(include_bytes!("../icons/128x128.png"))?;

            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_icon(app_icon.clone());
            }

            let show_item = MenuItem::with_id(app, "show", "Show SwiftPane", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&show_item, &quit_item])?;

            let _tray = TrayIconBuilder::new()
                .icon(app_icon)
                .menu(&tray_menu)
                .tooltip("SwiftPane")
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                })
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => show_main_window(app),
                    "quit" => {
                        app.state::<AppRuntimeState>()
                            .is_quitting
                            .store(true, Ordering::Relaxed);
                        app.exit(0);
                    }
                    _ => {}
                })
                .build(app)?;

            let _ = app.global_shortcut().register("Alt+E");
            drives::start_drive_watcher(app.handle().clone());
            std::thread::spawn(|| {
                let _ = IconCache::global().get_icon_png("", 20, Some(true), None);
            });
            let fallback_app = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(1200));
                if !fallback_app
                    .state::<AppRuntimeState>()
                    .window_ready
                    .load(Ordering::Acquire)
                {
                    show_main_window(&fallback_app);
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.app_handle().state::<AppRuntimeState>();
                if !state.is_quitting.load(Ordering::Relaxed)
                    && state.minimize_to_tray.load(Ordering::Relaxed)
                {
                    let _ = window.hide();
                    api.prevent_close();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            drives::get_known_folders,
            drives::get_drives,
            drives::get_wsl_distros,
            drives::get_network_locations,
            drives::resolve_env_path,
            drives::eject_drive,
            drives::disconnect_network_drive,
            fs_scan::scan_directory,
            fs_scan::list_subfolders,
            fs_ops::copy_items,
            fs_ops::move_items,
            fs_ops::delete_items,
            fs_ops::rename_item,
            fs_ops::create_folder,
            fs_ops::create_file,
            fs_ops::open_item,
            fs_ops::open_with,
            fs_ops::get_available_terminals,
            fs_ops::open_in_terminal,
            fs_ops::show_properties,
            fs_ops::filter_directories,
            clipboard::clipboard_set_files,
            clipboard::clipboard_get_files,
            clipboard::clipboard_copy_text,
            clipboard::clipboard_paste_virtual_files,
            recycle_bin::list_recycle_bin,
            recycle_bin::restore_recycle_items,
            recycle_bin::empty_recycle_bin,
            context_menu::show_native_context_menu,
            preview::get_file_preview,
            fs_watch::watch_directory,
            set_minimize_to_tray,
            set_global_shortcut,
            reveal_main_window,
            quit_app,
        ])
        .run(tauri::generate_context!())
        .expect("error while running SwiftPane");
}
