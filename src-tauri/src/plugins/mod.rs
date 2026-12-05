pub mod bulkhead;
pub mod job_object;
pub mod manager;
pub mod manifest;
pub mod vfs_rpc;

use crate::plugins::manager::PluginManager;
use crate::plugins::manifest::{
    PluginActionContext, PluginExecResult, PluginFileStat, PluginReadBytesResult,
    PluginReadTextResult, PluginsOverview, ResolvedIconPackData,
};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;

#[tauri::command]
pub async fn list_plugins(
    state: tauri::State<'_, Arc<PluginManager>>,
) -> Result<PluginsOverview, String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.list_plugins())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn reload_plugins(
    state: tauri::State<'_, Arc<PluginManager>>,
) -> Result<PluginsOverview, String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.reload())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_plugin_enabled(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
    enabled: bool,
) -> Result<PluginsOverview, String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.set_enabled(&plugin_id, enabled))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ensure_plugins_dir(
    state: tauri::State<'_, Arc<PluginManager>>,
) -> Result<String, String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.ensure_plugins_dir())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_plugin_theme_css(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
    theme_id: String,
) -> Result<String, String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.get_theme_css(&plugin_id, &theme_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn execute_plugin_action(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
    action_id: String,
    context: PluginActionContext,
) -> Result<PluginExecResult, String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.execute_action(&plugin_id, &action_id, &context))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn save_plugin_settings(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
    settings: HashMap<String, Value>,
) -> Result<PluginsOverview, String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.save_settings(&plugin_id, settings))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_plugin_script(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
) -> Result<String, String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.get_script_source(&plugin_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn plugin_fs_stat(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
    path: String,
) -> Result<PluginFileStat, String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.fs_stat(&plugin_id, &path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn plugin_fs_read_text(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
    path: String,
    max_bytes: Option<usize>,
) -> Result<PluginReadTextResult, String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.fs_read_text(&plugin_id, &path, max_bytes))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn plugin_exec_command(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
    program: String,
    args: Vec<String>,
    cwd: Option<String>,
    timeout_ms: Option<u64>,
) -> Result<PluginExecResult, String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || {
        mgr.exec_script_command(&plugin_id, &program, &args, cwd.as_deref(), timeout_ms)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn install_plugin_zip(
    state: tauri::State<'_, Arc<PluginManager>>,
    bytes: Vec<u8>,
) -> Result<PluginsOverview, String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.install_zip(&bytes))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn uninstall_plugin(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
    remove_data: bool,
) -> Result<PluginsOverview, String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.uninstall(&plugin_id, remove_data))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_plugin_icon_pack(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
    pack_id: String,
) -> Result<ResolvedIconPackData, String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.get_icon_pack(&plugin_id, &pack_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_plugin_locale_json(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
    code: String,
) -> Result<Value, String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.get_locale_json(&plugin_id, &code))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn plugin_fs_read_bytes(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
    path: String,
    offset: Option<u64>,
    length: Option<usize>,
) -> Result<PluginReadBytesResult, String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.fs_read_bytes(&plugin_id, &path, offset, length))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn plugin_fs_copy(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
    sources: Vec<String>,
    dest_dir: String,
) -> Result<(), String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.fs_copy(&plugin_id, &sources, &dest_dir))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn plugin_fs_move(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
    sources: Vec<String>,
    dest_dir: String,
) -> Result<(), String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.fs_move(&plugin_id, &sources, &dest_dir))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn plugin_fs_trash(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
    paths: Vec<String>,
) -> Result<(), String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.fs_trash(&plugin_id, &paths))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn plugin_storage_get(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
    key: String,
) -> Result<Option<Value>, String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.storage_get(&plugin_id, &key))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn plugin_storage_set(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
    key: String,
    value: Value,
) -> Result<(), String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.storage_set(&plugin_id, &key, value))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn plugin_storage_delete(
    state: tauri::State<'_, Arc<PluginManager>>,
    plugin_id: String,
    key: String,
) -> Result<(), String> {
    let mgr = Arc::clone(state.inner());
    tokio::task::spawn_blocking(move || mgr.storage_delete(&plugin_id, &key))
        .await
        .map_err(|e| e.to_string())?
}
