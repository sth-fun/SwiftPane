use crate::models::{DirectoryListing, FileEntry};
use crate::win_util::{filetime_to_unix_ms, is_cloud_placeholder_attrs, wide_to_string};
use std::ffi::c_void;
use windows::core::PCWSTR;
use windows::Win32::Foundation::HANDLE;
use windows::Win32::Storage::FileSystem::{
    FindClose, FindExInfoBasic, FindExSearchNameMatch, FindFirstFileExW, FindNextFileW,
    FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_SYSTEM,
    FIND_FIRST_EX_LARGE_FETCH, WIN32_FIND_DATAW,
};

pub fn normalize_dir_path(raw: &str) -> String {
    let mut s = raw.trim().replace('/', "\\");
    if s.len() == 2 && s.as_bytes()[0].is_ascii_alphabetic() && s.as_bytes()[1] == b':' {
        s.push('\\');
    }
    // Strip trailing backslashes except for drive root "C:\" or UNC root
    while s.ends_with('\\') && s.len() > 3 && !s.starts_with("\\\\") {
        s.pop();
    }
    if s.starts_with("\\\\") {
        while s.ends_with('\\') {
            s.pop();
        }
    }
    s
}

fn to_search_pattern(dir: &str) -> Vec<u16> {
    let clean = normalize_dir_path(dir);
    let pattern = if clean.starts_with("\\\\?\\") {
        if clean.ends_with('\\') {
            format!("{}*", clean)
        } else {
            format!("{}\\*", clean)
        }
    } else if clean.starts_with("\\\\") {
        // UNC path e.g. \\wsl.localhost\Ubuntu or \\server\share
        if clean.ends_with('\\') {
            format!("{}*", clean)
        } else {
            format!("{}\\*", clean)
        }
    } else if clean.len() >= 2 && clean.as_bytes()[1] == b':' {
        if clean.ends_with('\\') {
            format!("\\\\?\\{}*", clean)
        } else {
            format!("\\\\?\\{}\\*", clean)
        }
    } else if clean.ends_with('\\') {
        format!("{}*", clean)
    } else {
        format!("{}\\*", clean)
    };
    pattern.encode_utf16().chain(std::iter::once(0)).collect()
}

pub fn describe_file_type(ext: &str, is_dir: bool) -> String {
    if is_dir {
        return "Folder".to_string();
    }
    if ext.is_empty() {
        return "File".to_string();
    }
    match ext {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "ico" | "svg" | "avif" | "heic" => {
            format!("{} Image", ext.to_uppercase())
        }
        "mp4" | "mkv" | "avi" | "mov" | "wmv" | "webm" | "flv" => {
            format!("{} Video", ext.to_uppercase())
        }
        "mp3" | "wav" | "flac" | "aac" | "ogg" | "m4a" => {
            format!("{} Audio", ext.to_uppercase())
        }
        "pdf" => "PDF Document".to_string(),
        "doc" | "docx" => "Word Document".to_string(),
        "xls" | "xlsx" | "csv" => "Spreadsheet".to_string(),
        "ppt" | "pptx" => "Presentation".to_string(),
        "txt" | "log" => "Text Document".to_string(),
        "md" | "markdown" => "Markdown Document".to_string(),
        "json" => "JSON File".to_string(),
        "yaml" | "yml" | "toml" | "ini" | "conf" | "cfg" => "Config File".to_string(),
        "xml" | "html" | "htm" => format!("{} File", ext.to_uppercase()),
        "rs" => "Rust Source".to_string(),
        "ts" | "tsx" => "TypeScript".to_string(),
        "js" | "jsx" | "mjs" | "cjs" => "JavaScript".to_string(),
        "py" => "Python Script".to_string(),
        "ps1" | "bat" | "cmd" | "sh" => "Shell Script".to_string(),
        "c" | "cpp" | "cc" | "h" | "hpp" => "C/C++ Source".to_string(),
        "css" | "scss" => "Stylesheet".to_string(),
        "zip" | "7z" | "rar" | "tar" | "gz" | "xz" => "Archive".to_string(),
        "exe" | "msi" => "Application".to_string(),
        "dll" | "sys" => "System Library".to_string(),
        "lnk" => "Shortcut".to_string(),
        _ => format!("{} File", ext.to_uppercase()),
    }
}

const FILE_ATTRIBUTE_PINNED_FLAG: u32 = 0x0008_0000;
const FILE_ATTRIBUTE_UNPINNED_FLAG: u32 = 0x0010_0000;

fn describe_sync_status(attrs: u32) -> String {
    if is_cloud_placeholder_attrs(attrs) {
        "cloud".to_string()
    } else if (attrs & FILE_ATTRIBUTE_PINNED_FLAG) != 0 {
        "pinned".to_string()
    } else if (attrs & FILE_ATTRIBUTE_UNPINNED_FLAG) != 0 {
        "available".to_string()
    } else {
        String::new()
    }
}

fn join_child_path(parent: &str, name: &str) -> String {
    if parent.ends_with('\\') {
        format!("{}{}", parent, name)
    } else {
        format!("{}\\{}", parent, name)
    }
}

