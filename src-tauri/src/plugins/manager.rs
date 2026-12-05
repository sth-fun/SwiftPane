use crate::fs_scan::normalize_dir_path;
use crate::plugins::bulkhead::PluginBulkhead;
use crate::plugins::job_object::{run_command_in_job, spawn_detached_command};
use crate::plugins::manifest::{
    expand_command_args, extract_safe_theme_css, validate_manifest, validate_relative_plugin_path,
    PluginActionContext, PluginCommandSpec, PluginContributes, PluginExecResult, PluginKind,
    PluginManifest, PluginRecord, PluginRuntimeStatus, PluginSource, PluginsOverview,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::time::Duration;

pub const SAFE_MODE_ARG: &str = "--safe-mode";
const MAX_PLUGINS_SCANNED: usize = 128;
const MAX_MANIFEST_BYTES: u64 = 128 * 1024;
const MAX_THEME_CSS_BYTES: u64 = 64 * 1024;
const EXEC_QUEUE_WAIT: Duration = Duration::from_secs(2);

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

struct ManagerState {
    plugins_dir: PathBuf,
    state_file: PathBuf,
    safe_mode: bool,
    disabled_ids: HashSet<String>,
    records: Vec<PluginRecord>,
    manifests: HashMap<String, (PathBuf, PluginManifest)>,
}

pub struct PluginManager {
    state: RwLock<ManagerState>,
    bulkhead: PluginBulkhead,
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
        let manager = Self {
            state: RwLock::new(ManagerState {
                plugins_dir,
                state_file,
                safe_mode,
                disabled_ids,
                records: Vec::new(),
                manifests: HashMap::new(),
            }),
            bulkhead: PluginBulkhead::default(),
        };
        let _ = manager.reload();
        manager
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
                        kind: PluginKind::Declarative,
                        source: PluginSource::User,
                        status: PluginRuntimeStatus::Error,
                        enabled: false,
                        permissions: Vec::new(),
                        contributes: PluginContributes::default(),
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
                        kind: PluginKind::Declarative,
                        source: PluginSource::User,
                        status: PluginRuntimeStatus::Error,
                        enabled: false,
                        permissions: Vec::new(),
                        contributes: PluginContributes::default(),
                        error: Some(format!("Invalid manifest JSON: {}", err)),
                    });
                    continue;
                }
            };

            let id_key = manifest.id.trim().to_ascii_lowercase();
            if let Err(err) = validate_manifest(&manifest) {
                guard.records.push(PluginRecord {
                    id: manifest.id.clone(),
                    name: manifest.name.clone(),
                    version: manifest.version.clone(),
                    description: manifest.description.clone(),
                    kind: manifest.kind,
                    source: PluginSource::User,
                    status: PluginRuntimeStatus::Error,
                    enabled: false,
                    permissions: manifest.permissions.clone(),
                    contributes: PluginContributes::default(),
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
                    kind: manifest.kind,
                    source: PluginSource::User,
                    status: PluginRuntimeStatus::Error,
                    enabled: false,
                    permissions: manifest.permissions.clone(),
                    contributes: PluginContributes::default(),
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

            guard.records.push(PluginRecord {
                id: manifest.id.clone(),
                name: manifest.name.clone(),
                version: manifest.version.clone(),
                description: manifest.description.clone(),
                kind: manifest.kind,
                source: PluginSource::User,
                status,
                enabled,
                permissions: manifest.permissions.clone(),
                contributes: manifest.contributes.clone(),
                error: None,
            });
            guard.manifests.insert(id_key, (dir, manifest));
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
            let (root, manifest) = guard
                .manifests
                .get(&id_key)
                .ok_or_else(|| format!("Plugin '{}' not found", plugin_id))?;
            let theme = manifest
                .contributes
                .themes
                .iter()
                .find(|t| t.id == theme_id)
                .ok_or_else(|| {
                    format!("Theme '{}' not found in plugin '{}'", theme_id, plugin_id)
                })?;
            validate_relative_plugin_path(&theme.css_file)?;
            root.join(&theme.css_file)
        };

        let raw_css = read_bounded_utf8(&css_path, MAX_THEME_CSS_BYTES)?;
        Ok(extract_safe_theme_css(&raw_css))
    }

    pub fn execute_action(
        &self,
        plugin_id: &str,
        action_id: &str,
        ctx: &PluginActionContext,
    ) -> Result<PluginExecResult, String> {
        let id_key = plugin_id.trim().to_ascii_lowercase();
        let command_spec: PluginCommandSpec = {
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
            let (_root, manifest) = guard
                .manifests
                .get(&id_key)
                .ok_or_else(|| format!("Plugin '{}' not found", plugin_id))?;
            if !manifest.permissions.iter().any(|p| p == "process:exec") {
                return Err(format!(
                    "Plugin '{}' lacks 'process:exec' permission",
                    plugin_id
                ));
            }
            let action = manifest
                .contributes
                .actions
                .iter()
                .find(|a| a.id == action_id)
                .ok_or_else(|| {
                    format!("Action '{}' not found in plugin '{}'", action_id, plugin_id)
                })?;
            action.command.clone().ok_or_else(|| {
                format!(
                    "Action '{}' in plugin '{}' has no command specification",
                    action_id, plugin_id
                )
            })?
        };

        let expanded_args = expand_command_args(&command_spec.args, ctx);
        let cwd_resolved = command_spec
            .cwd
            .as_deref()
            .map(|c| {
                if c == "${dir}" {
                    ctx.cwd.clone()
                } else {
                    c.to_string()
                }
            })
            .or_else(|| Some(ctx.cwd.clone()));

        if command_spec.detached {
            return spawn_detached_command(
                &command_spec.program,
                &expanded_args,
                cwd_resolved.as_deref(),
            );
        }

        let _permit = self.bulkhead.acquire_exec(EXEC_QUEUE_WAIT)?;
        run_command_in_job(
            &command_spec.program,
            &expanded_args,
            cwd_resolved.as_deref(),
            command_spec.timeout_ms,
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
        let safe_manager = PluginManager::with_roots(plugins_dir, state_file, true);
        let safe_overview = safe_manager.list_plugins();
        assert!(safe_overview.safe_mode);
        assert!(safe_overview.plugins.iter().all(|p| !p.enabled));
        assert!(safe_manager
            .execute_action("com.example.echo", "ping", &ctx)
            .is_err());

        let _ = fs::remove_dir_all(&root);
    }
}
