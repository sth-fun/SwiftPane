use crate::fs_scan::normalize_dir_path;
use crate::models::ProviderCapabilities;
use crate::plugins::bulkhead::PluginBulkhead;
use crate::plugins::job_object::{run_command_in_job, spawn_detached_command};
use crate::plugins::manifest::{
    expand_command_args, expand_config_placeholders, extract_safe_theme_css,
    resolve_effective_settings, validate_and_merge_settings, validate_manifest,
    validate_relative_plugin_path, PluginActionContext, PluginCommandSpec, PluginContributes,
    PluginExecResult, PluginFileStat, PluginKind, PluginManifest, PluginReadTextResult,
    PluginRecord, PluginRuntimeStatus, PluginSource, PluginsOverview,
};
use crate::plugins::vfs_rpc::JsonRpcVfsProvider;
use crate::vfs::registry::ProviderRegistry;
use crate::vfs::DirectoryProvider;
use crate::win_util::{filetime_i64_to_unix_ms, is_cloud_placeholder_attrs};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Read;
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::Duration;

pub const SAFE_MODE_ARG: &str = "--safe-mode";
const MAX_PLUGINS_SCANNED: usize = 128;
const MAX_MANIFEST_BYTES: u64 = 128 * 1024;
const MAX_THEME_CSS_BYTES: u64 = 64 * 1024;
const MAX_SETTINGS_BYTES: u64 = 64 * 1024;
const MAX_SCRIPT_BYTES: u64 = 512 * 1024;
const DEFAULT_PLUGIN_READ_BYTES: usize = 128 * 1024;
const MAX_PLUGIN_READ_BYTES: usize = 512 * 1024;
const EXEC_QUEUE_WAIT: Duration = Duration::from_secs(2);
const IO_QUEUE_WAIT: Duration = Duration::from_secs(2);

pub fn has_safe_mode_arg<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .any(|arg| arg.as_ref().trim().eq_ignore_ascii_case(SAFE_MODE_ARG))
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct PersistedPluginState {
    #[serde(default)]
    disabled_ids: Vec<String>,
}

struct LoadedPlugin {
    root: PathBuf,
    manifest: PluginManifest,
    settings: HashMap<String, Value>,
}

struct ManagerState {
    plugins_dir: PathBuf,
    data_dir: PathBuf,
    state_file: PathBuf,
    safe_mode: bool,
    disabled_ids: HashSet<String>,
    records: Vec<PluginRecord>,
    manifests: HashMap<String, LoadedPlugin>,
    registered_vfs_ids: Vec<String>,
}

pub struct PluginManager {
    state: RwLock<ManagerState>,
    bulkhead: PluginBulkhead,
}

impl Drop for PluginManager {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.state.write() {
            let registry = ProviderRegistry::global();
            for id in guard.registered_vfs_ids.drain(..) {
                registry.unregister(&id);
            }
        }
    }
}

fn read_bounded_utf8(path: &Path, max_bytes: u64) -> Result<String, String> {
    let file = File::open(path).map_err(|e| format!("Cannot open '{}': {}", path.display(), e))?;
    let mut buf = Vec::new();
    file.take(max_bytes + 1)
        .read_to_end(&mut buf)
        .map_err(|e| format!("Cannot read '{}': {}", path.display(), e))?;
    if buf.len() as u64 > max_bytes {
        return Err(format!(
            "File '{}' exceeds max allowed size ({} bytes)",
            path.display(),
            max_bytes
        ));
    }
    String::from_utf8(buf).map_err(|_| format!("File '{}' is not valid UTF-8", path.display()))
}