pub fn scan_dir_internal(
    path: &str,
    show_hidden: bool,
    dirs_only: bool,
) -> Result<DirectoryListing, String> {
    let clean_path = normalize_dir_path(path);
    let pattern = to_search_pattern(&clean_path);

    let mut find_data = WIN32_FIND_DATAW::default();
    let handle: HANDLE = unsafe {
        FindFirstFileExW(
            PCWSTR(pattern.as_ptr()),
            FindExInfoBasic,
            &mut find_data as *mut WIN32_FIND_DATAW as *mut c_void,
            FindExSearchNameMatch,
            None,
            FIND_FIRST_EX_LARGE_FETCH,
        )
    }
    .map_err(|e| format!("Failed to access '{}': {}", clean_path, e.message()))?;

    struct FindGuard(HANDLE);
    impl Drop for FindGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = FindClose(self.0);
            }
        }
    }
    let _guard = FindGuard(handle);

    let mut entries = Vec::with_capacity(128);
    let mut total_size: u64 = 0;

    loop {
        let name = wide_to_string(&find_data.cFileName);
        if name != "." && name != ".." {
            let attrs = find_data.dwFileAttributes;
            let is_dir = (attrs & FILE_ATTRIBUTE_DIRECTORY.0) != 0;
            let is_hidden = (attrs & FILE_ATTRIBUTE_HIDDEN.0) != 0;
            let is_system = (attrs & FILE_ATTRIBUTE_SYSTEM.0) != 0;

            if (!dirs_only || is_dir) && (show_hidden || (!is_hidden && !is_system)) {
                let size = if is_dir {
                    0
                } else {
                    ((find_data.nFileSizeHigh as u64) << 32) | (find_data.nFileSizeLow as u64)
                };
                total_size = total_size.saturating_add(size);

                let extension = if is_dir {
                    String::new()
                } else {
                    name.rsplit_once('.')
                        .filter(|(stem, ext)| !stem.is_empty() && !ext.is_empty())
                        .map(|(_, ext)| ext.to_ascii_lowercase())
                        .unwrap_or_default()
                };

                let file_type = describe_file_type(&extension, is_dir);
                let sync_status = describe_sync_status(attrs);

                entries.push(FileEntry {
                    path: join_child_path(&clean_path, &name),
                    name,
                    is_dir,
                    is_hidden,
                    is_system,
                    size,
                    created_ms: filetime_to_unix_ms(find_data.ftCreationTime),
                    modified_ms: filetime_to_unix_ms(find_data.ftLastWriteTime),
                    accessed_ms: filetime_to_unix_ms(find_data.ftLastAccessTime),
                    extension,
                    file_type,
                    attributes: attrs,
                    sync_status,
                });
            }
        }

        if unsafe { FindNextFileW(handle, &mut find_data) }.is_err() {
            break;
        }
    }

    let total_count = entries.len();
    Ok(DirectoryListing {
        path: clean_path,
        entries,
        total_count,
        total_size,
    })
}

#[tauri::command]
pub async fn scan_directory(path: String, show_hidden: bool) -> Result<DirectoryListing, String> {
    tokio::task::spawn_blocking(move || scan_dir_internal(&path, show_hidden, false))
        .await
        .map_err(|e| format!("Scan task panicked: {}", e))?
}

#[tauri::command]
pub async fn list_subfolders(path: String, show_hidden: bool) -> Result<Vec<FileEntry>, String> {
    tokio::task::spawn_blocking(move || {
        let mut listing = scan_dir_internal(&path, show_hidden, true)?;
        listing
            .entries
            .sort_by_cached_key(|entry| entry.name.to_lowercase());
        Ok(listing.entries)
    })
    .await
    .map_err(|e| format!("Subfolder task panicked: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::{
        describe_file_type, describe_sync_status, join_child_path, normalize_dir_path,
        to_search_pattern, FILE_ATTRIBUTE_PINNED_FLAG, FILE_ATTRIBUTE_UNPINNED_FLAG,
    };
    use crate::win_util::{wide_to_string, FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS_FLAG};

    #[test]
    fn normalize_dir_path_cases() {
        assert_eq!(normalize_dir_path("C:"), r"C:\");
        assert_eq!(normalize_dir_path(" c:/ "), r"c:\");
        assert_eq!(
            normalize_dir_path(r"D:\Projects\SwiftPane\\"),
            r"D:\Projects\SwiftPane"
        );
        assert_eq!(
            normalize_dir_path(r"\\wsl.localhost\Ubuntu///"),
            r"\\wsl.localhost\Ubuntu"
        );
        // Non-ASCII 2-byte UTF-8 inputs must never be treated as drive letters.
        assert_eq!(normalize_dir_path("ab"), "ab");
        assert_eq!(normalize_dir_path("É"), "É");
    }

    #[test]
    fn to_search_pattern_cases() {
        assert_eq!(wide_to_string(&to_search_pattern("C:")), r"\\?\C:\*");
        assert_eq!(
            wide_to_string(&to_search_pattern(r"D:\Projects\SwiftPane\")),
            r"\\?\D:\Projects\SwiftPane\*"
        );
        assert_eq!(
            wide_to_string(&to_search_pattern(r"\\wsl.localhost\Ubuntu\")),
            r"\\wsl.localhost\Ubuntu\*"
        );
    }

    #[test]
    fn file_type_sync_and_join_helpers() {
        assert_eq!(describe_file_type("txt", true), "Folder");
        assert_eq!(describe_file_type("", false), "File");
        assert_eq!(describe_file_type("png", false), "PNG Image");
        assert_eq!(describe_file_type("rs", false), "Rust Source");
        assert_eq!(describe_file_type("xyz", false), "XYZ File");

        assert_eq!(
            describe_sync_status(FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS_FLAG),
            "cloud"
        );
        assert_eq!(describe_sync_status(FILE_ATTRIBUTE_PINNED_FLAG), "pinned");
        assert_eq!(
            describe_sync_status(FILE_ATTRIBUTE_UNPINNED_FLAG),
            "available"
        );
        assert_eq!(describe_sync_status(0), "");

        assert_eq!(join_child_path(r"C:\", "foo.txt"), r"C:\foo.txt");
        assert_eq!(join_child_path(r"C:\dir", "foo.txt"), r"C:\dir\foo.txt");
    }
}
