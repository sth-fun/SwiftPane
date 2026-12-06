use crate::models::ProviderCapabilities;
use crate::vfs::{is_reserved_scheme, is_valid_scheme};
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::Path;

pub const PLUGIN_API_VERSION: u32 = 1;
pub const DEFAULT_ACTION_TIMEOUT_MS: u64 = 10_000;
pub const MAX_ACTION_TIMEOUT_MS: u64 = 30_000;
pub const MIN_ACTION_TIMEOUT_MS: u64 = 1_000;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum PluginKind {
    Declarative,
    Script,
    NativeVfs,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PluginSource {
    Builtin,
    User,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PluginRuntimeStatus {
    Disabled,
    Idle,
    Active,
    Tripped,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PluginWhenClause {
    #[serde(default)]
    pub selection: Option<String>,
    #[serde(default)]
    pub extensions: Vec<String>,
    #[serde(default)]
    pub schemes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginCommandSpec {
    pub program: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
    #[serde(default)]
    pub detached: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginActionSubmenuSpec {
    #[serde(default)]
    pub dynamic: bool,
    #[serde(default)]
    pub loading_label: Option<String>,
    #[serde(default)]
    pub timeout_ms: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginActionContribution {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub locations: Vec<String>,
    #[serde(default)]
    pub group: Option<String>,
    #[serde(default)]
    pub submenu: Option<PluginActionSubmenuSpec>,
    #[serde(default)]
    pub when: Option<PluginWhenClause>,
    #[serde(default)]
    pub command: Option<PluginCommandSpec>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginThemeContribution {
    pub id: String,
    pub label: String,
    pub base: String,
    pub css_file: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PluginSettingType {
    String,
    Path,
    Number,
    Boolean,
    Select,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginSettingOption {
    pub value: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PluginSettingField {
    pub key: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(rename = "type")]
    pub field_type: PluginSettingType,
    pub default: Value,
    #[serde(default)]
    pub placeholder: Option<String>,
    #[serde(default)]
    pub min: Option<f64>,
    #[serde(default)]
    pub max: Option<f64>,
    #[serde(default)]
    pub options: Vec<PluginSettingOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginPreviewerContribution {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub extensions: Vec<String>,
    #[serde(default)]
    pub priority: i32,
}

fn default_column_width() -> u32 {
    120
}

fn default_column_align() -> String {
    "left".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginColumnContribution {
    pub id: String,
    pub label: String,
    #[serde(default = "default_column_width")]
    pub default_width: u32,
    #[serde(default = "default_column_align")]
    pub align: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginVfsContribution {
    pub scheme: String,
    pub label: String,
    #[serde(default)]
    pub capabilities: ProviderCapabilities,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginIconPackContribution {
    pub id: String,
    pub label: String,
    pub map_file: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginLocaleContribution {
    pub code: String,
    pub label: String,
    pub file: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct IconPackMapFile {
    #[serde(default)]
    pub extensions: HashMap<String, String>,
    #[serde(default)]
    pub folders: HashMap<String, String>,
    #[serde(default)]
    pub default_file: Option<String>,
    #[serde(default)]
    pub default_folder: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedIconPackData {
    pub id: String,
    pub label: String,
    pub extensions: HashMap<String, String>,
    pub folders: HashMap<String, String>,
    pub default_file: Option<String>,
    pub default_folder: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginSearchProviderContribution {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub placeholder: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PluginContributes {
    #[serde(default)]
    pub actions: Vec<PluginActionContribution>,
    #[serde(default)]
    pub themes: Vec<PluginThemeContribution>,
    #[serde(default)]
    pub settings: Vec<PluginSettingField>,
    #[serde(default)]
    pub previewers: Vec<PluginPreviewerContribution>,
    #[serde(default)]
    pub columns: Vec<PluginColumnContribution>,
    #[serde(default)]
    pub vfs: Vec<PluginVfsContribution>,
    #[serde(default)]
    pub icon_packs: Vec<PluginIconPackContribution>,
    #[serde(default)]
    pub locales: Vec<PluginLocaleContribution>,
    #[serde(default)]
    pub search_providers: Vec<PluginSearchProviderContribution>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub api_version: u32,
    pub kind: PluginKind,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub maintainer: String,
    #[serde(default)]
    pub main: Option<String>,
    #[serde(default)]
    pub executable: Option<String>,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default)]
    pub activation_events: Vec<String>,
    #[serde(default)]
    pub contributes: PluginContributes,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PluginRecord {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    #[serde(default)]
    pub maintainer: String,
    pub kind: PluginKind,
    pub source: PluginSource,
    pub status: PluginRuntimeStatus,
    pub enabled: bool,
    pub permissions: Vec<String>,
    pub contributes: PluginContributes,
    #[serde(default)]
    pub settings: HashMap<String, Value>,
    #[serde(default)]
    pub i18n: HashMap<String, HashMap<String, String>>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PluginsOverview {
    pub safe_mode: bool,
    pub plugins_dir: String,
    pub plugins: Vec<PluginRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginActionContext {
    pub cwd: String,
    #[serde(default)]
    pub paths: Vec<String>,
    #[serde(default)]
    pub is_blank_area: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginExecResult {
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginFileStat {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub is_dir: bool,
    pub modified_ms: i64,
    pub created_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginReadTextResult {
    pub content: String,
    pub truncated: bool,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginReadBytesResult {
    pub bytes: Vec<u8>,
    pub size: u64,
    pub offset: u64,
    pub eof: bool,
}

pub fn validate_plugin_id(id: &str) -> Result<(), String> {
    let trimmed = id.trim();
    if trimmed.is_empty() || trimmed.len() > 80 {
        return Err("Plugin id must be between 1 and 80 characters".to_string());
    }
    let segments: Vec<&str> = trimmed.split('.').collect();
    if !(2..=6).contains(&segments.len()) {
        return Err(format!(
            "Plugin id '{}' must contain 2 to 6 dot-separated segments (e.g. com.example.plugin)",
            trimmed
        ));
    }
    for (idx, seg) in segments.iter().enumerate() {
        if seg.is_empty() {
            return Err(format!("Plugin id '{}' contains empty segment", trimmed));
        }
        let valid_chars = seg
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || (idx > 0 && b == b'-'));
        if !valid_chars {
            return Err(format!(
                "Plugin id '{}' contains invalid characters",
                trimmed
            ));
        }
    }
    Ok(())
}

pub fn validate_relative_plugin_path(rel: &str) -> Result<(), String> {
    let trimmed = rel.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("Relative plugin path cannot be empty".to_string());
    }
    if trimmed.starts_with(['/', '\\']) {
        return Err(format!("Plugin path '{}' must be relative", trimmed));
    }
    let bytes = trimmed.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(format!(
            "Plugin path '{}' cannot specify a drive letter",
            trimmed
        ));
    }
    for part in trimmed.split(['/', '\\']) {
        if part == ".." || part == "." {
            return Err(format!(
                "Plugin path '{}' cannot contain '.' or '..' traversal",
                trimmed
            ));
        }
    }
    Ok(())
}

pub fn validate_manifest(manifest: &PluginManifest) -> Result<(), String> {
    validate_plugin_id(&manifest.id)?;
    if manifest.api_version != PLUGIN_API_VERSION {
        return Err(format!(
            "Unsupported plugin apiVersion {} (expected {})",
            manifest.api_version, PLUGIN_API_VERSION
        ));
    }
    if manifest.name.trim().is_empty() {
        return Err("Plugin name cannot be empty".to_string());
    }
    if manifest.version.trim().is_empty() {
        return Err("Plugin version cannot be empty".to_string());
    }
    if manifest.maintainer.trim().chars().count() > 120 {
        return Err("Plugin maintainer cannot exceed 120 characters".to_string());
    }
    if let Some(main) = &manifest.main {
        validate_relative_plugin_path(main)?;
    }
    if let Some(exe) = &manifest.executable {
        validate_relative_plugin_path(exe)?;
    }
    if manifest.kind == PluginKind::Script
        && manifest.main.as_deref().unwrap_or("").trim().is_empty()
    {
        return Err("Script plugin must declare a relative 'main' entry script path".to_string());
    }
    if manifest.kind == PluginKind::NativeVfs
        && manifest
            .executable
            .as_deref()
            .unwrap_or("")
            .trim()
            .is_empty()
    {
        return Err(
            "Native VFS plugin must declare a relative 'executable' binary path".to_string(),
        );
    }

    for theme in &manifest.contributes.themes {
        if theme.id.trim().is_empty() || theme.label.trim().is_empty() {
            return Err("Theme contribution id and label cannot be empty".to_string());
        }
        if !matches!(theme.base.as_str(), "light" | "dark") {
            return Err(format!(
                "Theme '{}' base must be 'light' or 'dark'",
                theme.id
            ));
        }
        validate_relative_plugin_path(&theme.css_file)?;
    }
    let has_exec_perm = manifest.permissions.iter().any(|p| p == "process:exec");
    for action in &manifest.contributes.actions {
        if action.id.trim().is_empty() || action.title.trim().is_empty() {
            return Err("Action contribution id and title cannot be empty".to_string());
        }
        if let Some(submenu) = &action.submenu {
            if submenu.dynamic {
                if manifest.kind != PluginKind::Script {
                    return Err(format!(
                        "Action '{}' dynamic submenu requires a script plugin",
                        action.id
                    ));
                }
                if action.command.is_some() {
                    return Err(format!(
                        "Action '{}' cannot combine 'command' with a dynamic submenu",
                        action.id
                    ));
                }
                if action
                    .group
                    .as_deref()
                    .is_some_and(|g| !g.trim().is_empty())
                {
                    return Err(format!(
                        "Action '{}' cannot combine 'group' with a dynamic submenu",
                        action.id
                    ));
                }
                if let Some(ms) = submenu.timeout_ms {
                    if !(200..=10_000).contains(&ms) {
                        return Err(format!(
                            "Action '{}' submenu timeoutMs must be between 200 and 10000",
                            action.id
                        ));
                    }
                }
            }
        }
        if let Some(cmd) = &action.command {
            if cmd.program.trim().is_empty() {
                return Err(format!(
                    "Action '{}' command program cannot be empty",
                    action.id
                ));
            }
            if !has_exec_perm {
                return Err(format!(
                    "Action '{}' requires 'process:exec' permission",
                    action.id
                ));
            }
        }
    }

    let has_preview_perm = manifest.permissions.iter().any(|p| p == "ui:preview");
    let mut previewer_ids = HashSet::new();
    for previewer in &manifest.contributes.previewers {
        if manifest.kind != PluginKind::Script {
            return Err(format!(
                "Previewer '{}' requires plugin kind 'script'",
                previewer.id
            ));
        }
        if previewer.id.trim().is_empty() || previewer.title.trim().is_empty() {
            return Err("Previewer contribution id and title cannot be empty".to_string());
        }
        if !previewer_ids.insert(previewer.id.trim()) {
            return Err(format!("Duplicate previewer id '{}'", previewer.id));
        }
        if !has_preview_perm {
            return Err(format!(
                "Previewer '{}' requires 'ui:preview' permission",
                previewer.id
            ));
        }
        if previewer.extensions.is_empty()
            || previewer.extensions.iter().any(|e| e.trim().is_empty())
        {
            return Err(format!(
                "Previewer '{}' must specify at least one valid file extension",
                previewer.id
            ));
        }
    }

    let has_column_perm = manifest.permissions.iter().any(|p| p == "ui:column");
    let mut column_ids = HashSet::new();
    for col in &manifest.contributes.columns {
        if manifest.kind != PluginKind::Script {
            return Err(format!("Column '{}' requires plugin kind 'script'", col.id));
        }
        if col.id.trim().is_empty() || col.label.trim().is_empty() {
            return Err("Column contribution id and label cannot be empty".to_string());
        }
        if !column_ids.insert(col.id.trim()) {
            return Err(format!("Duplicate column id '{}'", col.id));
        }
        if !has_column_perm {
            return Err(format!(
                "Column '{}' requires 'ui:column' permission",
                col.id
            ));
        }
        if !matches!(col.align.as_str(), "left" | "right") {
            return Err(format!(
                "Column '{}' align must be 'left' or 'right'",
                col.id
            ));
        }
        if !(60..=400).contains(&col.default_width) {
            return Err(format!(
                "Column '{}' defaultWidth must be between 60 and 400",
                col.id
            ));
        }
    }

    let has_vfs_perm = manifest.permissions.iter().any(|p| p == "vfs:provider");
    let mut vfs_schemes = HashSet::new();
    for vfs in &manifest.contributes.vfs {
        if manifest.kind != PluginKind::NativeVfs {
            return Err(format!(
                "VFS provider '{}' requires plugin kind 'native-vfs'",
                vfs.scheme
            ));
        }
        let scheme = vfs.scheme.trim().to_ascii_lowercase();
        if !is_valid_scheme(&scheme) {
            return Err(format!("Invalid VFS URI scheme '{}'", vfs.scheme));
        }
        if is_reserved_scheme(&scheme) {
            return Err(format!(
                "VFS URI scheme '{}' is reserved by SwiftPane",
                scheme
            ));
        }
        if vfs.label.trim().is_empty() {
            return Err(format!("VFS provider '{}' label cannot be empty", scheme));
        }
        if !vfs_schemes.insert(scheme.clone()) {
            return Err(format!("Duplicate VFS URI scheme '{}'", scheme));
        }
        if !has_vfs_perm {
            return Err(format!(
                "VFS provider '{}' requires 'vfs:provider' permission",
                scheme
            ));
        }
    }

    let has_search_perm = manifest.permissions.iter().any(|p| p == "ui:search");
    let mut search_ids = HashSet::new();
    for sp in &manifest.contributes.search_providers {
        if manifest.kind != PluginKind::Script {
            return Err(format!(
                "Search provider '{}' requires plugin kind 'script'",
                sp.id
            ));
        }
        if sp.id.trim().is_empty() || sp.label.trim().is_empty() {
            return Err("Search provider id and label cannot be empty".to_string());
        }
        if !search_ids.insert(sp.id.trim()) {
            return Err(format!("Duplicate search provider id '{}'", sp.id));
        }
        if !has_search_perm {
            return Err(format!(
                "Search provider '{}' requires 'ui:search' permission",
                sp.id
            ));
        }
    }

    let mut icon_pack_ids = HashSet::new();
    for pack in &manifest.contributes.icon_packs {
        if pack.id.trim().is_empty() || pack.label.trim().is_empty() {
            return Err("Icon pack contribution id and label cannot be empty".to_string());
        }
        if !icon_pack_ids.insert(pack.id.trim().to_ascii_lowercase()) {
            return Err(format!("Duplicate icon pack id '{}'", pack.id));
        }
        validate_relative_plugin_path(&pack.map_file)?;
    }

    let mut locale_codes = HashSet::new();
    for loc in &manifest.contributes.locales {
        validate_locale_code(&loc.code)?;
        if loc.label.trim().is_empty() {
            return Err(format!("Locale '{}' label cannot be empty", loc.code));
        }
        if !locale_codes.insert(loc.code.trim().to_ascii_lowercase()) {
            return Err(format!("Duplicate locale code '{}'", loc.code));
        }
        validate_relative_plugin_path(&loc.file)?;
    }

    let mut setting_keys = HashSet::new();
    for field in &manifest.contributes.settings {
        validate_setting_field(field)?;
        if !setting_keys.insert(field.key.as_str()) {
            return Err(format!("Duplicate setting key '{}'", field.key));
        }
    }
    Ok(())
}

pub fn validate_locale_code(raw: &str) -> Result<(), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 24 {
        return Err(format!("Invalid locale code '{}'", raw));
    }
    let parts: Vec<&str> = trimmed.split('-').collect();
    if !(1..=3).contains(&parts.len()) {
        return Err(format!("Invalid locale code '{}'", raw));
    }
    let primary = parts[0];
    if !(2..=3).contains(&primary.len()) || !primary.bytes().all(|b| b.is_ascii_alphabetic()) {
        return Err(format!("Invalid locale primary tag in '{}'", raw));
    }
    for sub in &parts[1..] {
        if !(2..=8).contains(&sub.len()) || !sub.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Err(format!("Invalid locale subtag in '{}'", raw));
        }
    }
    Ok(())
}

fn contains_external_svg_ref(bytes: &[u8]) -> bool {
    const ATTRS: &[&[u8]] = &[b"href", b"xlink:href", b"src"];
    let mut i = 0;
    while i < bytes.len() {
        let prev_is_ident = i > 0
            && (bytes[i - 1].is_ascii_alphanumeric()
                || bytes[i - 1] == b'_'
                || bytes[i - 1] == b'-'
                || bytes[i - 1] == b':');
        if prev_is_ident {
            i += 1;
            continue;
        }
        for attr in ATTRS {
            if i + attr.len() <= bytes.len() && &bytes[i..i + attr.len()] == *attr {
                let mut j = i + attr.len();
                while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                    j += 1;
                }
                if j < bytes.len() && bytes[j] == b'=' {
                    j += 1;
                    while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                        j += 1;
                    }
                    if j < bytes.len() && (bytes[j] == b'"' || bytes[j] == b'\'') {
                        j += 1;
                    }
                    while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                        j += 1;
                    }
                    let rest = &bytes[j..];
                    if !rest.starts_with(b"#") {
                        return true;
                    }
                }
            }
        }
        i += 1;
    }
    false
}

fn contains_inline_event_attr(lower_bytes: &[u8]) -> bool {
    let mut i = 0;
    while i + 3 < lower_bytes.len() {
        let boundary_ok = i == 0
            || lower_bytes[i - 1].is_ascii_whitespace()
            || matches!(lower_bytes[i - 1], b'/' | b'"' | b'\'');
        if boundary_ok && lower_bytes[i..].starts_with(b"on") {
            let mut j = i + 2;
            let mut alpha_count = 0;
            while j < lower_bytes.len() && lower_bytes[j].is_ascii_alphabetic() {
                alpha_count += 1;
                j += 1;
            }
            if alpha_count > 0 {
                while j < lower_bytes.len() && lower_bytes[j].is_ascii_whitespace() {
                    j += 1;
                }
                if lower_bytes.get(j) == Some(&b'=') {
                    return true;
                }
            }
        }
        i += 1;
    }
    false
}

pub fn sanitize_svg_to_data_url(raw_svg: &str) -> Result<String, String> {
    let mut trimmed = raw_svg.trim().trim_start_matches('\u{feff}').trim();
    loop {
        if trimmed.starts_with("<?xml") {
            let Some(end) = trimmed.find("?>") else {
                return Err("Malformed XML declaration in SVG icon".to_string());
            };
            trimmed = trimmed[end + 2..].trim();
            continue;
        }
        if trimmed.starts_with("<!--") {
            let Some(end) = trimmed.find("-->") else {
                return Err("Unclosed XML comment in SVG icon".to_string());
            };
            trimmed = trimmed[end + 3..].trim();
            continue;
        }
        break;
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("<svg") || !lower.ends_with("</svg>") {
        return Err("Icon asset is not a valid <svg> document".to_string());
    }
    const FORBIDDEN_PATTERNS: &[&str] = &[
        "<!doctype",
        "<!entity",
        "<script",
        ":script",
        "<foreignobject",
        ":foreignobject",
        "<iframe",
        ":iframe",
        "<object",
        ":object",
        "<embed",
        ":embed",
        "<style",
        ":style",
        "<animate",
        ":animate",
        "<set",
        ":set",
        "javascript:",
        "vbscript:",
        "data:text/html",
        "&#",
    ];
    for pattern in FORBIDDEN_PATTERNS {
        if lower.contains(pattern) {
            return Err(format!(
                "SVG icon contains forbidden construct '{}'",
                pattern
            ));
        }
    }
    if contains_external_svg_ref(lower.as_bytes()) {
        return Err("SVG icon cannot contain external href/src references".to_string());
    }
    if contains_inline_event_attr(lower.as_bytes()) {
        return Err("SVG icon cannot contain inline event handler attributes".to_string());
    }
    Ok(format!(
        "data:image/svg+xml;charset=utf-8,{}",
        utf8_percent_encode(trimmed, NON_ALPHANUMERIC)
    ))
}

fn validate_setting_key(key: &str) -> Result<(), String> {
    let bytes = key.as_bytes();
    if bytes.is_empty() || bytes.len() > 48 {
        return Err("Setting key must be between 1 and 48 characters".to_string());
    }
    if !bytes[0].is_ascii_alphabetic()
        || !bytes[1..]
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'-')
    {
        return Err(format!("Setting key '{}' contains invalid characters", key));
    }
    Ok(())
}

fn validate_setting_value(field: &PluginSettingField, val: &Value) -> Result<(), String> {
    match field.field_type {
        PluginSettingType::String | PluginSettingType::Path => {
            if !val.is_string() {
                return Err(format!("Setting '{}' must be a string", field.key));
            }
        }
        PluginSettingType::Boolean => {
            if !val.is_boolean() {
                return Err(format!("Setting '{}' must be a boolean", field.key));
            }
        }
        PluginSettingType::Number => {
            let num = val
                .as_f64()
                .filter(|n| n.is_finite())
                .ok_or_else(|| format!("Setting '{}' must be a finite number", field.key))?;
            if let Some(min) = field.min {
                if num < min {
                    return Err(format!("Setting '{}' must be >= {}", field.key, min));
                }
            }
            if let Some(max) = field.max {
                if num > max {
                    return Err(format!("Setting '{}' must be <= {}", field.key, max));
                }
            }
        }
        PluginSettingType::Select => {
            let selected = val
                .as_str()
                .ok_or_else(|| format!("Setting '{}' must be a string option", field.key))?;
            if !field.options.iter().any(|opt| opt.value == selected) {
                return Err(format!(
                    "Setting '{}' value '{}' is not one of allowed options",
                    field.key, selected
                ));
            }
        }
    }
    Ok(())
}

fn validate_setting_field(field: &PluginSettingField) -> Result<(), String> {
    validate_setting_key(&field.key)?;
    if field.title.trim().is_empty() {
        return Err(format!("Setting '{}' title cannot be empty", field.key));
    }
    if let (Some(min), Some(max)) = (field.min, field.max) {
        if !min.is_finite() || !max.is_finite() || min > max {
            return Err(format!(
                "Setting '{}' has invalid min/max bounds",
                field.key
            ));
        }
    }
    if field.field_type == PluginSettingType::Select && field.options.is_empty() {
        return Err(format!(
            "Select setting '{}' must declare at least one option",
            field.key
        ));
    }
    validate_setting_value(field, &field.default)
}

pub fn validate_and_merge_settings(
    schema: &[PluginSettingField],
    overrides: &HashMap<String, Value>,
) -> Result<HashMap<String, Value>, String> {
    let mut merged: HashMap<String, Value> = schema
        .iter()
        .map(|f| (f.key.clone(), f.default.clone()))
        .collect();
    for (key, val) in overrides {
        let Some(field) = schema.iter().find(|f| f.key == *key) else {
            return Err(format!("Unknown plugin setting '{}'", key));
        };
        validate_setting_value(field, val)?;
        merged.insert(key.clone(), val.clone());
    }
    Ok(merged)
}

pub fn resolve_effective_settings(
    schema: &[PluginSettingField],
    persisted: &HashMap<String, Value>,
) -> HashMap<String, Value> {
    let mut merged = HashMap::with_capacity(schema.len());
    for field in schema {
        let resolved = persisted
            .get(&field.key)
            .filter(|v| validate_setting_value(field, v).is_ok())
            .cloned()
            .unwrap_or_else(|| field.default.clone());
        merged.insert(field.key.clone(), resolved);
    }
    merged
}

fn is_allowed_theme_var(name: &str) -> bool {
    const PREFIXES: &[&str] = &[
        "--bg-",
        "--text-",
        "--accent",
        "--border-",
        "--shadow-",
        "--danger",
        "--warning",
        "--success",
        "--file-icon-filter",
    ];
    if !name.starts_with("--") || name.len() > 48 {
        return false;
    }
    if !name
        .bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    {
        return false;
    }
    PREFIXES.iter().any(|p| name.starts_with(p))
}

fn is_safe_css_value(val: &str) -> bool {
    if val.is_empty() || val.len() > 160 {
        return false;
    }
    if val.contains(['{', '}', ';', '\0', '<', '>']) {
        return false;
    }
    let lower = val.to_ascii_lowercase();
    !(lower.contains("url(") || lower.contains("@import") || lower.contains("expression("))
}

fn strip_css_comments(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find("/*") {
        out.push_str(&rest[..start]);
        if let Some(end) = rest[start + 2..].find("*/") {
            rest = &rest[start + 2 + end + 2..];
        } else {
            return out;
        }
    }
    out.push_str(rest);
    out
}

pub fn extract_safe_theme_css(raw_css: &str) -> String {
    let stripped = strip_css_comments(raw_css);
    let mut rules = Vec::new();

    for decl in stripped.split([';', '{', '}']) {
        let trimmed = decl.trim();
        let Some((raw_name, raw_val)) = trimmed.split_once(':') else {
            continue;
        };
        let name = raw_name.trim();
        let val = raw_val.trim();
        if is_allowed_theme_var(name) && is_safe_css_value(val) {
            rules.push(format!("  {}: {};", name, val));
        }
    }

    if rules.is_empty() {
        String::new()
    } else {
        format!(":root {{\n{}\n}}\n", rules.join("\n"))
    }
}

fn stringify_setting_value(val: &Value) -> String {
    match val {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

fn expand_single_pass<F>(input: &str, mut resolve_token: F) -> String
where
    F: FnMut(&str) -> Option<String>,
{
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0;

    while let Some(rel_start) = input[cursor..].find("${") {
        let start = cursor + rel_start;
        out.push_str(&input[cursor..start]);

        let token_start = start + 2;
        let Some(rel_end) = input[token_start..].find('}') else {
            out.push_str(&input[start..]);
            return out;
        };
        let end = token_start + rel_end;
        let token = &input[token_start..end];
        let raw_token = &input[start..=end];
        let after = &input[end + 1..];

        if let Some(mut text) = resolve_token(token) {
            if after.starts_with(['\\', '/']) {
                text = text.trim_end_matches(['\\', '/']).to_string();
            }
            out.push_str(&text);
        } else {
            out.push_str(raw_token);
        }
        cursor = end + 1;
    }

    out.push_str(&input[cursor..]);
    out
}

pub fn expand_config_placeholders(input: &str, settings: &HashMap<String, Value>) -> String {
    expand_single_pass(input, |token| {
        let key = token.strip_prefix("config.")?;
        settings.get(key).map(stringify_setting_value)
    })
}

pub fn expand_cwd_placeholder(
    cwd_template: &str,
    ctx: &PluginActionContext,
    settings: &HashMap<String, Value>,
) -> String {
    expand_single_pass(cwd_template, |token| {
        if let Some(key) = token.strip_prefix("config.") {
            return settings.get(key).map(stringify_setting_value);
        }
        if token == "dir" {
            return Some(ctx.cwd.clone());
        }
        None
    })
}

pub fn expand_command_args(
    template_args: &[String],
    ctx: &PluginActionContext,
    settings: &HashMap<String, Value>,
) -> Vec<String> {
    let primary_path = ctx
        .paths
        .first()
        .map(String::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or(ctx.cwd.as_str());
    let primary_name = Path::new(primary_path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(primary_path);
    let primary_stem = Path::new(primary_path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(primary_name);

    let mut out = Vec::with_capacity(template_args.len() + ctx.paths.len());
    for arg in template_args {
        if arg == "${paths}" {
            if ctx.paths.is_empty() {
                out.push(ctx.cwd.clone());
            } else {
                out.extend(ctx.paths.iter().cloned());
            }
            continue;
        }
        let expanded = expand_single_pass(arg, |token| {
            if let Some(key) = token.strip_prefix("config.") {
                return settings.get(key).map(stringify_setting_value);
            }
            match token {
                "path" => Some(primary_path.to_string()),
                "dir" => Some(ctx.cwd.clone()),
                "name" => Some(primary_name.to_string()),
                "stem" => Some(primary_stem.to_string()),
                _ => None,
            }
        });
        out.push(expanded);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::{
        expand_command_args, expand_config_placeholders, extract_safe_theme_css,
        resolve_effective_settings, sanitize_svg_to_data_url, validate_and_merge_settings,
        validate_locale_code, validate_manifest, validate_plugin_id, validate_relative_plugin_path,
        PluginActionContext, PluginActionContribution, PluginActionSubmenuSpec,
        PluginColumnContribution, PluginCommandSpec, PluginContributes, PluginIconPackContribution,
        PluginKind, PluginLocaleContribution, PluginManifest, PluginPreviewerContribution,
        PluginSearchProviderContribution, PluginSettingField, PluginSettingOption,
        PluginSettingType, PluginVfsContribution, PLUGIN_API_VERSION,
    };
    use crate::models::ProviderCapabilities;
    use serde_json::{json, Value};
    use std::collections::HashMap;

    fn sample_manifest() -> PluginManifest {
        PluginManifest {
            id: "com.example.tools".to_string(),
            name: "Dev Tools".to_string(),
            version: "1.0.0".to_string(),
            api_version: PLUGIN_API_VERSION,
            kind: PluginKind::Declarative,
            description: "Sample L0 actions".to_string(),
            maintainer: "SwiftPane Examples".to_string(),
            main: None,
            executable: None,
            permissions: vec!["process:exec".to_string(), "ui:action".to_string()],
            activation_events: Vec::new(),
            contributes: PluginContributes {
                actions: vec![PluginActionContribution {
                    id: "open-code".to_string(),
                    title: "Open in VS Code".to_string(),
                    locations: vec!["contextMenu".to_string()],
                    group: None,
                    submenu: None,
                    when: None,
                    command: Some(PluginCommandSpec {
                        program: "code".to_string(),
                        args: vec!["${path}".to_string()],
                        cwd: None,
                        timeout_ms: Some(5000),
                        detached: false,
                    }),
                }],
                themes: Vec::new(),
                settings: Vec::new(),
                previewers: Vec::new(),
                columns: Vec::new(),
                vfs: Vec::new(),
                icon_packs: Vec::new(),
                locales: Vec::new(),
                search_providers: Vec::new(),
            },
        }
    }

    #[test]
    fn validates_ids_relative_paths_and_manifest_permissions() {
        assert!(validate_plugin_id("com.example.my-plugin").is_ok());
        assert!(validate_plugin_id("builtin.sftp").is_ok());
        assert!(validate_plugin_id("single").is_err());
        assert!(validate_plugin_id("Com.Example.Bad").is_err());
        assert!(validate_plugin_id("com..empty").is_err());

        assert!(validate_relative_plugin_path("themes/nord.css").is_ok());
        assert!(validate_relative_plugin_path("../secret.css").is_err());
        assert!(validate_relative_plugin_path(r"C:\Windows\System32").is_err());
        assert!(validate_relative_plugin_path("/etc/passwd").is_err());

        let m = sample_manifest();
        assert!(validate_manifest(&m).is_ok());

        let mut no_perm = sample_manifest();
        no_perm.permissions = vec!["ui:action".to_string()];
        assert!(validate_manifest(&no_perm).is_err());

        let mut bad_api = sample_manifest();
        bad_api.api_version = 99;
        assert!(validate_manifest(&bad_api).is_err());

        let mut long_maintainer = sample_manifest();
        long_maintainer.maintainer = "a".repeat(121);
        assert!(validate_manifest(&long_maintainer).is_err());
    }

    #[test]
    fn extracts_only_whitelisted_css_variables_and_strips_unsafe_rules() {
        let css = r#"
          @import url("https://evil.example/x.css");
          body { display: none; background: url(javascript:alert(1)); }
          :root {
            --bg-app: #10141d;
            --accent: #3b82f6;
            --bg-evil: url("https://evil.example/bg.png");
            --unknown-var: red;
          }
        "#;
        let sanitized = extract_safe_theme_css(css);
        assert!(sanitized.contains("--bg-app: #10141d;"));
        assert!(sanitized.contains("--accent: #3b82f6;"));
        assert!(!sanitized.contains("@import"));
        assert!(!sanitized.contains("url("));
        assert!(!sanitized.contains("--unknown-var"));
        assert!(!sanitized.contains("display: none"));
    }

    #[test]
    fn expands_command_arguments_without_shell_concatenation() {
        let ctx = PluginActionContext {
            cwd: r"D:\Work".to_string(),
            paths: vec![
                r"D:\Work\my report & notes.txt".to_string(),
                r"D:\Work\second.txt".to_string(),
            ],
            is_blank_area: false,
        };
        let args = vec![
            "--dir=${dir}".to_string(),
            "--file".to_string(),
            "${path}".to_string(),
            "--name".to_string(),
            "${name}".to_string(),
            "${dir}\\${stem}.zip".to_string(),
            "${paths}".to_string(),
        ];
        let empty_cfg: HashMap<String, Value> = HashMap::new();
        assert_eq!(
            expand_command_args(&args, &ctx, &empty_cfg),
            vec![
                r"--dir=D:\Work",
                "--file",
                r"D:\Work\my report & notes.txt",
                "--name",
                "my report & notes.txt",
                r"D:\Work\my report & notes.zip",
                r"D:\Work\my report & notes.txt",
                r"D:\Work\second.txt",
            ]
        );

        let folder_ctx = PluginActionContext {
            cwd: r"D:\Work".to_string(),
            paths: vec![r"D:\Work\MyFolder".to_string()],
            is_blank_area: false,
        };
        assert_eq!(
            expand_command_args(&[r"${dir}\${stem}.7z".to_string()], &folder_ctx, &empty_cfg),
            vec![r"D:\Work\MyFolder.7z"]
        );
    }

    #[test]
    fn validates_settings_schema_merges_overrides_and_expands_config_placeholders() {
        let schema = vec![
            PluginSettingField {
                key: "installDir".to_string(),
                title: "Install Folder".to_string(),
                description: String::new(),
                field_type: PluginSettingType::Path,
                default: json!(r"D:\Tools\Archiver"),
                placeholder: None,
                min: None,
                max: None,
                options: Vec::new(),
            },
            PluginSettingField {
                key: "threads".to_string(),
                title: "Threads".to_string(),
                description: String::new(),
                field_type: PluginSettingType::Number,
                default: json!(4),
                placeholder: None,
                min: Some(1.0),
                max: Some(16.0),
                options: Vec::new(),
            },
            PluginSettingField {
                key: "format".to_string(),
                title: "Format".to_string(),
                description: String::new(),
                field_type: PluginSettingType::Select,
                default: json!("zip"),
                placeholder: None,
                min: None,
                max: None,
                options: vec![
                    PluginSettingOption {
                        value: "zip".to_string(),
                        label: "ZIP".to_string(),
                    },
                    PluginSettingOption {
                        value: "7z".to_string(),
                        label: "7Z".to_string(),
                    },
                ],
            },
        ];

        let mut manifest = sample_manifest();
        manifest.contributes.settings = schema.clone();
        assert!(validate_manifest(&manifest).is_ok());

        let mut bad_overrides = HashMap::new();
        bad_overrides.insert("threads".to_string(), json!(64));
        assert!(validate_and_merge_settings(&schema, &bad_overrides).is_err());

        let mut ok_overrides = HashMap::new();
        ok_overrides.insert("installDir".to_string(), json!(r"E:\Apps\Archiver\"));
        ok_overrides.insert("format".to_string(), json!("7z"));
        let merged = validate_and_merge_settings(&schema, &ok_overrides).unwrap();
        assert_eq!(merged.get("threads"), Some(&json!(4)));

        // Resolve tolerantly discards invalid persisted values and keeps defaults
        let fallback = resolve_effective_settings(&schema, &bad_overrides);
        assert_eq!(fallback.get("threads"), Some(&json!(4)));

        assert_eq!(
            expand_config_placeholders(r"${config.installDir}\archiver.exe", &merged),
            r"E:\Apps\Archiver\archiver.exe"
        );
        assert_eq!(
            expand_config_placeholders("--fmt=${config.format}", &merged),
            "--fmt=7z"
        );
    }

    #[test]
    fn validates_l1_script_and_l2_vfs_contributions_and_permissions() {
        let mut script_manifest = sample_manifest();
        script_manifest.kind = PluginKind::Script;
        script_manifest.main = None;
        script_manifest.contributes.actions.clear();
        assert!(validate_manifest(&script_manifest).is_err());

        script_manifest.main = Some("index.js".to_string());
        script_manifest.permissions = vec!["ui:preview".to_string()];
        script_manifest.contributes.previewers = vec![PluginPreviewerContribution {
            id: "csv-table".to_string(),
            title: "CSV Table".to_string(),
            extensions: vec!["csv".to_string()],
            priority: 10,
        }];
        assert!(validate_manifest(&script_manifest).is_ok());

        // Column without ui:column permission is rejected
        script_manifest.contributes.columns = vec![PluginColumnContribution {
            id: "words".to_string(),
            label: "Words".to_string(),
            default_width: 100,
            align: "right".to_string(),
        }];
        assert!(validate_manifest(&script_manifest).is_err());

        script_manifest.permissions.push("ui:column".to_string());
        assert!(validate_manifest(&script_manifest).is_ok());

        // Native VFS validation
        let mut vfs_manifest = sample_manifest();
        vfs_manifest.kind = PluginKind::NativeVfs;
        vfs_manifest.executable = Some("bin/vfs-bridge.exe".to_string());
        vfs_manifest.contributes.actions.clear();
        vfs_manifest.permissions = vec!["vfs:provider".to_string()];
        vfs_manifest.contributes.vfs = vec![PluginVfsContribution {
            scheme: "sftp".to_string(),
            label: "SFTP".to_string(),
            capabilities: ProviderCapabilities {
                list: true,
                read_file: true,
                ..Default::default()
            },
        }];
        assert!(validate_manifest(&vfs_manifest).is_ok());

        // Reserved scheme must fail
        vfs_manifest.contributes.vfs[0].scheme = "file".to_string();
        assert!(validate_manifest(&vfs_manifest).is_err());
    }

    #[test]
    fn validates_icon_packs_locales_and_sanitizes_svgs() {
        assert!(validate_locale_code("ko").is_ok());
        assert!(validate_locale_code("de-DE").is_ok());
        assert!(validate_locale_code("zh-Hans-SG").is_ok());
        assert!(validate_locale_code("bad_locale").is_err());
        assert!(validate_locale_code("12").is_err());

        let clean_svg = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><polygon points="0,0 16,8 0,16"/></svg>"#;
        let data_url = sanitize_svg_to_data_url(clean_svg).unwrap();
        assert!(data_url.starts_with("data:image/svg+xml;charset=utf-8,"));

        assert!(sanitize_svg_to_data_url(r#"<svg><script>alert(1)</script></svg>"#).is_err());
        assert!(sanitize_svg_to_data_url(
            r#"<svg><use href="https://evil.example/x.svg#a"/></svg>"#
        )
        .is_err());
        assert!(sanitize_svg_to_data_url(r##"<svg><use href="#local-shape"/></svg>"##).is_ok());
        assert!(
            sanitize_svg_to_data_url(r#"<svg><svg:script>alert(1)</svg:script></svg>"#).is_err()
        );
        assert!(sanitize_svg_to_data_url(r#"<svg><animate attributeName="href"/></svg>"#).is_err());
        assert!(sanitize_svg_to_data_url(r#"<svg onload="alert(1)"></svg>"#).is_err());
        assert!(sanitize_svg_to_data_url(r#"<svg><foreignObject/></svg>"#).is_err());
        assert!(sanitize_svg_to_data_url(r#"<!DOCTYPE svg><svg></svg>"#).is_err());
        assert!(sanitize_svg_to_data_url(r#"<svg></svg><script>alert(1)</script>"#).is_err());
        assert!(sanitize_svg_to_data_url(
            r#"<?xml version="1.0"?><!-- comment --><svg viewBox="0 0 16 16"></svg>"#
        )
        .is_ok());

        // Single-pass placeholder expansion must not re-expand literal tokens inside filenames or settings
        let mut settings = HashMap::new();
        settings.insert("outDir".to_string(), json!("${dir}\\injected"));
        let ctx = PluginActionContext {
            cwd: r"D:\Work".to_string(),
            paths: vec![r"D:\Work\file-${name}.txt".to_string()],
            is_blank_area: false,
        };
        let args = expand_command_args(
            &["${config.outDir}\\item".to_string(), "${path}".to_string()],
            &ctx,
            &settings,
        );
        assert_eq!(args[0], "${dir}\\injected\\item");
        assert_eq!(args[1], r"D:\Work\file-${name}.txt");
        assert_eq!(
            super::expand_cwd_placeholder("${dir}\\sub", &ctx, &settings),
            r"D:\Work\sub"
        );

        let mut l0_assets = sample_manifest();
        l0_assets.contributes.actions.clear();
        l0_assets.permissions.clear();
        l0_assets.contributes.icon_packs = vec![PluginIconPackContribution {
            id: "vivid".to_string(),
            label: "Vivid Icons".to_string(),
            map_file: "icons/map.json".to_string(),
        }];
        l0_assets.contributes.locales = vec![PluginLocaleContribution {
            code: "ko-KR".to_string(),
            label: "한국어".to_string(),
            file: "locales/ko-KR.json".to_string(),
        }];
        assert!(validate_manifest(&l0_assets).is_ok());

        l0_assets.contributes.locales[0].code = "invalid/code".to_string();
        assert!(validate_manifest(&l0_assets).is_err());

        // Search provider validation requires script kind and ui:search
        let mut search_manifest = sample_manifest();
        search_manifest.kind = PluginKind::Script;
        search_manifest.main = Some("index.js".to_string());
        search_manifest.contributes.actions.clear();
        search_manifest.permissions = vec![];
        search_manifest.contributes.search_providers = vec![PluginSearchProviderContribution {
            id: "ext-search".to_string(),
            label: "Content Search".to_string(),
            placeholder: Some("Search...".to_string()),
        }];
        assert!(validate_manifest(&search_manifest).is_err());

        search_manifest.permissions = vec!["ui:search".to_string()];
        assert!(validate_manifest(&search_manifest).is_ok());
    }

    #[test]
    fn validates_dynamic_submenu_manifest_rules() {
        let mut script_manifest = sample_manifest();
        script_manifest.kind = PluginKind::Script;
        script_manifest.main = Some("index.js".to_string());
        script_manifest.permissions = vec!["ui:action".to_string()];
        script_manifest.contributes.actions = vec![PluginActionContribution {
            id: "dyn-menu".to_string(),
            title: "Workspaces".to_string(),
            locations: vec!["contextMenu".to_string()],
            group: None,
            submenu: Some(PluginActionSubmenuSpec {
                dynamic: true,
                loading_label: Some("%menu.loading%".to_string()),
                timeout_ms: Some(1500),
            }),
            when: None,
            command: None,
        }];
        assert!(validate_manifest(&script_manifest).is_ok());

        // Optional loadingLabel and timeoutMs can both be omitted
        let mut no_loading = script_manifest.clone();
        no_loading.contributes.actions[0].submenu = Some(PluginActionSubmenuSpec {
            dynamic: true,
            loading_label: None,
            timeout_ms: None,
        });
        assert!(validate_manifest(&no_loading).is_ok());

        // Declarative plugins cannot use dynamic submenus
        let mut decl = script_manifest.clone();
        decl.kind = PluginKind::Declarative;
        decl.main = None;
        assert!(validate_manifest(&decl).is_err());

        // Cannot combine dynamic submenu with command
        let mut with_cmd = script_manifest.clone();
        with_cmd.permissions.push("process:exec".to_string());
        with_cmd.contributes.actions[0].command = Some(PluginCommandSpec {
            program: "cmd".to_string(),
            args: Vec::new(),
            cwd: None,
            timeout_ms: None,
            detached: false,
        });
        assert!(validate_manifest(&with_cmd).is_err());

        // Cannot combine dynamic submenu with static group
        let mut with_group = script_manifest.clone();
        with_group.contributes.actions[0].group = Some("Tools".to_string());
        assert!(validate_manifest(&with_group).is_err());

        // timeoutMs must stay within 200..=10000
        let mut too_low = script_manifest.clone();
        too_low.contributes.actions[0]
            .submenu
            .as_mut()
            .unwrap()
            .timeout_ms = Some(199);
        assert!(validate_manifest(&too_low).is_err());

        let mut too_high = script_manifest;
        too_high.contributes.actions[0]
            .submenu
            .as_mut()
            .unwrap()
            .timeout_ms = Some(10_001);
        assert!(validate_manifest(&too_high).is_err());
    }
}
