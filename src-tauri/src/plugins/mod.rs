pub mod bulkhead;
pub mod job_object;
pub mod manager;
pub mod manifest;

use crate::plugins::manager::PluginManager;
use crate::plugins::manifest::{PluginActionContext, PluginExecResult, PluginsOverview};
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
