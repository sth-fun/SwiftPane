use crate::fs_scan::normalize_dir_path;
use crate::models::ProviderCapabilities;
use crate::plugins::bulkhead::PluginBulkhead;
use crate::plugins::job_object::{run_command_in_job, spawn_detached_command};
use crate::plugins::manifest::{
    expand_command_args, expand_config_placeholders, expand_cwd_placeholder,
    extract_safe_theme_css, resolve_effective_settings, sanitize_svg_to_data_url,
    validate_and_merge_settings, validate_locale_code, validate_manifest,
    validate_relative_plugin_path, IconPackMapFile, PluginActionContext, PluginCommandSpec,
    PluginContributes, PluginExecResult, PluginFileStat, PluginKind, PluginManifest,
    PluginReadBytesResult, PluginReadTextResult, PluginRecord, PluginRuntimeStatus, PluginSource,
    PluginsOverview, ResolvedIconPackData,
};
use crate::plugins::vfs_rpc::JsonRpcVfsProvider;
use crate::vfs::registry::ProviderRegistry;
use crate::vfs::DirectoryProvider;
use crate::win_util::{filetime_i64_to_unix_ms, is_cloud_placeholder_attrs};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Cursor, Read, Seek, SeekFrom};
use std::os::windows::fs::MetadataExt;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use zip::ZipArchive;

pub const SAFE_MODE_ARG: &str = "--safe-mode";
const MAX_PLUGINS_SCANNED: usize = 128;
const MAX_MANIFEST_BYTES: u64 = 128 * 1024;
const MAX_THEME_CSS_BYTES: u64 = 64 * 1024;
const MAX_SETTINGS_BYTES: u64 = 64 * 1024;
const MAX_SCRIPT_BYTES: u64 = 512 * 1024;
const MAX_LOCALE_BYTES: u64 = 256 * 1024;
const MAX_PLUGIN_I18N_FILES: usize = 16;
const MAX_PLUGIN_I18N_FILE_BYTES: u64 = 64 * 1024;
const MAX_PLUGIN_I18N_KEYS: usize = 512;
const MAX_SVG_ICON_BYTES: u64 = 32 * 1024;
const MAX_ICON_PACK_FILES: usize = 256;
const MAX_PLUGIN_ZIP_BYTES: usize = 32 * 1024 * 1024;
const MAX_ZIP_ENTRIES: usize = 256;
const MAX_ZIP_UNCOMPRESSED_BYTES: u64 = 50 * 1024 * 1024;
const DEFAULT_PLUGIN_READ_BYTES: usize = 128 * 1024;
const MAX_PLUGIN_READ_BYTES: usize = 512 * 1024;
const DEFAULT_PLUGIN_READ_BYTES_BIN: usize = 64 * 1024;
const MAX_PLUGIN_READ_BYTES_BIN: usize = 1024 * 1024;
const MAX_PLUGIN_STORAGE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_PLUGIN_STORAGE_KEYS: usize = 512;
const EXEC_QUEUE_WAIT: Duration = Duration::from_secs(2);
const IO_QUEUE_WAIT: Duration = Duration::from_secs(2);

struct TempDirGuard {
    path: PathBuf,
    cleanup: bool,
}

impl TempDirGuard {
    fn new(path: PathBuf) -> Self {
        Self {
            path,
            cleanup: true,
        }
    }

    fn defuse(&mut self) {
        self.cleanup = false;
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        if self.cleanup {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}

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
    folder_roots: HashMap<String, PathBuf>,
    registered_vfs_ids: Vec<String>,
}

pub struct PluginManager {
    state: RwLock<ManagerState>,
    storage_lock: Mutex<()>,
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

fn resolve_confined_plugin_path(plugin_root: &Path, rel: &str) -> Result<PathBuf, String> {
    validate_relative_plugin_path(rel)?;
    let canon_root = plugin_root.canonicalize().map_err(|e| {
        format!(
            "Failed resolving plugin root '{}': {}",
            plugin_root.display(),
            e
        )
    })?;
    let joined = plugin_root.join(rel);
    let canon_target = joined
        .canonicalize()
        .map_err(|e| format!("Failed resolving plugin path '{}': {}", rel, e))?;
    if !canon_target.starts_with(&canon_root) {
        return Err(format!(
            "Plugin path '{}' escapes plugin root directory",
            rel
        ));
    }
    Ok(canon_target)
}

fn validate_locale_value(val: &Value, depth: usize, code: &str) -> Result<(), String> {
    if depth > 8 {
        return Err(format!(
            "Locale '{}' JSON exceeds maximum nesting depth",
            code
        ));
    }
    let Some(map) = val.as_object() else {
        return Err(format!("Locale file for '{}' must be a JSON object", code));
    };
    for (k, v) in map {
        let key = k.trim();
        if key.is_empty() || matches!(key, "__proto__" | "constructor" | "prototype") {
            return Err(format!("Locale '{}' contains forbidden key '{}'", code, k));
        }
        match v {
            Value::String(_) => {}
            Value::Object(_) => validate_locale_value(v, depth + 1, code)?,
            _ => {
                return Err(format!(
                    "Locale '{}' key '{}' must map to a string or object",
                    code, k
                ));
            }
        }
    }
    Ok(())
}

fn load_plugin_i18n_files(plugin_root: &Path) -> HashMap<String, HashMap<String, String>> {
    let mut locales = HashMap::new();
    let Ok(i18n_dir) = resolve_confined_plugin_path(plugin_root, "i18n") else {
        return locales;
    };
    if !i18n_dir.is_dir() {
        return locales;
    }
    let Ok(entries) = fs::read_dir(&i18n_dir) else {
        return locales;
    };

    let mut json_paths: Vec<PathBuf> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.extension()
                .and_then(|ext| ext.to_str())
                .map(|ext| ext.eq_ignore_ascii_case("json"))
                == Some(true)
        })
        .collect();
    json_paths.sort();

