use crate::fs_ops;
use crate::fs_scan;
use crate::models::{DirectoryListing, PreviewData, ProviderCapabilities, ProviderInfo};
use crate::preview;
use crate::vfs::{parse_uri_scheme, DirectoryProvider};
use percent_encoding::percent_decode_str;

pub const LOCAL_PROVIDER_ID: &str = "local";

pub struct LocalFsProvider;

pub fn normalize_local_uri_or_path(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() >= 7 && trimmed[..7].eq_ignore_ascii_case("file://") {
        let rest = &trimmed[7..];
        let decoded = percent_decode_str(rest).decode_utf8_lossy();
        let candidate = if let Some(after_localhost) = decoded
            .strip_prefix("localhost/")
            .or_else(|| decoded.strip_prefix("localhost\\"))
        {
            after_localhost.to_string()
        } else if let Some(stripped) = decoded.strip_prefix('/') {
            let trimmed_leading = stripped.trim_start_matches('/');
            trimmed_leading.to_string()
        } else {
            format!("\\\\{}", decoded.trim_start_matches(['/', '\\']))
        };
        return fs_scan::normalize_dir_path(&candidate);
    }
    fs_scan::normalize_dir_path(trimmed)
}

impl DirectoryProvider for LocalFsProvider {
    fn info(&self) -> ProviderInfo {
        ProviderInfo {
            id: LOCAL_PROVIDER_ID.to_string(),
            schemes: vec!["file".to_string()],
            display_name: "Local Filesystem".to_string(),
            is_builtin: true,
            capabilities: ProviderCapabilities::local_fs(),
        }
    }

    fn handles(&self, path: &str) -> bool {
        let trimmed = path.trim();
        if trimmed.is_empty() {
            return false;
        }
        match parse_uri_scheme(trimmed) {
            None => true,
            Some(scheme) => scheme == "file",
        }
    }

    fn normalize_path(&self, raw: &str) -> String {
        normalize_local_uri_or_path(raw)
    }

    fn list_dir(
        &self,
        path: &str,
        show_hidden: bool,
        dirs_only: bool,
    ) -> Result<DirectoryListing, String> {
        let norm = self.normalize_path(path);
        fs_scan::scan_dir_internal(&norm, show_hidden, dirs_only)
    }

    fn create_folder(&self, parent: &str, name: &str) -> Result<String, String> {
        let norm_parent = self.normalize_path(parent);
        fs_ops::create_folder_sync(&norm_parent, name)
    }

    fn create_file(&self, parent: &str, name: &str) -> Result<String, String> {
        let norm_parent = self.normalize_path(parent);
        fs_ops::create_file_sync(&norm_parent, name)
    }

    fn rename_item(&self, path: &str, new_name: &str) -> Result<(), String> {
        let norm = self.normalize_path(path);
        fs_ops::rename_item_sync(&norm, new_name)
    }

    fn delete_items(&self, paths: &[String], permanent: bool) -> Result<(), String> {
        let norm_paths: Vec<String> = paths.iter().map(|p| self.normalize_path(p)).collect();
        fs_ops::delete_items_sync(&norm_paths, permanent)
    }

    fn copy_items(&self, sources: &[String], dest_dir: &str) -> Result<(), String> {
        let norm_sources: Vec<String> = sources.iter().map(|s| self.normalize_path(s)).collect();
        let norm_dest = self.normalize_path(dest_dir);
        fs_ops::copy_items_sync(&norm_sources, &norm_dest)
    }

    fn move_items(&self, sources: &[String], dest_dir: &str) -> Result<(), String> {
        let norm_sources: Vec<String> = sources.iter().map(|s| self.normalize_path(s)).collect();
        let norm_dest = self.normalize_path(dest_dir);
        fs_ops::move_items_sync(&norm_sources, &norm_dest)
    }

    fn read_preview(&self, path: &str) -> Result<PreviewData, String> {
        let norm = self.normalize_path(path);
        preview::get_file_preview_sync(&norm)
    }
}

#[cfg(test)]
mod tests {
    use super::{normalize_local_uri_or_path, LocalFsProvider};
    use crate::vfs::DirectoryProvider;

    #[test]
    fn local_provider_normalizes_paths_and_file_uris() {
        assert_eq!(normalize_local_uri_or_path(r"D:\Projects\"), r"D:\Projects");
        assert_eq!(
            normalize_local_uri_or_path("C:/Users/Test/"),
            r"C:\Users\Test"
        );
        assert_eq!(normalize_local_uri_or_path("C:"), r"C:\");
        assert_eq!(
            normalize_local_uri_or_path("file:///C:/Users/Test%20Dir/"),
            r"C:\Users\Test Dir"
        );
        assert_eq!(
            normalize_local_uri_or_path("file://localhost/D:/Work/"),
            r"D:\Work"
        );
        assert_eq!(
            normalize_local_uri_or_path("file://nas/media/"),
            r"\\nas\media"
        );

        let local = LocalFsProvider;
        assert!(local.handles(r"C:\"));
        assert!(local.handles(r"\\nas\share"));
        assert!(local.handles("file:///C:/Windows"));
        assert!(!local.handles("swiftpane://home"));
        assert!(!local.handles("sftp://host/var"));
        assert!(!local.handles("   "));
    }
}
