pub mod archive;
pub mod local;
pub mod registry;

use crate::models::{DirectoryListing, PreviewData, ProviderInfo};
use std::path::{Path, PathBuf};

pub const RESERVED_SCHEMES: &[&str] = &[
    "swiftpane",
    "file",
    "archive",
    "swifticon",
    "swiftthumb",
    "swiftfile",
    "http",
    "https",
];

pub fn parse_uri_scheme(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.starts_with("\\\\") {
        return None;
    }
    let bytes = trimmed.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return None;
    }
    let pos = trimmed.find("://")?;
    if pos == 0 {
        return None;
    }
    let candidate = &trimmed[..pos];
    if is_valid_scheme(candidate) {
        Some(candidate.to_ascii_lowercase())
    } else {
        None
    }
}

pub fn is_valid_scheme(scheme: &str) -> bool {
    let mut chars = scheme.bytes();
    let Some(first) = chars.next() else {
        return false;
    };
    if !first.is_ascii_alphabetic() {
        return false;
    }
    chars.all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'.' | b'-'))
}

pub fn is_reserved_scheme(scheme: &str) -> bool {
    let lower = scheme.trim().to_ascii_lowercase();
    RESERVED_SCHEMES.contains(&lower.as_str())
}

pub trait DirectoryProvider: Send + Sync {
    fn info(&self) -> ProviderInfo;
    fn handles(&self, path: &str) -> bool;
    fn normalize_path(&self, raw: &str) -> String;
    fn list_dir(
        &self,
        path: &str,
        show_hidden: bool,
        dirs_only: bool,
    ) -> Result<DirectoryListing, String>;

    fn create_folder(&self, _parent: &str, _name: &str) -> Result<String, String> {
        Err(unsupported_op(self, "create_folder"))
    }

    fn create_file(&self, _parent: &str, _name: &str) -> Result<String, String> {
        Err(unsupported_op(self, "create_file"))
    }

    fn rename_item(&self, _path: &str, _new_name: &str) -> Result<(), String> {
        Err(unsupported_op(self, "rename_item"))
    }

    fn delete_items(&self, _paths: &[String], _permanent: bool) -> Result<(), String> {
        Err(unsupported_op(self, "delete_items"))
    }

    fn copy_items(&self, _sources: &[String], _dest_dir: &str) -> Result<(), String> {
        Err(unsupported_op(self, "copy_items"))
    }

    fn move_items(&self, _sources: &[String], _dest_dir: &str) -> Result<(), String> {
        Err(unsupported_op(self, "move_items"))
    }

    fn copy_out(&self, _source: &str, _local_dest_dir: &Path) -> Result<PathBuf, String> {
        Err(unsupported_op(self, "copy_out"))
    }

    fn copy_in(&self, _local_source: &Path, _dest_dir: &str) -> Result<(), String> {
        Err(unsupported_op(self, "copy_in"))
    }

    fn read_preview(&self, _path: &str) -> Result<PreviewData, String> {
        Err(unsupported_op(self, "read_preview"))
    }
}

fn unsupported_op<P: DirectoryProvider + ?Sized>(provider: &P, op: &str) -> String {
    format!(
        "Operation '{}' is not supported by provider '{}'",
        op,
        provider.info().id
    )
}