    for path in json_paths {
        if locales.len() >= MAX_PLUGIN_I18N_FILES {
            break;
        }
        let Some(file_name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let clean_stem = stem.trim();
        if validate_locale_code(clean_stem).is_err() {
            continue;
        }
        let Ok(confined) =
            resolve_confined_plugin_path(plugin_root, &format!("i18n/{}", file_name))
        else {
            continue;
        };
        if !confined.is_file() {
            continue;
        }
        let Ok(raw) = read_bounded_utf8(&confined, MAX_PLUGIN_I18N_FILE_BYTES) else {
            continue;
        };
        let Ok(Value::Object(obj)) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };

        let mut dict = HashMap::new();
        for (raw_key, raw_val) in obj {
            if dict.len() >= MAX_PLUGIN_I18N_KEYS {
                break;
            }
            let key = raw_key.trim();
            if key.is_empty() || matches!(key, "__proto__" | "constructor" | "prototype") {
                continue;
            }
            if let Value::String(text) = raw_val {
                dict.insert(key.to_string(), text);
            }
        }
        locales.insert(clean_stem.to_ascii_lowercase(), dict);
    }

    locales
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

fn atomic_write_bytes(path: &Path, bytes: &[u8]) -> Result<(), String> {
    static WRITE_SEQ: AtomicU64 = AtomicU64::new(1);
    let parent = path
        .parent()
        .ok_or_else(|| format!("Invalid target path '{}'", path.display()))?;
    fs::create_dir_all(parent)
        .map_err(|e| format!("Failed creating folder '{}': {}", parent.display(), e))?;
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("data");
    let seq = WRITE_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = parent.join(format!(".{}.tmp-{}-{}", name, std::process::id(), seq));

    if let Err(err) = fs::write(&tmp, bytes) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Failed writing '{}': {}", path.display(), err));
    }

    if let Err(err) = fs::rename(&tmp, path) {
        if path.exists() {
            let _ = fs::remove_file(path);
            if let Err(retry_err) = fs::rename(&tmp, path) {
                let _ = fs::remove_file(&tmp);
                return Err(format!("Failed saving '{}': {}", path.display(), retry_err));
            }
        } else {
            let _ = fs::remove_file(&tmp);
            return Err(format!("Failed saving '{}': {}", path.display(), err));
        }
    }
    Ok(())
}

