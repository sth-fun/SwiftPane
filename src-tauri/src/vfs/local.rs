use crate::fs_ops;
use crate::fs_scan;
use crate::models::{DirectoryListing, PreviewData, ProviderCapabilities, ProviderInfo};
use crate::preview;
use crate::vfs::{parse_uri_scheme, DirectoryProvider};
use percent_encoding::percent_decode_str;
use std::path::{Path, PathBuf};

pub const LOCAL_PROVIDER_ID: &str = "local";
const MAX_LOCAL_COPY_DEPTH: usize = 64;

pub struct LocalFsProvider;

pub fn normalize_local_uri_or_path(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() >= 7 && trimmed[..7].eq_ignore_ascii_case("file://") {
        let rest = &trimmed[7..];
        let decoded = percent_decode_str(rest).decode_utf8_lossy();
        let candidate = if decoded.len() >= 10
            && decoded.as_bytes()[..9].eq_ignore_ascii_case(b"localhost")
            && matches!(decoded.as_bytes()[9], b'/' | b'\\')
        {
            decoded[10..].to_string()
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

    fn copy_out(&self, source: &str, local_dest_dir: &Path) -> Result<PathBuf, String> {
        let norm = self.normalize_path(source);
        copy_local_path_into_dir(Path::new(&norm), local_dest_dir)
    }

    fn copy_in(&self, local_source: &Path, dest_dir: &str) -> Result<(), String> {
        let norm_dest = self.normalize_path(dest_dir);
        copy_local_path_into_dir(local_source, Path::new(&norm_dest))?;
        Ok(())
    }

    fn read_preview(&self, path: &str) -> Result<PreviewData, String> {
        let norm = self.normalize_path(path);
        preview::get_file_preview_sync(&norm)
    }
}

fn copy_local_recursive(src: &Path, dest: &Path, depth: usize) -> Result<(), String> {
    if depth > MAX_LOCAL_COPY_DEPTH {
        return Err("Directory nesting exceeds maximum copy depth".to_string());
    }
    let meta = std::fs::symlink_metadata(src)
        .map_err(|e| format!("Failed inspecting '{}': {}", src.display(), e))?;
    if meta.file_type().is_symlink() {
        return Ok(());
    }
    if meta.is_dir() {
        std::fs::create_dir_all(dest)
            .map_err(|e| format!("Failed creating '{}': {}", dest.display(), e))?;
        let entries = std::fs::read_dir(src)
            .map_err(|e| format!("Failed reading '{}': {}", src.display(), e))?;
        for entry in entries {
            let entry = entry.map_err(|e| format!("Failed reading directory entry: {}", e))?;
            copy_local_recursive(&entry.path(), &dest.join(entry.file_name()), depth + 1)?;
        }
        Ok(())
    } else {
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed creating '{}': {}", parent.display(), e))?;
        }
        std::fs::copy(src, dest).map_err(|e| {
            format!(
                "Failed copying '{}' to '{}': {}",
                src.display(),
                dest.display(),
                e
            )
        })?;
        Ok(())
    }
}

pub(crate) fn copy_local_path_into_dir(src: &Path, dest_dir: &Path) -> Result<PathBuf, String> {
    let src_meta = std::fs::symlink_metadata(src)
        .map_err(|e| format!("Source path '{}' cannot be accessed: {}", src.display(), e))?;
    if src_meta.file_type().is_symlink() {
        return Err(format!(
            "Cannot copy symlink source '{}' directly",
            src.display()
        ));
    }
    std::fs::create_dir_all(dest_dir).map_err(|e| {
        format!(
            "Failed creating destination '{}': {}",
            dest_dir.display(),
            e
        )
    })?;
    let name = src
        .file_name()
        .ok_or_else(|| format!("Invalid source filename '{}'", src.display()))?;
    let target = dest_dir.join(name);

    if let (Ok(canon_src), Ok(canon_dest)) = (src.canonicalize(), dest_dir.canonicalize()) {
        if canon_src == canon_dest || canon_dest.starts_with(&canon_src) {
            return Err("Cannot copy a directory into itself".to_string());
        }
    }

    copy_local_recursive(src, &target, 0)?;
    Ok(target)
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