fn load_disabled_ids(state_file: &Path) -> HashSet<String> {
    let Ok(raw) = read_bounded_utf8(state_file, 64 * 1024) else {
        return HashSet::new();
    };
    serde_json::from_str::<PersistedPluginState>(&raw)
        .map(|s| {
            s.disabled_ids
                .into_iter()
                .map(|id| id.trim().to_ascii_lowercase())
                .filter(|id| !id.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

fn save_disabled_ids(state_file: &Path, disabled_ids: &HashSet<String>) -> Result<(), String> {
    if let Some(parent) = state_file.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create state folder: {}", e))?;
    }
    let mut ids: Vec<String> = disabled_ids.iter().cloned().collect();
    ids.sort();
    let json = serde_json::to_string_pretty(&PersistedPluginState { disabled_ids: ids })
        .map_err(|e| format!("Serialize plugin state failed: {}", e))?;
    fs::write(state_file, json).map_err(|e| format!("Save plugin state failed: {}", e))
}

impl PluginManager {
    pub fn from_env(safe_mode: bool) -> Self {
        let base_dir = std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir)
            .join("SwiftPane");
        Self::with_roots(
            base_dir.join("plugins"),
            base_dir.join("plugin-state.json"),
            safe_mode,
        )
    }

    pub fn with_roots(plugins_dir: PathBuf, state_file: PathBuf, safe_mode: bool) -> Self {
        let disabled_ids = load_disabled_ids(&state_file);
        let data_dir = state_file
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| plugins_dir.clone())
            .join("plugin-data");
        let manager = Self {
            state: RwLock::new(ManagerState {
                plugins_dir,
                data_dir,
                state_file,
                safe_mode,
                disabled_ids,
                records: Vec::new(),
                manifests: HashMap::new(),
                registered_vfs_ids: Vec::new(),
            }),
            bulkhead: PluginBulkhead::default(),
        };
        let _ = manager.reload();
        manager
    }

    fn load_plugin_settings_file(data_dir: &Path, id_key: &str) -> HashMap<String, Value> {
        let settings_path = data_dir.join(id_key).join("settings.json");
        let Ok(raw) = read_bounded_utf8(&settings_path, MAX_SETTINGS_BYTES) else {
            return HashMap::new();
        };
        serde_json::from_str::<HashMap<String, Value>>(&raw).unwrap_or_default()
    }

    fn save_plugin_settings_file(
        data_dir: &Path,
        id_key: &str,
        settings: &HashMap<String, Value>,
    ) -> Result<(), String> {
        let plugin_data_dir = data_dir.join(id_key);
        fs::create_dir_all(&plugin_data_dir)
            .map_err(|e| format!("Failed to create plugin data folder: {}", e))?;
        let json = serde_json::to_string_pretty(settings)
            .map_err(|e| format!("Serialize plugin settings failed: {}", e))?;
        if json.len() as u64 > MAX_SETTINGS_BYTES {
            return Err("Plugin settings exceed maximum allowed size".to_string());
        }
        fs::write(plugin_data_dir.join("settings.json"), json)
            .map_err(|e| format!("Save plugin settings failed: {}", e))
    }

    fn scan_locked(guard: &mut ManagerState) {
        guard.records.clear();
        guard.manifests.clear();

        if !guard.plugins_dir.is_dir() {
            return;
        }

        let Ok(entries) = fs::read_dir(&guard.plugins_dir) else {
            return;
        };

        let mut dir_paths: Vec<PathBuf> = entries
            .flatten()
            .filter_map(|entry| {
                let path = entry.path();
                path.is_dir().then_some(path)
            })
            .collect();
        dir_paths.sort();

        let mut seen_ids = HashSet::new();

        for dir in dir_paths.into_iter().take(MAX_PLUGINS_SCANNED) {
            let folder_name = dir
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("unknown")
                .to_string();
            let manifest_path = dir.join("manifest.json");
            if !manifest_path.is_file() {
                continue;
            }

            let raw = match read_bounded_utf8(&manifest_path, MAX_MANIFEST_BYTES) {
                Ok(text) => text,
                Err(err) => {
                    guard.records.push(PluginRecord {
                        id: folder_name.clone(),
                        name: folder_name,
                        version: "-".to_string(),
                        description: String::new(),
                        maintainer: String::new(),
                        kind: PluginKind::Declarative,
                        source: PluginSource::User,
                        status: PluginRuntimeStatus::Error,
                        enabled: false,
                        permissions: Vec::new(),
                        contributes: PluginContributes::default(),
                        settings: HashMap::new(),
                        error: Some(err),
                    });
                    continue;
                }
            };

            let manifest: PluginManifest = match serde_json::from_str(&raw) {
                Ok(parsed) => parsed,
                Err(err) => {
                    guard.records.push(PluginRecord {
                        id: folder_name.clone(),
                        name: folder_name,
                        version: "-".to_string(),
                        description: String::new(),
                        maintainer: String::new(),
                        kind: PluginKind::Declarative,
                        source: PluginSource::User,
                        status: PluginRuntimeStatus::Error,
                        enabled: false,
                        permissions: Vec::new(),
                        contributes: PluginContributes::default(),
                        settings: HashMap::new(),
                        error: Some(format!("Invalid manifest JSON: {}", err)),
                    });
                    continue;
                }
            };

            let id_key = manifest.id.trim().to_ascii_lowercase();
            let maintainer = manifest.maintainer.trim().to_string();
            if let Err(err) = validate_manifest(&manifest) {
                guard.records.push(PluginRecord {
                    id: manifest.id.clone(),
                    name: manifest.name.clone(),
                    version: manifest.version.clone(),
                    description: manifest.description.clone(),
                    maintainer,
                    kind: manifest.kind,
                    source: PluginSource::User,
                    status: PluginRuntimeStatus::Error,
                    enabled: false,
                    permissions: manifest.permissions.clone(),
                    contributes: PluginContributes::default(),
                    settings: HashMap::new(),
                    error: Some(err),
                });
                continue;
            }

            if !seen_ids.insert(id_key.clone()) {
                guard.records.push(PluginRecord {
                    id: manifest.id.clone(),
                    name: manifest.name.clone(),
                    version: manifest.version.clone(),
                    description: manifest.description.clone(),
                    maintainer,
                    kind: manifest.kind,
                    source: PluginSource::User,
                    status: PluginRuntimeStatus::Error,
                    enabled: false,
                    permissions: manifest.permissions.clone(),
                    contributes: PluginContributes::default(),
                    settings: HashMap::new(),
                    error: Some(format!("Duplicate plugin id '{}'", manifest.id)),
                });
                continue;
            }

            let is_disabled = guard.disabled_ids.contains(&id_key);
            let enabled = !is_disabled && !guard.safe_mode;
            let status = if is_disabled || guard.safe_mode {
                PluginRuntimeStatus::Disabled
            } else if manifest.kind == PluginKind::Declarative {
                PluginRuntimeStatus::Active
            } else {
                PluginRuntimeStatus::Idle
            };

            let persisted_settings = Self::load_plugin_settings_file(&guard.data_dir, &id_key);
            let effective_settings =
                resolve_effective_settings(&manifest.contributes.settings, &persisted_settings);

            guard.records.push(PluginRecord {
                id: manifest.id.clone(),
                name: manifest.name.clone(),
                version: manifest.version.clone(),
                description: manifest.description.clone(),
                maintainer,
                kind: manifest.kind,
                source: PluginSource::User,
                status,
                enabled,
                permissions: manifest.permissions.clone(),
                contributes: manifest.contributes.clone(),
                settings: effective_settings.clone(),
                error: None,
            });
            guard.manifests.insert(
                id_key,
                LoadedPlugin {
                    root: dir,
                    manifest,
                    settings: effective_settings,
                },
            );
        }

        Self::sync_vfs_providers_locked(guard);
    }

    fn sync_vfs_providers_locked(guard: &mut ManagerState) {
        let registry = ProviderRegistry::global();
        for old_id in guard.registered_vfs_ids.drain(..) {
            registry.unregister(&old_id);
        }
        if guard.safe_mode {
            return;
        }

        for record in &mut guard.records {
            if !record.enabled
                || record.kind != PluginKind::NativeVfs
                || record.contributes.vfs.is_empty()
            {
                continue;
            }
            let id_key = record.id.trim().to_ascii_lowercase();
            let Some(loaded) = guard.manifests.get(&id_key) else {
                continue;
            };
            let Some(rel_exe) = loaded.manifest.executable.as_deref() else {
                continue;
            };
            let exe_path = loaded.root.join(rel_exe);
            if !exe_path.is_file() {
                record.enabled = false;
                record.status = PluginRuntimeStatus::Error;
                record.error = Some(format!(
                    "VFS executable '{}' not found in plugin folder",
                    rel_exe
                ));
                continue;
            }

            let mut merged_caps = ProviderCapabilities::default();
            let mut schemes = Vec::with_capacity(loaded.manifest.contributes.vfs.len());
            for contrib in &loaded.manifest.contributes.vfs {
                schemes.push(contrib.scheme.trim().to_ascii_lowercase());
                merged_caps.list |= contrib.capabilities.list;
                merged_caps.watch |= contrib.capabilities.watch;
                merged_caps.read_file |= contrib.capabilities.read_file;
                merged_caps.write |= contrib.capabilities.write;
                merged_caps.rename |= contrib.capabilities.rename;
                merged_caps.delete |= contrib.capabilities.delete;
                merged_caps.trash |= contrib.capabilities.trash;
                merged_caps.properties |= contrib.capabilities.properties;
                merged_caps.open_terminal |= contrib.capabilities.open_terminal;
                merged_caps.native_context_menu |= contrib.capabilities.native_context_menu;
                merged_caps.open_external |= contrib.capabilities.open_external;
            }
            let display_name = loaded
                .manifest
                .contributes
                .vfs
                .first()
                .map(|v| v.label.clone())
                .unwrap_or_else(|| loaded.manifest.name.clone());
            let settings_json =
                serde_json::to_string(&loaded.settings).unwrap_or_else(|_| "{}".to_string());

            let provider = Arc::new(JsonRpcVfsProvider::new(
                loaded.manifest.id.clone(),
                schemes,
                display_name,
                merged_caps,
                exe_path,
                loaded.root.clone(),
                settings_json,
            ));
            let provider_id = provider.info().id;

            if let Err(err) = registry.register(provider) {
                record.enabled = false;
                record.status = PluginRuntimeStatus::Error;
                record.error = Some(err);
            } else {
                record.status = PluginRuntimeStatus::Active;
                guard.registered_vfs_ids.push(provider_id);
            }
        }
    }

    fn overview_from_locked(guard: &ManagerState) -> PluginsOverview {
        PluginsOverview {
            safe_mode: guard.safe_mode,
            plugins_dir: normalize_dir_path(&guard.plugins_dir.to_string_lossy()),
            plugins: guard.records.clone(),
        }
    }

    pub fn list_plugins(&self) -> PluginsOverview {
        let Ok(guard) = self.state.read() else {
            return PluginsOverview {
                safe_mode: false,
                plugins_dir: String::new(),
                plugins: Vec::new(),
            };
        };
        Self::overview_from_locked(&guard)
    }

    pub fn reload(&self) -> PluginsOverview {
        let Ok(mut guard) = self.state.write() else {
            return PluginsOverview {
                safe_mode: false,
                plugins_dir: String::new(),
                plugins: Vec::new(),
            };
        };
        Self::scan_locked(&mut guard);
        Self::overview_from_locked(&guard)
    }

    pub fn set_enabled(&self, plugin_id: &str, enabled: bool) -> Result<PluginsOverview, String> {
        let id_key = plugin_id.trim().to_ascii_lowercase();
        if id_key.is_empty() {
            return Err("Plugin id cannot be empty".to_string());
        }
        let mut guard = self
            .state
            .write()
            .map_err(|_| "Plugin manager lock poisoned".to_string())?;

        if enabled {
            guard.disabled_ids.remove(&id_key);
        } else {
            guard.disabled_ids.insert(id_key);
        }
        save_disabled_ids(&guard.state_file, &guard.disabled_ids)?;
        Self::scan_locked(&mut guard);
        Ok(Self::overview_from_locked(&guard))
    }

    pub fn ensure_plugins_dir(&self) -> Result<String, String> {
        let guard = self
            .state
            .read()
            .map_err(|_| "Plugin manager lock poisoned".to_string())?;
        fs::create_dir_all(&guard.plugins_dir)
            .map_err(|e| format!("Failed to create plugins folder: {}", e))?;
        Ok(normalize_dir_path(&guard.plugins_dir.to_string_lossy()))
    }

    pub fn get_theme_css(&self, plugin_id: &str, theme_id: &str) -> Result<String, String> {
        let id_key = plugin_id.trim().to_ascii_lowercase();
        let css_path = {
            let guard = self
                .state
                .read()
                .map_err(|_| "Plugin manager lock poisoned".to_string())?;
            if guard.safe_mode {
                return Err("Plugins are disabled in Safe Mode".to_string());
            }
            if guard.disabled_ids.contains(&id_key) {
                return Err(format!("Plugin '{}' is disabled", plugin_id));
            }
            let loaded = guard
                .manifests
                .get(&id_key)
                .ok_or_else(|| format!("Plugin '{}' not found", plugin_id))?;
            let theme = loaded
                .manifest
                .contributes
                .themes
                .iter()
                .find(|t| t.id == theme_id)
                .ok_or_else(|| {
                    format!("Theme '{}' not found in plugin '{}'", theme_id, plugin_id)
                })?;
            validate_relative_plugin_path(&theme.css_file)?;
            loaded.root.join(&theme.css_file)
        };

        let raw_css = read_bounded_utf8(&css_path, MAX_THEME_CSS_BYTES)?;
        Ok(extract_safe_theme_css(&raw_css))
    }

    pub fn save_settings(
        &self,
        plugin_id: &str,
        incoming: HashMap<String, Value>,
    ) -> Result<PluginsOverview, String> {
        let id_key = plugin_id.trim().to_ascii_lowercase();
        if id_key.is_empty() {
            return Err("Plugin id cannot be empty".to_string());
        }
        let mut guard = self
            .state
            .write()
            .map_err(|_| "Plugin manager lock poisoned".to_string())?;
        let merged = {
            let loaded = guard
                .manifests
                .get(&id_key)
                .ok_or_else(|| format!("Plugin '{}' not found", plugin_id))?;
            validate_and_merge_settings(&loaded.manifest.contributes.settings, &incoming)?
        };
        Self::save_plugin_settings_file(&guard.data_dir, &id_key, &merged)?;
        Self::scan_locked(&mut guard);
        Ok(Self::overview_from_locked(&guard))
    }

    pub fn execute_action(
        &self,
        plugin_id: &str,
        action_id: &str,
        ctx: &PluginActionContext,
    ) -> Result<PluginExecResult, String> {
        let id_key = plugin_id.trim().to_ascii_lowercase();
        let (command_spec, settings): (PluginCommandSpec, HashMap<String, Value>) = {
            let guard = self
                .state
                .read()
                .map_err(|_| "Plugin manager lock poisoned".to_string())?;
            if guard.safe_mode {
                return Err("Plugin actions are disabled in Safe Mode".to_string());
            }
            if guard.disabled_ids.contains(&id_key) {
                return Err(format!("Plugin '{}' is disabled", plugin_id));
            }
            let loaded = guard
                .manifests
                .get(&id_key)
                .ok_or_else(|| format!("Plugin '{}' not found", plugin_id))?;
            if !loaded
                .manifest
                .permissions
                .iter()
                .any(|p| p == "process:exec")
            {
                return Err(format!(
                    "Plugin '{}' lacks 'process:exec' permission",
                    plugin_id
                ));
            }
            let action = loaded
                .manifest
                .contributes
                .actions
                .iter()
                .find(|a| a.id == action_id)
                .ok_or_else(|| {
                    format!("Action '{}' not found in plugin '{}'", action_id, plugin_id)
                })?;
            let spec = action.command.clone().ok_or_else(|| {
                format!(
                    "Action '{}' in plugin '{}' has no command specification",
                    action_id, plugin_id
                )
            })?;
            (spec, loaded.settings.clone())
        };

        let resolved_program = expand_config_placeholders(&command_spec.program, &settings);
        let expanded_args = expand_command_args(&command_spec.args, ctx, &settings);
        let cwd_resolved = command_spec
            .cwd
            .as_deref()
            .map(|c| {
                let with_config = expand_config_placeholders(c, &settings);
                if with_config == "${dir}" {
                    ctx.cwd.clone()
                } else {
                    with_config
                }
            })
            .or_else(|| Some(ctx.cwd.clone()));

        if command_spec.detached {
            return spawn_detached_command(
                &resolved_program,
                &expanded_args,
                cwd_resolved.as_deref(),
            );
        }

        let _permit = self.bulkhead.acquire_exec(EXEC_QUEUE_WAIT)?;
        run_command_in_job(
            &resolved_program,
            &expanded_args,
            cwd_resolved.as_deref(),
            command_spec.timeout_ms,
        )
    }

    pub fn get_script_source(&self, plugin_id: &str) -> Result<String, String> {
        let id_key = plugin_id.trim().to_ascii_lowercase();
        let script_path = {
            let guard = self
                .state
                .read()
                .map_err(|_| "Plugin manager lock poisoned".to_string())?;
            if guard.safe_mode {
                return Err("Plugins are disabled in Safe Mode".to_string());
            }
            if guard.disabled_ids.contains(&id_key) {
                return Err(format!("Plugin '{}' is disabled", plugin_id));
            }
            let loaded = guard
                .manifests
                .get(&id_key)
                .ok_or_else(|| format!("Plugin '{}' not found", plugin_id))?;
            if loaded.manifest.kind != PluginKind::Script {
                return Err(format!("Plugin '{}' is not a script plugin", plugin_id));
            }
            let rel_main = loaded
                .manifest
                .main
                .as_deref()
                .ok_or_else(|| format!("Plugin '{}' has no 'main' script", plugin_id))?;
            validate_relative_plugin_path(rel_main)?;
            loaded.root.join(rel_main)
        };

        read_bounded_utf8(&script_path, MAX_SCRIPT_BYTES)
    }

    fn require_script_permission(
        &self,
        plugin_id: &str,
        permission: &str,
    ) -> Result<HashMap<String, Value>, String> {
        let id_key = plugin_id.trim().to_ascii_lowercase();
        let guard = self
            .state
            .read()
            .map_err(|_| "Plugin manager lock poisoned".to_string())?;
        if guard.safe_mode {
            return Err("Plugins are disabled in Safe Mode".to_string());
        }
        if guard.disabled_ids.contains(&id_key) {
            return Err(format!("Plugin '{}' is disabled", plugin_id));
        }
        let loaded = guard
            .manifests
            .get(&id_key)
            .ok_or_else(|| format!("Plugin '{}' not found", plugin_id))?;
        if loaded.manifest.kind != PluginKind::Script {
            return Err(format!("Plugin '{}' is not a script plugin", plugin_id));
        }
        if !loaded.manifest.permissions.iter().any(|p| p == permission) {
            return Err(format!(
                "Plugin '{}' lacks '{}' permission",
                plugin_id, permission
            ));
        }
        Ok(loaded.settings.clone())
    }

    pub fn fs_stat(&self, plugin_id: &str, raw_path: &str) -> Result<PluginFileStat, String> {
        self.require_script_permission(plugin_id, "fs:read")?;
        let trimmed = raw_path.trim();
        if trimmed.is_empty() {
            return Err("Path cannot be empty".to_string());
        }
        let _permit = self.bulkhead.acquire_io(IO_QUEUE_WAIT)?;
        let path = Path::new(trimmed);
        let meta = fs::metadata(path).map_err(|e| format!("Cannot stat '{}': {}", trimmed, e))?;
        if is_cloud_placeholder_attrs(meta.file_attributes()) {
            return Err("Cloud placeholder files are not hydrated for plugins".to_string());
        }
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(trimmed)
            .to_string();
        Ok(PluginFileStat {
            path: trimmed.to_string(),
            name,
            size: if meta.is_dir() { 0 } else { meta.len() },
            is_dir: meta.is_dir(),
            modified_ms: filetime_i64_to_unix_ms(meta.last_write_time() as i64),
            created_ms: filetime_i64_to_unix_ms(meta.creation_time() as i64),
        })
    }

    pub fn fs_read_text(
        &self,
        plugin_id: &str,
        raw_path: &str,
        max_bytes: Option<usize>,
    ) -> Result<PluginReadTextResult, String> {
        self.require_script_permission(plugin_id, "fs:read")?;
        let trimmed = raw_path.trim();
        if trimmed.is_empty() {
            return Err("Path cannot be empty".to_string());
        }
        let limit = max_bytes
            .unwrap_or(DEFAULT_PLUGIN_READ_BYTES)
            .clamp(1, MAX_PLUGIN_READ_BYTES);
        let _permit = self.bulkhead.acquire_io(IO_QUEUE_WAIT)?;

        let path = Path::new(trimmed);
        let file = File::open(path).map_err(|e| format!("Cannot open '{}': {}", trimmed, e))?;
        let meta = file
            .metadata()
            .map_err(|e| format!("Cannot inspect '{}': {}", trimmed, e))?;
        if meta.is_dir() {
            return Err("Cannot read a directory as text".to_string());
        }
        if is_cloud_placeholder_attrs(meta.file_attributes()) {
            return Err("Cloud placeholder files are not hydrated for plugins".to_string());
        }

        let mut buf = Vec::new();
        file.take((limit + 1) as u64)
            .read_to_end(&mut buf)
            .map_err(|e| format!("Cannot read '{}': {}", trimmed, e))?;
        let truncated = buf.len() > limit;
        if truncated {
            buf.truncate(limit);
        }

        Ok(PluginReadTextResult {
            content: String::from_utf8_lossy(&buf).into_owned(),
            truncated,
            size: meta.len(),
        })
    }

    pub fn exec_script_command(
        &self,
        plugin_id: &str,
        program: &str,
        args: &[String],
        cwd: Option<&str>,
        timeout_ms: Option<u64>,
    ) -> Result<PluginExecResult, String> {
        let settings = self.require_script_permission(plugin_id, "process:exec")?;
        let resolved_program = expand_config_placeholders(program, &settings);
        let resolved_args: Vec<String> = args
            .iter()
            .map(|a| expand_config_placeholders(a, &settings))
            .collect();
        let resolved_cwd = cwd.map(|c| expand_config_placeholders(c, &settings));
        let _permit = self.bulkhead.acquire_exec(EXEC_QUEUE_WAIT)?;
        run_command_in_job(
            &resolved_program,
            &resolved_args,
            resolved_cwd.as_deref(),
            timeout_ms,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::{has_safe_mode_arg, PluginManager};
    use crate::plugins::manifest::{PluginActionContext, PluginRuntimeStatus};
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_roots(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("swiftpane_plugin_test_{}_{}", tag, nanos));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn safe_mode_flag_and_plugin_discovery_lifecycle() {
        assert!(!has_safe_mode_arg(["--autostart-silent"]));
        assert!(has_safe_mode_arg(["--safe-mode"]));
        assert!(has_safe_mode_arg(["--SAFE-MODE"]));

        let root = make_temp_roots("lifecycle");
        let plugins_dir = root.join("plugins");
        let state_file = root.join("plugin-state.json");

        let valid_dir = plugins_dir.join("com.example.echo");
        fs::create_dir_all(&valid_dir).unwrap();
        fs::write(
            valid_dir.join("manifest.json"),
            r#"{
              "id": "com.example.echo",
              "name": "Echo Action",
              "version": "1.0.0",
              "apiVersion": 1,
              "kind": "declarative",
              "permissions": ["ui:action", "process:exec"],
              "contributes": {
                "actions": [{
                  "id": "ping",
                  "title": "Ping",
                  "locations": ["contextMenu"],
                  "command": { "program": "cmd", "args": ["/c", "echo", "${name}"] }
                }],
                "themes": [{
                  "id": "midnight",
                  "label": "Midnight",
                  "base": "dark",
                  "cssFile": "theme.css"
                }]
              }
            }"#,
        )
        .unwrap();
        fs::write(
            valid_dir.join("theme.css"),
            ":root { --bg-app: #111; @import 'x'; }",
        )
        .unwrap();

        let broken_dir = plugins_dir.join("broken.plugin");
        fs::create_dir_all(&broken_dir).unwrap();
        fs::write(broken_dir.join("manifest.json"), "{ not-valid-json").unwrap();

        let manager = PluginManager::with_roots(plugins_dir.clone(), state_file.clone(), false);
        let overview = manager.list_plugins();
        assert!(!overview.safe_mode);
        assert_eq!(overview.plugins.len(), 2);

        let valid = overview
            .plugins
            .iter()
            .find(|p| p.id == "com.example.echo")
            .unwrap();
        assert!(valid.enabled);
        assert_eq!(valid.status, PluginRuntimeStatus::Active);

        let broken = overview
            .plugins
            .iter()
            .find(|p| p.id == "broken.plugin")
            .unwrap();
        assert!(!broken.enabled);
        assert_eq!(broken.status, PluginRuntimeStatus::Error);

        let css = manager
            .get_theme_css("com.example.echo", "midnight")
            .unwrap();
        assert!(css.contains("--bg-app: #111;"));

        let after_disable = manager.set_enabled("com.example.echo", false).unwrap();
        let disabled_rec = after_disable
            .plugins
            .iter()
            .find(|p| p.id == "com.example.echo")
            .unwrap();
        assert!(!disabled_rec.enabled);
        assert_eq!(disabled_rec.status, PluginRuntimeStatus::Disabled);

        let ctx = PluginActionContext {
            cwd: r"D:\Work".to_string(),
            paths: vec![r"D:\Work\demo.txt".to_string()],
            is_blank_area: false,
        };
        assert!(manager
            .execute_action("com.example.echo", "ping", &ctx)
            .is_err());

        // Reload in safe mode blocks actions regardless of persisted enable state
        let safe_manager = PluginManager::with_roots(plugins_dir.clone(), state_file.clone(), true);
        let safe_overview = safe_manager.list_plugins();
        assert!(safe_overview.safe_mode);
        assert!(safe_overview.plugins.iter().all(|p| !p.enabled));
        assert!(safe_manager
            .execute_action("com.example.echo", "ping", &ctx)
            .is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn saves_and_reloads_plugin_settings_with_validation() {
        let root = make_temp_roots("settings");
        let plugins_dir = root.join("plugins");
        let state_file = root.join("plugin-state.json");
        let pdir = plugins_dir.join("com.example.tool");
        fs::create_dir_all(&pdir).unwrap();
        fs::write(
            pdir.join("manifest.json"),
            r#"{
              "id": "com.example.tool",
              "name": "Tool",
              "version": "1.0.0",
              "apiVersion": 1,
              "kind": "declarative",
              "permissions": ["ui:action", "process:exec"],
              "contributes": {
                "settings": [{
                  "key": "installDir",
                  "title": "Install Folder",
                  "type": "path",
                  "default": "D:\\Tools\\App"
                }],
                "actions": [{
                  "id": "run",
                  "title": "Run",
                  "locations": ["contextMenu"],
                  "command": { "program": "${config.installDir}\\app.exe", "args": [] }
                }]
              }
            }"#,
        )
        .unwrap();

        let mgr = PluginManager::with_roots(plugins_dir.clone(), state_file.clone(), false);
        assert_eq!(
            mgr.list_plugins().plugins[0].settings.get("installDir"),
            Some(&serde_json::json!(r"D:\Tools\App"))
        );

        let mut bad = std::collections::HashMap::new();
        bad.insert("installDir".to_string(), serde_json::json!(123));
        assert!(mgr.save_settings("com.example.tool", bad).is_err());

        let mut next = std::collections::HashMap::new();
        next.insert(
            "installDir".to_string(),
            serde_json::json!(r"E:\Custom\App"),
        );
        let updated = mgr.save_settings("com.example.tool", next).unwrap();
        assert_eq!(
            updated.plugins[0].settings.get("installDir"),
            Some(&serde_json::json!(r"E:\Custom\App"))
        );

        // Reload fresh manager from disk verifies persistence
        let mgr2 = PluginManager::with_roots(plugins_dir, state_file, false);
        assert_eq!(
            mgr2.list_plugins().plugins[0].settings.get("installDir"),
            Some(&serde_json::json!(r"E:\Custom\App"))
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn loads_script_plugin_reads_bounded_text_and_registers_native_vfs() {
        let root = make_temp_roots("l1_l2");
        let plugins_dir = root.join("plugins");
        let state_file = root.join("plugin-state.json");

        let script_dir = plugins_dir.join("com.example.script");
        fs::create_dir_all(&script_dir).unwrap();
        fs::write(
            script_dir.join("manifest.json"),
            r#"{
              "id": "com.example.script",
              "name": "Script Preview",
              "version": "1.0.0",
              "apiVersion": 1,
              "kind": "script",
              "main": "index.js",
              "permissions": ["fs:read", "ui:preview"],
              "contributes": {
                "previewers": [{
                  "id": "csv",
                  "title": "CSV",
                  "extensions": ["csv"],
                  "priority": 5
                }]
              }
            }"#,
        )
        .unwrap();
        fs::write(script_dir.join("index.js"), "/* plugin */").unwrap();

        let sample_file = root.join("sample.csv");
        fs::write(&sample_file, "a,b,c\n1,2,3\n").unwrap();

        let vfs_dir = plugins_dir.join("com.example.archvfs");
        fs::create_dir_all(&vfs_dir).unwrap();
        fs::write(
            vfs_dir.join("manifest.json"),
            r#"{
              "id": "com.example.archvfs",
              "name": "Archive VFS",
              "version": "1.0.0",
              "apiVersion": 1,
              "kind": "native-vfs",
              "executable": "bridge.cmd",
              "permissions": ["vfs:provider"],
              "contributes": {
                "vfs": [{
                  "scheme": "archtest",
                  "label": "Archive Test",
                  "capabilities": { "list": true }
                }]
              }
            }"#,
        )
        .unwrap();
        fs::write(vfs_dir.join("bridge.cmd"), "@echo off\r\n").unwrap();

        let mgr = PluginManager::with_roots(plugins_dir.clone(), state_file.clone(), false);
        assert_eq!(
            mgr.get_script_source("com.example.script").unwrap(),
            "/* plugin */"
        );

        let stat = mgr
            .fs_stat("com.example.script", sample_file.to_str().unwrap())
            .unwrap();
        assert_eq!(stat.name, "sample.csv");
        assert!(!stat.is_dir);

        let truncated = mgr
            .fs_read_text("com.example.script", sample_file.to_str().unwrap(), Some(5))
            .unwrap();
        assert_eq!(truncated.content, "a,b,c");
        assert!(truncated.truncated);

        // VFS scheme should be registered in global ProviderRegistry
        let providers = crate::vfs::registry::ProviderRegistry::global().list_providers();
        assert!(providers
            .iter()
            .any(|p| p.schemes.iter().any(|s| s == "archtest")));

        // Disabling unregisters the VFS provider
        mgr.set_enabled("com.example.archvfs", false).unwrap();
        let providers_after = crate::vfs::registry::ProviderRegistry::global().list_providers();
        assert!(!providers_after
            .iter()
            .any(|p| p.schemes.iter().any(|s| s == "archtest")));

        drop(mgr);
        let _ = fs::remove_dir_all(&root);
    }
}
