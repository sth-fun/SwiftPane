mod autostart;
mod clipboard;
mod context_menu;
mod drives;
mod fs_ops;
mod fs_scan;
mod fs_watch;
mod icons;
mod models;
mod plugins;
mod preview;
mod recycle_bin;
mod updater;
mod vfs;
mod win_util;

use fs_watch::WatchManager;
use icons::IconCache;
use models::AppInfo;
use percent_encoding::percent_decode_str;
use std::collections::HashMap;
use std::io::Read;
use std::os::windows::fs::MetadataExt;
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
    pub start_hidden: AtomicBool,
    pub current_shortcut: Mutex<String>,
    pub tray_show_item: Mutex<Option<MenuItem<tauri::Wry>>>,
    pub tray_quit_item: Mutex<Option<MenuItem<tauri::Wry>>>,
}

impl AppRuntimeState {
    fn with_start_hidden(start_hidden: bool) -> Self {
        Self {
            start_hidden: AtomicBool::new(start_hidden),
            ..Self::default()
        }
    }
}

impl Default for AppRuntimeState {
    fn default() -> Self {
        Self {
            minimize_to_tray: AtomicBool::new(true),
            is_quitting: AtomicBool::new(false),
            window_ready: AtomicBool::new(false),
            start_hidden: AtomicBool::new(false),
            current_shortcut: Mutex::new("Alt+E".to_string()),
            tray_show_item: Mutex::new(None),
            tray_quit_item: Mutex::new(None),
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

fn build_response(
    status: u16,
    content_type: Option<&str>,
    cache_control: Option<&str>,
    body: Vec<u8>,
) -> tauri::http::Response<Vec<u8>> {
    let mut builder = tauri::http::Response::builder()
        .status(status)
        .header("Access-Control-Allow-Origin", "*")
        .header("X-Content-Type-Options", "nosniff");
    if let Some(ct) = content_type {
        builder = builder.header("Content-Type", ct);
    }
    if let Some(cc) = cache_control {
        builder = builder.header("Cache-Control", cc);
    }
    builder.body(body).unwrap()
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
    let state = app.state::<AppRuntimeState>();
    state.start_hidden.store(false, Ordering::Release);
    state.window_ready.store(true, Ordering::Release);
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
    let mut guard = state
        .current_shortcut
        .lock()
        .map_err(|_| "Shortcut state lock poisoned".to_string())?;
    let prev = guard.clone();
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    if !trimmed.is_empty() {
        if let Err(e) = gs.register(trimmed.as_str()) {
            if !prev.is_empty() {
                let _ = gs.register(prev.as_str());
            }
            return Err(format!("Failed to register shortcut '{}': {}", trimmed, e));
        }
    }
    *guard = trimmed;
    Ok(())
}

fn format_arch_label(arch: &str) -> String {
    match arch {
        "x86_64" => "x64".to_string(),
        "aarch64" => "ARM64".to_string(),
        other => other.to_string(),
    }
}

#[tauri::command]
fn get_app_info() -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        build_number: env!("SWIFTPANE_BUILD_NUMBER").to_string(),
        tauri_version: tauri::VERSION.to_string(),
        arch: format_arch_label(std::env::consts::ARCH),
        os: "Windows".to_string(),
    }
}

#[tauri::command]
fn set_tray_labels(
    state: tauri::State<'_, AppRuntimeState>,
    show_label: String,
    quit_label: String,
) {
    let show_item = state
        .tray_show_item
        .lock()
        .ok()
        .and_then(|guard| guard.clone());
    let quit_item = state
        .tray_quit_item
        .lock()
        .ok()
        .and_then(|guard| guard.clone());
    if let Some(item) = show_item {
        let _ = item.set_text(show_label);
    }
    if let Some(item) = quit_item {
        let _ = item.set_text(quit_label);
    }
}

#[tauri::command]
fn reveal_main_window(app: AppHandle) {
    let state = app.state::<AppRuntimeState>();
    if state.start_hidden.swap(false, Ordering::AcqRel) {
        state.window_ready.store(true, Ordering::Release);
        return;
    }
    show_main_window(&app);
}

#[tauri::command]
fn quit_app(app: AppHandle, state: tauri::State<'_, AppRuntimeState>) {
    state.is_quitting.store(true, Ordering::Relaxed);
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    updater::handle_post_update_startup();

    unsafe {
        let _ = SetCurrentProcessExplicitAppUserModelID(w!("com.swiftpane.explorer"));
    }

    let runtime_state = AppRuntimeState::with_start_hidden(autostart::has_silent_startup_arg(
        std::env::args().skip(1),
    ));
    let safe_mode = plugins::manager::has_safe_mode_arg(std::env::args().skip(1));
    let plugin_manager = std::sync::Arc::new(plugins::manager::PluginManager::from_env(safe_mode));

    tauri::Builder::default()
        .manage(WatchManager::default())
        .manage(runtime_state)
        .manage(plugin_manager)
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
                let payload =
                    IconCache::global().get_icon_png(&path, size, is_dir_hint, ext_hint.as_deref());
                let resp = match payload {
                    Some(item) => build_response(
                        200,
                        Some("image/png"),
                        Some(if item.cacheable {
                            "max-age=3600"
                        } else {
                            "no-store"
                        }),
                        item.bytes,
                    ),
                    None => build_response(404, None, Some("no-store"), Vec::new()),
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
                    Some(data) => {
                        build_response(200, Some("image/png"), Some("max-age=3600"), data)
                    }
                    None => build_response(404, None, Some("no-store"), Vec::new()),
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
                    build_response(403, None, None, Vec::new())
                } else {
                    match std::fs::metadata(&path) {
                        Ok(meta) if !meta.is_file() => build_response(404, None, None, Vec::new()),
                        Ok(meta)
                            if crate::win_util::is_cloud_placeholder_attrs(
                                meta.file_attributes(),
                            ) =>
                        {
                            build_response(403, None, None, Vec::new())
                        }
                        Ok(meta) if meta.len() > MAX_SWIFTFILE_BYTES => {
                            build_response(413, None, None, Vec::new())
                        }
                        Ok(meta) => match std::fs::File::open(&path) {
                            Ok(file) => {
                                let mut data = Vec::with_capacity(
                                    (meta.len() as usize).min(MAX_SWIFTFILE_BYTES as usize),
                                );
                                match file.take(MAX_SWIFTFILE_BYTES + 1).read_to_end(&mut data) {
                                    Ok(_) if (data.len() as u64) > MAX_SWIFTFILE_BYTES => {
                                        build_response(413, None, None, Vec::new())
                                    }
                                    Ok(_) => build_response(200, Some(mime), None, data),
                                    Err(_) => build_response(404, None, None, Vec::new()),
                                }
                            }
                            Err(_) => build_response(404, None, None, Vec::new()),
                        },
                        Err(_) => build_response(404, None, None, Vec::new()),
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
            {
                let state = app.state::<AppRuntimeState>();
                if let Ok(mut guard) = state.tray_show_item.lock() {
                    *guard = Some(show_item.clone());
                };
                if let Ok(mut guard) = state.tray_quit_item.lock() {
                    *guard = Some(quit_item.clone());
                };
            }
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
                let state = fallback_app.state::<AppRuntimeState>();
                if !state.window_ready.load(Ordering::Acquire)
                    && !state.start_hidden.load(Ordering::Acquire)
                {
                    show_main_window(&fallback_app);
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let state = window.app_handle().state::<AppRuntimeState>();
                    if !state.is_quitting.load(Ordering::Relaxed)
                        && state.minimize_to_tray.load(Ordering::Relaxed)
                    {
                        let _ = window.hide();
                        api.prevent_close();
                    }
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
            fs_ops::open_external_url,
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
            icons::invalidate_dir_icons,
            vfs::registry::list_providers,
            plugins::list_plugins,
            plugins::reload_plugins,
            plugins::set_plugin_enabled,
            plugins::ensure_plugins_dir,
            plugins::get_plugin_theme_css,
            plugins::execute_plugin_action,
            plugins::save_plugin_settings,
            plugins::get_plugin_script,
            plugins::plugin_fs_stat,
            plugins::plugin_fs_read_text,
            plugins::plugin_exec_command,
            plugins::install_plugin_zip,
            plugins::uninstall_plugin,
            plugins::get_plugin_icon_pack,
            plugins::get_plugin_locale_json,
            plugins::plugin_fs_read_bytes,
            plugins::plugin_fs_copy,
            plugins::plugin_fs_move,
            plugins::plugin_fs_trash,
            plugins::plugin_storage_get,
            plugins::plugin_storage_set,
            plugins::plugin_storage_delete,
            updater::check_for_update,
            updater::download_and_install_update,
            autostart::get_autostart_state,
            autostart::set_autostart,
            set_minimize_to_tray,
            set_global_shortcut,
            set_tray_labels,
            get_app_info,
            reveal_main_window,
            quit_app,
        ])
        .run(tauri::generate_context!())
        .expect("error while running SwiftPane");
}

#[cfg(test)]
mod tests {
    use super::{
        build_response, format_arch_label, get_app_info, mime_for_path, parse_query_params,
    };

    #[test]
    fn parse_query_params_decodes_and_ignores_malformed_pairs() {
        assert!(parse_query_params(None).is_empty());
        assert!(parse_query_params(Some("")).is_empty());

        let parsed =
            parse_query_params(Some("path=D%3A%5C%E6%B5%8B%E8%AF%95%20dir&size=24&broken"));
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed.get("path").map(String::as_str), Some(r"D:\测试 dir"));
        assert_eq!(parsed.get("size").map(String::as_str), Some("24"));
        assert!(!parsed.contains_key("broken"));
    }

    #[test]
    fn mime_for_path_maps_supported_images_and_rejects_unknown() {
        assert_eq!(mime_for_path("C:\\a\\photo.PNG"), "image/png");
        assert_eq!(mime_for_path("pic.jpg"), "image/jpeg");
        assert_eq!(mime_for_path("pic.JPEG"), "image/jpeg");
        assert_eq!(mime_for_path("vec.svg"), "image/svg+xml");
        assert_eq!(mime_for_path("hero.avif"), "image/avif");
        assert_eq!(mime_for_path("app.ico"), "image/x-icon");
        assert_eq!(mime_for_path("notes.txt"), "application/octet-stream");
        assert_eq!(mime_for_path("README"), "application/octet-stream");
    }

    #[test]
    fn build_response_sets_security_and_optional_headers() {
        let resp = build_response(200, Some("image/png"), Some("max-age=3600"), vec![1, 2, 3]);
        assert_eq!(resp.status().as_u16(), 200);
        assert_eq!(resp.headers()["access-control-allow-origin"], "*");
        assert_eq!(resp.headers()["x-content-type-options"], "nosniff");
        assert_eq!(resp.headers()["content-type"], "image/png");
        assert_eq!(resp.headers()["cache-control"], "max-age=3600");
        assert_eq!(resp.body(), &vec![1, 2, 3]);

        let err = build_response(403, None, None, Vec::new());
        assert_eq!(err.status().as_u16(), 403);
        assert_eq!(err.headers()["x-content-type-options"], "nosniff");
        assert!(!err.headers().contains_key("content-type"));
        assert!(!err.headers().contains_key("cache-control"));
    }

    #[test]
    fn format_arch_label_cases() {
        assert_eq!(format_arch_label("x86_64"), "x64");
        assert_eq!(format_arch_label("aarch64"), "ARM64");
        assert_eq!(format_arch_label("x86"), "x86");
    }

    #[test]
    fn app_info_contains_valid_version_and_build_number() {
        let info = get_app_info();
        assert!(!info.version.is_empty());
        assert!(info.build_number.parse::<u64>().is_ok());
    }
}
