use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_hidden: bool,
    pub is_system: bool,
    pub size: u64,
    pub created_ms: i64,
    pub modified_ms: i64,
    pub accessed_ms: i64,
    pub extension: String,
    pub file_type: String,
    pub attributes: u32,
    pub sync_status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryListing {
    pub path: String,
    pub entries: Vec<FileEntry>,
    pub total_count: usize,
    pub total_size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveInfo {
    pub letter: String,
    pub path: String,
    pub label: String,
    pub display_name: String,
    pub is_system: bool,
    pub drive_type: String,
    pub total_bytes: u64,
    pub free_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownFolderInfo {
    pub id: String,
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WslDistro {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkEntry {
    pub name: String,
    pub path: String,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecycleBinEntry {
    pub name: String,
    pub original_path: String,
    pub recycle_path: String,
    pub deleted_ms: i64,
    pub size: u64,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardState {
    pub paths: Vec<String>,
    pub is_cut: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PreviewData {
    #[serde(rename_all = "camelCase")]
    Image {
        url: String,
        size: u64,
        file_type: String,
    },
    #[serde(rename_all = "camelCase")]
    Text {
        content: String,
        encoding: String,
        language: String,
        truncated: bool,
        total_bytes: u64,
        is_markdown: bool,
        is_json: bool,
    },
    #[serde(rename_all = "camelCase")]
    Binary {
        size: u64,
        created_ms: i64,
        modified_ms: i64,
        file_type: String,
        is_cloud_placeholder: bool,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub build_number: String,
    pub tauri_version: String,
    pub arch: String,
    pub os: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub update_available: bool,
    pub current_version: String,
    pub current_build: u64,
    pub latest_version: String,
    pub latest_build: u64,
    pub release_name: String,
    pub published_at: String,
    pub release_url: String,
    pub asset_name: String,
    pub asset_size: u64,
    pub download_url: String,
    pub sha256: String,
    pub can_self_update: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub stage: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AutostartState {
    pub enabled: bool,
    pub start_minimized: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ProviderCapabilities {
    pub list: bool,
    pub watch: bool,
    pub read_file: bool,
    pub write: bool,
    pub rename: bool,
    pub delete: bool,
    pub trash: bool,
    pub properties: bool,
    pub open_terminal: bool,
    pub native_context_menu: bool,
    pub open_external: bool,
}

impl ProviderCapabilities {
    pub const fn local_fs() -> Self {
        Self {
            list: true,
            watch: true,
            read_file: true,
            write: true,
            rename: true,
            delete: true,
            trash: true,
            properties: true,
            open_terminal: true,
            native_context_menu: true,
            open_external: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderInfo {
    pub id: String,
    pub schemes: Vec<String>,
    pub display_name: String,
    pub is_builtin: bool,
    pub capabilities: ProviderCapabilities,
}
