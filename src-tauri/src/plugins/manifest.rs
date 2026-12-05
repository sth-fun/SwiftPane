use serde::{Deserialize, Serialize};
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
pub struct PluginActionContribution {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub locations: Vec<String>,
    #[serde(default)]
    pub group: Option<String>,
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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PluginContributes {
    #[serde(default)]
    pub actions: Vec<PluginActionContribution>,
    #[serde(default)]
    pub themes: Vec<PluginThemeContribution>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginRecord {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub kind: PluginKind,
    pub source: PluginSource,
    pub status: PluginRuntimeStatus,
    pub enabled: bool,
    pub permissions: Vec<String>,
    pub contributes: PluginContributes,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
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
    if let Some(main) = &manifest.main {
        validate_relative_plugin_path(main)?;
    }
    if let Some(exe) = &manifest.executable {
        validate_relative_plugin_path(exe)?;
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
    Ok(())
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

pub fn expand_command_args(template_args: &[String], ctx: &PluginActionContext) -> Vec<String> {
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
        let expanded = arg
            .replace("${path}", primary_path)
            .replace("${dir}", &ctx.cwd)
            .replace("${name}", primary_name)
            .replace("${stem}", primary_stem);
        out.push(expanded);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::{
        expand_command_args, extract_safe_theme_css, validate_manifest, validate_plugin_id,
        validate_relative_plugin_path, PluginActionContext, PluginActionContribution,
        PluginCommandSpec, PluginContributes, PluginKind, PluginManifest, PLUGIN_API_VERSION,
    };

    fn sample_manifest() -> PluginManifest {
        PluginManifest {
            id: "com.example.tools".to_string(),
            name: "Dev Tools".to_string(),
            version: "1.0.0".to_string(),
            api_version: PLUGIN_API_VERSION,
            kind: PluginKind::Declarative,
            description: "Sample L0 actions".to_string(),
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
        assert_eq!(
            expand_command_args(&args, &ctx),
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
            expand_command_args(&[r"${dir}\${stem}.7z".to_string()], &folder_ctx),
            vec![r"D:\Work\MyFolder.7z"]
        );
    }
}