fn save_disabled_ids(state_file: &Path, disabled_ids: &HashSet<String>) -> Result<(), String> {
    let mut ids: Vec<String> = disabled_ids.iter().cloned().collect();
    ids.sort();
    let json = serde_json::to_string_pretty(&PersistedPluginState { disabled_ids: ids })
        .map_err(|e| format!("Serialize plugin state failed: {}", e))?;
    atomic_write_bytes(state_file, json.as_bytes())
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
                folder_roots: HashMap::new(),
                registered_vfs_ids: Vec::new(),
            }),
            storage_lock: Mutex::new(()),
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
        let json = serde_json::to_string_pretty(settings)
            .map_err(|e| format!("Serialize plugin settings failed: {}", e))?;
        if json.len() as u64 > MAX_SETTINGS_BYTES {
            return Err("Plugin settings exceed maximum allowed size".to_string());
        }
        atomic_write_bytes(&plugin_data_dir.join("settings.json"), json.as_bytes())
    }

    fn scan_locked(guard: &mut ManagerState) {
        guard.records.clear();
        guard.manifests.clear();
        guard.folder_roots.clear();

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
                let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                if !path.is_dir() || name.starts_with('.') {
                    return None;
                }
                Some(path)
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
                    guard
                        .folder_roots
                        .insert(folder_name.to_ascii_lowercase(), dir);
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
                        i18n: HashMap::new(),
                        error: Some(err),
                    });
                    continue;
                }
            };

            let manifest: PluginManifest = match serde_json::from_str(&raw) {
                Ok(parsed) => parsed,
                Err(err) => {
                    guard
                        .folder_roots
                        .insert(folder_name.to_ascii_lowercase(), dir);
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
                        i18n: HashMap::new(),
                        error: Some(format!("Invalid manifest JSON: {}", err)),
                    });
                    continue;
                }
            };

            let id_key = manifest.id.trim().to_ascii_lowercase();
            let maintainer = manifest.maintainer.trim().to_string();
            if let Err(err) = validate_manifest(&manifest) {
                guard.folder_roots.insert(id_key.clone(), dir);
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
                    i18n: HashMap::new(),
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
                    i18n: HashMap::new(),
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
            let i18n = load_plugin_i18n_files(&dir);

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
                i18n,
                error: None,
            });
            guard.folder_roots.insert(id_key.clone(), dir.clone());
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
            let exe_path = match resolve_confined_plugin_path(&loaded.root, rel_exe) {
                Ok(p) if p.is_file() => p,
                _ => {
                    record.enabled = false;
                    record.status = PluginRuntimeStatus::Error;
                    record.error = Some(format!(
                        "VFS executable '{}' not found in plugin folder",
                        rel_exe
                    ));
                    continue;
                }
            };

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
            resolve_confined_plugin_path(&loaded.root, &theme.css_file)?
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
            .map(|c| expand_cwd_placeholder(c, ctx, &settings))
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
            resolve_confined_plugin_path(&loaded.root, rel_main)?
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
        let pre_meta =
            fs::metadata(path).map_err(|e| format!("Cannot inspect '{}': {}", trimmed, e))?;
        if pre_meta.is_dir() {
            return Err("Cannot read a directory as text".to_string());
        }
        if is_cloud_placeholder_attrs(pre_meta.file_attributes()) {
            return Err("Cloud placeholder files are not hydrated for plugins".to_string());
        }

        let file = File::open(path).map_err(|e| format!("Cannot open '{}': {}", trimmed, e))?;
        let meta = file.metadata().unwrap_or(pre_meta);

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

    pub fn install_zip(&self, zip_bytes: &[u8]) -> Result<PluginsOverview, String> {
        if zip_bytes.is_empty() {
            return Err("ZIP archive is empty".to_string());
        }
        if zip_bytes.len() > MAX_PLUGIN_ZIP_BYTES {
            return Err("ZIP archive exceeds 32 MB limit".to_string());
        }

        let mut archive = ZipArchive::new(Cursor::new(zip_bytes))
            .map_err(|e| format!("Invalid ZIP archive: {}", e))?;
        if archive.is_empty() {
            return Err("ZIP archive contains no entries".to_string());
        }
        if archive.len() > MAX_ZIP_ENTRIES {
            return Err(format!(
                "ZIP archive contains too many entries (max {})",
                MAX_ZIP_ENTRIES
            ));
        }

        let mut has_root_manifest = false;
        let mut root_candidates: HashSet<std::ffi::OsString> = HashSet::new();
        let mut file_paths: Vec<PathBuf> = Vec::new();
        let mut declared_total: u64 = 0;

        for idx in 0..archive.len() {
            let entry = archive
                .by_index(idx)
                .map_err(|e| format!("Cannot inspect ZIP entry: {}", e))?;
            let raw_name = entry.name();
            if raw_name.contains('\0') || raw_name.contains(':') {
                return Err(format!("Unsafe path '{}' in ZIP archive", raw_name));
            }
            let Some(rel_path) = entry.enclosed_name() else {
                return Err(format!(
                    "Unsafe path traversal '{}' in ZIP archive",
                    raw_name
                ));
            };
            if rel_path.as_os_str().is_empty() {
                continue;
            }
            if let Some(Component::Normal(first)) = rel_path.components().next() {
                root_candidates.insert(first.to_os_string());
            } else {
                return Err(format!("Unsupported ZIP path '{}'", raw_name));
            }

            if !entry.is_dir() {
                declared_total = declared_total
                    .checked_add(entry.size())
                    .ok_or_else(|| "ZIP uncompressed size overflow".to_string())?;
                if declared_total > MAX_ZIP_UNCOMPRESSED_BYTES {
                    return Err("ZIP extracted contents exceed 50 MB limit".to_string());
                }
                if rel_path == Path::new("manifest.json") {
                    has_root_manifest = true;
                }
                file_paths.push(rel_path);
            }
        }

        let strip_prefix: Option<PathBuf> = if has_root_manifest {
            None
        } else if root_candidates.len() == 1 {
            let top = root_candidates.into_iter().next().unwrap();
            let top_path = PathBuf::from(&top);
            if file_paths
                .iter()
                .any(|p| p == &top_path.join("manifest.json"))
            {
                Some(top_path)
            } else {
                return Err(
                    "ZIP archive must contain manifest.json at root or inside a single top-level folder"
                        .to_string(),
                );
            }
        } else {
            return Err(
                "ZIP archive must contain manifest.json at root or inside a single top-level folder"
                    .to_string(),
            );
        };

        let plugins_dir = {
            let guard = self
                .state
                .read()
                .map_err(|_| "Plugin manager lock poisoned".to_string())?;
            guard.plugins_dir.clone()
        };
        fs::create_dir_all(&plugins_dir)
            .map_err(|e| format!("Failed to create plugins folder: {}", e))?;

        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let staging_dir = plugins_dir.join(format!(".staging-{}-{}", std::process::id(), nanos));
        fs::create_dir_all(&staging_dir)
            .map_err(|e| format!("Failed to prepare staging directory: {}", e))?;
        let mut staging_guard = TempDirGuard::new(staging_dir.clone());

        let mut extracted_total: u64 = 0;
        for idx in 0..archive.len() {
            let entry = archive
                .by_index(idx)
                .map_err(|e| format!("Cannot read ZIP entry: {}", e))?;
            let Some(rel_path) = entry.enclosed_name() else {
                continue;
            };
            let target_rel = if let Some(prefix) = &strip_prefix {
                match rel_path.strip_prefix(prefix) {
                    Ok(stripped) if !stripped.as_os_str().is_empty() => stripped.to_path_buf(),
                    _ => continue,
                }
            } else {
                rel_path
            };
            if target_rel.as_os_str().is_empty() {
                continue;
            }
            let dest_path = staging_dir.join(&target_rel);
            if entry.is_dir() {
                fs::create_dir_all(&dest_path)
                    .map_err(|e| format!("Failed to create directory: {}", e))?;
                continue;
            }
            if let Some(parent) = dest_path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create parent directory: {}", e))?;
            }
            let remaining = MAX_ZIP_UNCOMPRESSED_BYTES.saturating_sub(extracted_total);
            let mut out_file = File::create(&dest_path)
                .map_err(|e| format!("Failed to extract '{}': {}", target_rel.display(), e))?;
            let mut limited = entry.take(remaining.saturating_add(1));
            let written = io::copy(&mut limited, &mut out_file)
                .map_err(|e| format!("Failed to extract '{}': {}", target_rel.display(), e))?;
            if written > remaining {
                return Err("ZIP extracted contents exceed 50 MB limit".to_string());
            }
            extracted_total += written;
        }

        let manifest_raw =
            read_bounded_utf8(&staging_dir.join("manifest.json"), MAX_MANIFEST_BYTES)?;
        let manifest: PluginManifest = serde_json::from_str(&manifest_raw)
            .map_err(|e| format!("Invalid manifest.json in ZIP: {}", e))?;
        validate_manifest(&manifest)?;

        let mut guard = self
            .state
            .write()
            .map_err(|_| "Plugin manager lock poisoned".to_string())?;
        let id_key = manifest.id.trim().to_ascii_lowercase();
        let target_dir = guard.plugins_dir.join(&id_key);
        let old_root = guard.folder_roots.get(&id_key).cloned();

        // Stop any live VFS subprocess before swapping files on disk (Windows locks open binaries)
        let provider_id = format!("plugin.{}", manifest.id);
        let registry = ProviderRegistry::global();
        registry.unregister(&provider_id);
        guard.registered_vfs_ids.retain(|id| id != &provider_id);

        let backup_dir =
            guard
                .plugins_dir
                .join(format!(".backup-{}-{}", std::process::id(), nanos));
        let mut has_backup = false;
        if target_dir.exists() {
            if let Err(err) = fs::rename(&target_dir, &backup_dir) {
                Self::scan_locked(&mut guard);
                return Err(format!("Failed to replace existing plugin folder: {}", err));
            }
            has_backup = true;
        }

        if let Err(err) = fs::rename(&staging_dir, &target_dir) {
            if has_backup {
                let _ = fs::rename(&backup_dir, &target_dir);
            }
            Self::scan_locked(&mut guard);
            return Err(format!("Failed to install plugin folder: {}", err));
        }

        staging_guard.defuse();
        if has_backup {
            let _ = fs::remove_dir_all(&backup_dir);
        }
        if let Some(prev_root) = old_root {
            if prev_root != target_dir
                && prev_root.parent() == Some(guard.plugins_dir.as_path())
                && prev_root.exists()
            {
                let _ = fs::remove_dir_all(&prev_root);
            }
        }

        Self::scan_locked(&mut guard);
        Ok(Self::overview_from_locked(&guard))
    }

    pub fn uninstall(&self, plugin_id: &str, remove_data: bool) -> Result<PluginsOverview, String> {
        let id_key = plugin_id.trim().to_ascii_lowercase();
        if id_key.is_empty() {
            return Err("Plugin id cannot be empty".to_string());
        }

        let mut guard = self
            .state
            .write()
            .map_err(|_| "Plugin manager lock poisoned".to_string())?;

        if let Some(rec) = guard
            .records
            .iter()
            .find(|r| r.id.trim().to_ascii_lowercase() == id_key)
        {
            if rec.source == PluginSource::Builtin {
                return Err("Built-in plugins cannot be uninstalled".to_string());
            }
        }

        let root = guard
            .folder_roots
            .get(&id_key)
            .cloned()
            .ok_or_else(|| format!("Plugin '{}' not found", plugin_id))?;

        if root.parent() != Some(guard.plugins_dir.as_path()) {
            return Err("Refusing to remove directory outside plugins folder".to_string());
        }

        let vfs_id = format!("plugin.{}", id_key);
        let registry = ProviderRegistry::global();
        let vfs_ids: Vec<String> = guard
            .registered_vfs_ids
            .iter()
            .filter(|id| id.to_ascii_lowercase() == vfs_id)
            .cloned()
            .collect();
        for id in vfs_ids {
            registry.unregister(&id);
        }
        guard
            .registered_vfs_ids
            .retain(|id| id.to_ascii_lowercase() != vfs_id);

        if root.exists() {
            if let Err(err) = fs::remove_dir_all(&root) {
                Self::scan_locked(&mut guard);
                return Err(format!("Failed to delete plugin folder: {}", err));
            }
        }

        if guard.disabled_ids.remove(&id_key) {
            let _ = save_disabled_ids(&guard.state_file, &guard.disabled_ids);
        }

        if remove_data {
            let plugin_data_dir = guard.data_dir.join(&id_key);
            if plugin_data_dir.parent() == Some(guard.data_dir.as_path())
                && plugin_data_dir.exists()
            {
                let _ = fs::remove_dir_all(&plugin_data_dir);
            }
        }

        Self::scan_locked(&mut guard);
        Ok(Self::overview_from_locked(&guard))
    }

    pub fn get_icon_pack(
        &self,
        plugin_id: &str,
        pack_id: &str,
    ) -> Result<ResolvedIconPackData, String> {
        let id_key = plugin_id.trim().to_ascii_lowercase();
        let (plugin_root, label, map_rel) = {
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
            let pack = loaded
                .manifest
                .contributes
                .icon_packs
                .iter()
                .find(|p| p.id.eq_ignore_ascii_case(pack_id.trim()))
                .ok_or_else(|| {
                    format!(
                        "Icon pack '{}' not found in plugin '{}'",
                        pack_id, plugin_id
                    )
                })?;
            validate_relative_plugin_path(&pack.map_file)?;
            (
                loaded.root.clone(),
                pack.label.clone(),
                pack.map_file.clone(),
            )
        };

        let map_path = resolve_confined_plugin_path(&plugin_root, &map_rel)?;
        let canon_root = plugin_root.canonicalize().map_err(|e| {
            format!(
                "Failed resolving plugin root '{}': {}",
                plugin_root.display(),
                e
            )
        })?;
        let map_dir = map_path.parent().unwrap_or(&canon_root);
        let raw_map = read_bounded_utf8(&map_path, MAX_MANIFEST_BYTES)?;
        let map: IconPackMapFile = serde_json::from_str(&raw_map)
            .map_err(|e| format!("Invalid icon pack map '{}': {}", map_rel, e))?;

        let mut svg_cache: HashMap<PathBuf, String> = HashMap::new();
        let mut resolve_svg = |rel: &str| -> Result<String, String> {
            validate_relative_plugin_path(rel)?;
            let full_path = match plugin_root.join(rel).canonicalize() {
                Ok(p) if p.is_file() && p.starts_with(&canon_root) => p,
                _ => {
                    let from_map = map_dir
                        .join(rel)
                        .canonicalize()
                        .map_err(|e| format!("Failed resolving icon path '{}': {}", rel, e))?;
                    if !from_map.starts_with(&canon_root) {
                        return Err(format!("Icon path '{}' escapes plugin root directory", rel));
                    }
                    from_map
                }
            };
            if let Some(cached) = svg_cache.get(&full_path) {
                return Ok(cached.clone());
            }
            if svg_cache.len() >= MAX_ICON_PACK_FILES {
                return Err(format!(
                    "Icon pack '{}' exceeds max {} SVG files",
                    pack_id, MAX_ICON_PACK_FILES
                ));
            }
            let raw_svg = read_bounded_utf8(&full_path, MAX_SVG_ICON_BYTES)?;
            let data_url = sanitize_svg_to_data_url(&raw_svg)?;
            svg_cache.insert(full_path, data_url.clone());
            Ok(data_url)
        };

        let mut extensions = HashMap::with_capacity(map.extensions.len());
        for (raw_ext, rel_svg) in map.extensions {
            let norm_ext = raw_ext.trim().trim_start_matches('.').to_ascii_lowercase();
            if norm_ext.is_empty() {
                continue;
            }
            extensions.insert(norm_ext, resolve_svg(&rel_svg)?);
        }

        let mut folders = HashMap::with_capacity(map.folders.len());
        for (raw_folder, rel_svg) in map.folders {
            let norm_folder = raw_folder.trim().to_ascii_lowercase();
            if norm_folder.is_empty() {
                continue;
            }
            folders.insert(norm_folder, resolve_svg(&rel_svg)?);
        }

        let default_file = map
            .default_file
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(&mut resolve_svg)
            .transpose()?;
        let default_folder = map
            .default_folder
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(&mut resolve_svg)
            .transpose()?;

        Ok(ResolvedIconPackData {
            id: pack_id.trim().to_string(),
            label,
            extensions,
            folders,
            default_file,
            default_folder,
        })
    }

    pub fn get_locale_json(&self, plugin_id: &str, code: &str) -> Result<Value, String> {
        let id_key = plugin_id.trim().to_ascii_lowercase();
        let locale_path = {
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
            let loc = loaded
                .manifest
                .contributes
                .locales
                .iter()
                .find(|l| l.code.eq_ignore_ascii_case(code.trim()))
                .ok_or_else(|| format!("Locale '{}' not found in plugin '{}'", code, plugin_id))?;
            resolve_confined_plugin_path(&loaded.root, &loc.file)?
        };

        let raw = read_bounded_utf8(&locale_path, MAX_LOCALE_BYTES)?;
        let parsed: Value = serde_json::from_str(&raw)
            .map_err(|e| format!("Invalid locale JSON '{}': {}", code, e))?;
        validate_locale_value(&parsed, 0, code)?;
        Ok(parsed)
    }

    pub fn fs_read_bytes(
        &self,
        plugin_id: &str,
        raw_path: &str,
        offset: Option<u64>,
        length: Option<usize>,
    ) -> Result<PluginReadBytesResult, String> {
        self.require_script_permission(plugin_id, "fs:read")?;
        let trimmed = raw_path.trim();
        if trimmed.is_empty() {
            return Err("Path cannot be empty".to_string());
        }
        let limit = length
            .unwrap_or(DEFAULT_PLUGIN_READ_BYTES_BIN)
            .clamp(1, MAX_PLUGIN_READ_BYTES_BIN);
        let start_offset = offset.unwrap_or(0);
        let _permit = self.bulkhead.acquire_io(IO_QUEUE_WAIT)?;

        let path = Path::new(trimmed);
        let pre_meta =
            fs::metadata(path).map_err(|e| format!("Cannot inspect '{}': {}", trimmed, e))?;
        if pre_meta.is_dir() {
            return Err("Cannot read bytes from a directory".to_string());
        }
        if is_cloud_placeholder_attrs(pre_meta.file_attributes()) {
            return Err("Cloud placeholder files are not hydrated for plugins".to_string());
        }

        let mut file = File::open(path).map_err(|e| format!("Cannot open '{}': {}", trimmed, e))?;
        let meta = file.metadata().unwrap_or(pre_meta);

        let size = meta.len();
        if start_offset >= size {
            return Ok(PluginReadBytesResult {
                bytes: Vec::new(),
                size,
                offset: start_offset,
                eof: true,
            });
        }

        file.seek(SeekFrom::Start(start_offset))
            .map_err(|e| format!("Seek failed for '{}': {}", trimmed, e))?;
        let mut buf = Vec::with_capacity(limit.min((size - start_offset) as usize));
        file.take(limit as u64)
            .read_to_end(&mut buf)
            .map_err(|e| format!("Cannot read '{}': {}", trimmed, e))?;
        let eof = start_offset.saturating_add(buf.len() as u64) >= size;

        Ok(PluginReadBytesResult {
            bytes: buf,
            size,
            offset: start_offset,
            eof,
        })
    }

    pub fn fs_copy(
        &self,
        plugin_id: &str,
        sources: &[String],
        dest_dir: &str,
    ) -> Result<(), String> {
        self.require_script_permission(plugin_id, "fs:write")?;
        if sources.is_empty() {
            return Ok(());
        }
        let _permit = self.bulkhead.acquire_io(IO_QUEUE_WAIT)?;
        ProviderRegistry::global().copy_items(sources, dest_dir)
    }

    pub fn fs_move(
        &self,
        plugin_id: &str,
        sources: &[String],
        dest_dir: &str,
    ) -> Result<(), String> {
        self.require_script_permission(plugin_id, "fs:write")?;
        if sources.is_empty() {
            return Ok(());
        }
        let _permit = self.bulkhead.acquire_io(IO_QUEUE_WAIT)?;
        ProviderRegistry::global().move_items(sources, dest_dir)
    }

    pub fn fs_trash(&self, plugin_id: &str, paths: &[String]) -> Result<(), String> {
        self.require_script_permission(plugin_id, "fs:write")?;
        if paths.is_empty() {
            return Ok(());
        }
        let _permit = self.bulkhead.acquire_io(IO_QUEUE_WAIT)?;
        ProviderRegistry::global().delete_items(paths, false)
    }

    fn require_active_script_storage_paths(
        &self,
        plugin_id: &str,
        key: &str,
    ) -> Result<(PathBuf, String), String> {
        let trimmed_key = key.trim();
        if trimmed_key.is_empty() || trimmed_key.len() > 128 {
            return Err("Storage key must be between 1 and 128 characters".to_string());
        }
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
        Ok((guard.data_dir.join(&id_key), trimmed_key.to_string()))
    }

    fn load_kv_storage(storage_file: &Path) -> HashMap<String, Value> {
        let Ok(raw) = read_bounded_utf8(storage_file, MAX_PLUGIN_STORAGE_BYTES) else {
            return HashMap::new();
        };
        serde_json::from_str::<HashMap<String, Value>>(&raw).unwrap_or_default()
    }

    pub fn storage_get(&self, plugin_id: &str, key: &str) -> Result<Option<Value>, String> {
        let (dir, clean_key) = self.require_active_script_storage_paths(plugin_id, key)?;
        let _storage_guard = self
            .storage_lock
            .lock()
            .map_err(|_| "Plugin storage lock poisoned".to_string())?;
        let map = Self::load_kv_storage(&dir.join("storage.json"));
        Ok(map.get(&clean_key).cloned())
    }

    pub fn storage_set(&self, plugin_id: &str, key: &str, value: Value) -> Result<(), String> {
        let (dir, clean_key) = self.require_active_script_storage_paths(plugin_id, key)?;
        let _storage_guard = self
            .storage_lock
            .lock()
            .map_err(|_| "Plugin storage lock poisoned".to_string())?;
        let storage_file = dir.join("storage.json");
        let mut map = Self::load_kv_storage(&storage_file);
        if !map.contains_key(&clean_key) && map.len() >= MAX_PLUGIN_STORAGE_KEYS {
            return Err(format!(
                "Plugin storage exceeds max {} keys limit",
                MAX_PLUGIN_STORAGE_KEYS
            ));
        }
        map.insert(clean_key, value);
        let json = serde_json::to_string(&map)
            .map_err(|e| format!("Serialize plugin storage failed: {}", e))?;
        if json.len() as u64 > MAX_PLUGIN_STORAGE_BYTES {
            return Err("Plugin storage exceeds 2 MB quota".to_string());
        }
        atomic_write_bytes(&storage_file, json.as_bytes())
    }

    pub fn storage_delete(&self, plugin_id: &str, key: &str) -> Result<(), String> {
        let (dir, clean_key) = self.require_active_script_storage_paths(plugin_id, key)?;
        let _storage_guard = self
            .storage_lock
            .lock()
            .map_err(|_| "Plugin storage lock poisoned".to_string())?;
        let storage_file = dir.join("storage.json");
        if !storage_file.is_file() {
            return Ok(());
        }
        let mut map = Self::load_kv_storage(&storage_file);
        if map.remove(&clean_key).is_some() {
            let json = serde_json::to_string(&map)
                .map_err(|e| format!("Serialize plugin storage failed: {}", e))?;
            atomic_write_bytes(&storage_file, json.as_bytes())?;
        }
        Ok(())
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

    fn build_test_zip(entries: &[(&str, &str)]) -> Vec<u8> {
        use std::io::Write;
        let mut cursor = std::io::Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut cursor);
            let options = zip::write::SimpleFileOptions::default();
            for (name, body) in entries {
                writer.start_file(*name, options).unwrap();
                writer.write_all(body.as_bytes()).unwrap();
            }
            writer.finish().unwrap();
        }
        cursor.into_inner()
    }

    #[test]
    fn installs_upgrades_and_uninstalls_plugin_zips_safely() {
        let root = make_temp_roots("zip_install");
        let plugins_dir = root.join("plugins");
        let state_file = root.join("plugin-state.json");

        // Reject Zip-Slip path traversal
        let malicious_zip = build_test_zip(&[("../evil.txt", "pwned")]);
        let mgr = PluginManager::with_roots(plugins_dir.clone(), state_file.clone(), false);
        assert!(mgr.install_zip(&malicious_zip).is_err());

        // Nested folder zip install
        let v1_zip = build_test_zip(&[
            (
                "my-theme/manifest.json",
                r##"{
                  "id": "com.example.zippack",
                  "name": "Zip Pack",
                  "version": "1.0.0",
                  "apiVersion": 1,
                  "kind": "declarative",
                  "contributes": {
                    "settings": [{ "key": "accent", "title": "Accent", "type": "string", "default": "#111" }],
                    "themes": [{ "id": "t1", "label": "T1", "base": "dark", "cssFile": "theme.css" }]
                  }
                }"##,
            ),
            ("my-theme/theme.css", ":root { --accent: #111; }"),
        ]);

        let overview1 = mgr.install_zip(&v1_zip).unwrap();
        assert_eq!(overview1.plugins.len(), 1);
        assert_eq!(overview1.plugins[0].version, "1.0.0");

        // Save user setting override and verify upgrade preserves plugin-data
        let mut custom = std::collections::HashMap::new();
        custom.insert("accent".to_string(), serde_json::json!("#22cc88"));
        mgr.save_settings("com.example.zippack", custom).unwrap();

        // Flat root zip upgrade to v1.1.0
        let v2_zip = build_test_zip(&[(
            "manifest.json",
            r##"{
              "id": "com.example.zippack",
              "name": "Zip Pack",
              "version": "1.1.0",
              "apiVersion": 1,
              "kind": "declarative",
              "contributes": {
                "settings": [{ "key": "accent", "title": "Accent", "type": "string", "default": "#111" }]
              }
            }"##,
        )]);
        let overview2 = mgr.install_zip(&v2_zip).unwrap();
        assert_eq!(overview2.plugins[0].version, "1.1.0");
        assert_eq!(
            overview2.plugins[0].settings.get("accent"),
            Some(&serde_json::json!("#22cc88"))
        );

        // Uninstall keeping data, then reinstall retains settings; uninstall removing data clears it
        let after_uninstall_keep = mgr.uninstall("com.example.zippack", false).unwrap();
        assert!(after_uninstall_keep.plugins.is_empty());
        assert!(root
            .join("plugin-data")
            .join("com.example.zippack")
            .join("settings.json")
            .is_file());

        let overview3 = mgr.install_zip(&v2_zip).unwrap();
        assert_eq!(
            overview3.plugins[0].settings.get("accent"),
            Some(&serde_json::json!("#22cc88"))
        );

        let after_uninstall_purge = mgr.uninstall("com.example.zippack", true).unwrap();
        assert!(after_uninstall_purge.plugins.is_empty());
        assert!(!root
            .join("plugin-data")
            .join("com.example.zippack")
            .exists());

        drop(mgr);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn loads_sanitized_icon_pack_and_community_locale_json() {
        let root = make_temp_roots("l0_assets");
        let plugins_dir = root.join("plugins");
        let state_file = root.join("plugin-state.json");
        let pdir = plugins_dir.join("com.example.assets");
        fs::create_dir_all(pdir.join("icons")).unwrap();
        fs::create_dir_all(pdir.join("locales")).unwrap();

        fs::write(
            pdir.join("manifest.json"),
            r#"{
              "id": "com.example.assets",
              "name": "Asset Pack",
              "version": "1.0.0",
              "apiVersion": 1,
              "kind": "declarative",
              "contributes": {
                "iconPacks": [{ "id": "clean", "label": "Clean Icons", "mapFile": "icons/map.json" }],
                "locales": [{ "code": "ko", "label": "한국어", "file": "locales/ko.json" }]
              }
            }"#,
        )
        .unwrap();
        fs::write(
            pdir.join("icons").join("map.json"),
            r#"{
              "extensions": { ".RS": "icons/rust.svg" },
              "folders": { "src": "icons/folder-src.svg" },
              "defaultFile": "icons/file.svg"
            }"#,
        )
        .unwrap();
        let valid_svg = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16"/></svg>"#;
        fs::write(pdir.join("icons").join("rust.svg"), valid_svg).unwrap();
        fs::write(pdir.join("icons").join("folder-src.svg"), valid_svg).unwrap();
        fs::write(pdir.join("icons").join("file.svg"), valid_svg).unwrap();
        fs::write(
            pdir.join("locales").join("ko.json"),
            r#"{ "toolbar": { "back": "뒤로" } }"#,
        )
        .unwrap();

        let mgr = PluginManager::with_roots(plugins_dir, state_file, false);
        let pack = mgr.get_icon_pack("com.example.assets", "clean").unwrap();
        assert!(pack
            .extensions
            .get("rs")
            .unwrap()
            .starts_with("data:image/svg+xml;charset=utf-8,"));
        assert!(pack.folders.contains_key("src"));
        assert!(pack.default_file.is_some());

        let loc = mgr.get_locale_json("com.example.assets", "ko").unwrap();
        assert_eq!(loc["toolbar"]["back"], "뒤로");

        // Unsafe SVG must be rejected
        fs::write(
            pdir.join("icons").join("rust.svg"),
            r#"<svg onload="alert(1)"></svg>"#,
        )
        .unwrap();
        assert!(mgr.get_icon_pack("com.example.assets", "clean").is_err());

        drop(mgr);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn reads_bounded_bytes_enforces_fs_write_perm_and_persists_plugin_storage() {
        let root = make_temp_roots("l1_storage");
        let plugins_dir = root.join("plugins");
        let state_file = root.join("plugin-state.json");
        let pdir = plugins_dir.join("com.example.adv");
        fs::create_dir_all(&pdir).unwrap();
        fs::write(
            pdir.join("manifest.json"),
            r#"{
              "id": "com.example.adv",
              "name": "Advanced",
              "version": "1.0.0",
              "apiVersion": 1,
              "kind": "script",
              "main": "index.js",
              "permissions": ["fs:read"]
            }"#,
        )
        .unwrap();
        fs::write(pdir.join("index.js"), "// ok").unwrap();

        let bin_path = root.join("sample.bin");
        fs::write(&bin_path, b"0123456789ABCDEF").unwrap();

        let mgr = PluginManager::with_roots(plugins_dir, state_file, false);
        let chunk = mgr
            .fs_read_bytes(
                "com.example.adv",
                bin_path.to_str().unwrap(),
                Some(4),
                Some(6),
            )
            .unwrap();
        assert_eq!(chunk.bytes, b"456789");
        assert_eq!(chunk.size, 16);
        assert_eq!(chunk.offset, 4);
        assert!(!chunk.eof);

        let tail = mgr
            .fs_read_bytes(
                "com.example.adv",
                bin_path.to_str().unwrap(),
                Some(12),
                Some(10),
            )
            .unwrap();
        assert_eq!(tail.bytes, b"CDEF");
        assert!(tail.eof);

        // fs_copy & fs_trash require fs:write permission
        assert!(mgr
            .fs_copy(
                "com.example.adv",
                &[bin_path.to_string_lossy().into_owned()],
                root.to_str().unwrap()
            )
            .is_err());
        assert!(mgr
            .fs_trash(
                "com.example.adv",
                &[bin_path.to_string_lossy().into_owned()]
            )
            .is_err());

        // Plugin KV storage CRUD + quota check
        mgr.storage_set("com.example.adv", "count", serde_json::json!(42))
            .unwrap();
        assert_eq!(
            mgr.storage_get("com.example.adv", "count").unwrap(),
            Some(serde_json::json!(42))
        );
        mgr.storage_delete("com.example.adv", "count").unwrap();
        assert_eq!(mgr.storage_get("com.example.adv", "count").unwrap(), None);

        let huge = serde_json::Value::String("x".repeat(2_200_000));
        assert!(mgr.storage_set("com.example.adv", "huge", huge).is_err());

        drop(mgr);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn resolve_confined_plugin_path_accepts_inside_and_rejects_traversal() {
        let root = make_temp_roots("confinement");
        let sub = root.join("assets");
        fs::create_dir_all(&sub).unwrap();
        let ok_file = sub.join("theme.css");
        fs::write(&ok_file, ":root {}").unwrap();

        let resolved = super::resolve_confined_plugin_path(&root, "assets/theme.css").unwrap();
        assert_eq!(resolved, ok_file.canonicalize().unwrap());
        assert!(super::resolve_confined_plugin_path(&root, "../outside.css").is_err());
        assert!(super::resolve_confined_plugin_path(&root, "assets/missing.css").is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn validate_locale_value_rejects_prototype_keys_and_non_string_leaves() {
        assert!(super::validate_locale_value(
            &serde_json::json!({ "sidebar": { "home": "Home" } }),
            0,
            "ko"
        )
        .is_ok());
        assert!(super::validate_locale_value(
            &serde_json::json!({ "__proto__": { "polluted": "1" } }),
            0,
            "ko"
        )
        .is_err());
        assert!(super::validate_locale_value(
            &serde_json::json!({ "sidebar": { "count": 42 } }),
            0,
            "ko"
        )
        .is_err());
    }

    #[test]
    fn loads_plugin_i18n_files_safely_and_skips_invalid_entries() {
        let root = make_temp_roots("plugin-i18n");
        let plugin_dir = root.join("plugins").join("com.example.i18n");
        let i18n_dir = plugin_dir.join("i18n");
        fs::create_dir_all(&i18n_dir).unwrap();
        fs::write(
            plugin_dir.join("manifest.json"),
            r#"{
              "id": "com.example.i18n",
              "name": "%name%",
              "version": "1.0.0",
              "apiVersion": 1,
              "kind": "declarative",
              "description": "%desc%"
            }"#,
        )
        .unwrap();
        fs::write(
            i18n_dir.join("en.json"),
            r#"{
              "name": "Example Plugin",
              "desc": "English desc",
              "__proto__": "ignored",
              "nested": { "bad": "skip" },
              "count": 123
            }"#,
        )
        .unwrap();
        fs::write(
            i18n_dir.join("zh-CN.json"),
            r#"{ "name": "示例插件", "desc": "中文描述" }"#,
        )
        .unwrap();
        fs::write(i18n_dir.join("bad_locale.json"), r#"{ "name": "skip" }"#).unwrap();
        fs::write(i18n_dir.join("fr.json"), "{ invalid json").unwrap();

        let mgr =
            PluginManager::with_roots(root.join("plugins"), root.join("plugin-state.json"), false);
        let overview = mgr.list_plugins();
        assert_eq!(overview.plugins.len(), 1);
        let record = &overview.plugins[0];
        assert!(record.error.is_none());
        assert_eq!(record.i18n.len(), 2);
        assert_eq!(record.i18n["en"]["name"], "Example Plugin");
        assert!(!record.i18n["en"].contains_key("__proto__"));
        assert!(!record.i18n["en"].contains_key("nested"));
        assert!(!record.i18n["en"].contains_key("count"));
        assert_eq!(record.i18n["zh-cn"]["name"], "示例插件");

        let _ = fs::remove_dir_all(&root);
    }
}
