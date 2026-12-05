use crate::fs_scan::describe_file_type;
use crate::models::{DirectoryListing, FileEntry, PreviewData, ProviderCapabilities, ProviderInfo};
use crate::preview::{decode_text_bytes, effective_ext, is_known_text_ext, language_for_ext};
use crate::vfs::local::normalize_local_uri_or_path;
use crate::vfs::{parse_uri_scheme, DirectoryProvider};
use percent_encoding::percent_decode_str;
use std::collections::BTreeMap;
use std::fs::File;
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use zip::ZipArchive;

pub const ARCHIVE_PROVIDER_ID: &str = "builtin.archive";

const MAX_ARCHIVE_PREVIEW_BYTES: usize = 512 * 1024;
const MAX_ARCHIVE_COPY_FILES: usize = 10_000;
const MAX_ARCHIVE_COPY_BYTES: u64 = 512 * 1024 * 1024;

pub struct BuiltinArchiveProvider;

fn normalize_inner_path(raw: &str) -> Result<String, String> {
    let replaced = raw.trim().replace('\\', "/");
    let mut parts: Vec<&str> = Vec::new();
    for seg in replaced.split('/') {
        let s = seg.trim();
        if s.is_empty() || s == "." {
            continue;
        }
        if s == ".." || s.contains('\0') {
            return Err("Archive inner path cannot contain '..' or NUL bytes".to_string());
        }
        parts.push(s);
    }
    Ok(parts.join("/"))
}

fn resolve_local_candidate_path(raw_archive: &str) -> Option<PathBuf> {
    let decoded_archive = percent_decode_str(raw_archive.trim())
        .decode_utf8_lossy()
        .to_string();
    let trimmed_archive = decoded_archive.trim();
    if trimmed_archive.is_empty() {
        return None;
    }

    let local_candidate = if trimmed_archive.starts_with("//") {
        trimmed_archive.to_string()
    } else if trimmed_archive.starts_with('/') {
        let rest_after_slash = &trimmed_archive[1..];
        let b = rest_after_slash.as_bytes();
        if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' {
            rest_after_slash.to_string()
        } else {
            trimmed_archive.trim_start_matches('/').to_string()
        }
    } else {
        trimmed_archive.to_string()
    };
    let normalized_local = normalize_local_uri_or_path(&local_candidate);
    if normalized_local.is_empty() {
        None
    } else {
        Some(PathBuf::from(normalized_local))
    }
}

fn split_archive_boundary(rest: &str) -> (&str, &str) {
    for (idx, _) in rest.rmatch_indices("!/") {
        let left = rest[..idx].trim_end();
        let decoded_left = percent_decode_str(left).decode_utf8_lossy();
        if decoded_left.to_ascii_lowercase().ends_with(".zip") {
            return (&rest[..idx], &rest[idx + 2..]);
        }
    }
    for (idx, _) in rest.rmatch_indices("!/") {
        let left = &rest[..idx];
        if let Some(candidate) = resolve_local_candidate_path(left) {
            if candidate.is_file() {
                return (left, &rest[idx + 2..]);
            }
        }
    }
    (rest, "")
}

pub fn parse_archive_uri(raw: &str) -> Result<(PathBuf, String), String> {
    let trimmed = raw.trim();
    if parse_uri_scheme(trimmed).as_deref() != Some("archive") {
        return Err(format!("Invalid archive URI '{}'", raw));
    }
    let rest = &trimmed[trimmed.find("://").unwrap_or(0) + 3..];
    let (raw_archive, raw_inner) = split_archive_boundary(rest);

    let archive_path = resolve_local_candidate_path(raw_archive)
        .ok_or_else(|| "Archive path cannot be empty".to_string())?;

    let decoded_inner = percent_decode_str(raw_inner)
        .decode_utf8_lossy()
        .to_string();
    let inner = normalize_inner_path(&decoded_inner)?;
    Ok((archive_path, inner))
}

fn encode_archive_percent(s: &str) -> String {
    s.replace('%', "%25")
}

pub fn format_archive_uri(archive_path: &Path, inner_path: &str) -> String {
    let norm_local = normalize_local_uri_or_path(&archive_path.to_string_lossy());
    let forward = encode_archive_percent(&norm_local.replace('\\', "/"));
    let clean_inner = encode_archive_percent(inner_path.trim_matches(['/', '\\']));
    if clean_inner.is_empty() {
        format!("archive://{}", forward)
    } else {
        format!("archive://{}!/{}", forward, clean_inner)
    }
}

struct ArchiveTempDir {
    path: PathBuf,
}

impl ArchiveTempDir {
    fn new() -> Result<Self, String> {
        static EXTRACT_SEQ: AtomicU64 = AtomicU64::new(1);
        let seq = EXTRACT_SEQ.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "swiftpane-archive-extract-{}-{}",
            std::process::id(),
            seq
        ));
        std::fs::create_dir(&path)
            .map_err(|e| format!("Failed creating staging directory: {}", e))?;
        Ok(Self { path })
    }
}

impl Drop for ArchiveTempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

fn merge_dir_contents(src_dir: &Path, dest_dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dest_dir)
        .map_err(|e| format!("Failed creating '{}': {}", dest_dir.display(), e))?;
    for entry in std::fs::read_dir(src_dir)
        .map_err(|e| format!("Failed reading staged archive folder: {}", e))?
    {
        let entry = entry.map_err(|e| format!("Failed inspecting staged entry: {}", e))?;
        let target = dest_dir.join(entry.file_name());
        if entry.path().is_dir() {
            merge_dir_contents(&entry.path(), &target)?;
        } else {
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed creating '{}': {}", parent.display(), e))?;
            }
            if std::fs::rename(entry.path(), &target).is_err() {
                std::fs::copy(entry.path(), &target).map_err(|e| {
                    format!(
                        "Failed copying extracted file '{}': {}",
                        target.display(),
                        e
                    )
                })?;
            }
        }
    }
    Ok(())
}

fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = year - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn zip_datetime_to_unix_ms(dt: Option<zip::DateTime>) -> i64 {
    let Some(dt) = dt else {
        return 0;
    };
    let days = days_from_civil(
        i64::from(dt.year()),
        i64::from(dt.month()),
        i64::from(dt.day()),
    );
    let secs = days * 86_400
        + i64::from(dt.hour()) * 3_600
        + i64::from(dt.minute()) * 60
        + i64::from(dt.second());
    secs.saturating_mul(1000)
}

fn enclosed_components(path: &Path) -> Option<Vec<String>> {
    let mut parts = Vec::new();
    for comp in path.components() {
        match comp {
            Component::Normal(os) => {
                let s = os.to_string_lossy().to_string();
                if !s.is_empty() {
                    parts.push(s);
                }
            }
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(parts)
}

fn split_extension(name: &str) -> String {
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && !ext.is_empty() => ext.to_ascii_lowercase(),
        _ => String::new(),
    }
}

fn open_zip_archive(archive_path: &Path) -> Result<ZipArchive<File>, String> {
    if !archive_path.is_file() {
        return Err(format!(
            "Archive file '{}' does not exist",
            archive_path.display()
        ));
    }
    let file = File::open(archive_path)
        .map_err(|e| format!("Failed opening archive '{}': {}", archive_path.display(), e))?;
    ZipArchive::new(file).map_err(|e| {
        format!(
            "Failed reading ZIP archive '{}': {}",
            archive_path.display(),
            e
        )
    })
}

impl DirectoryProvider for BuiltinArchiveProvider {
    fn info(&self) -> ProviderInfo {
        ProviderInfo {
            id: ARCHIVE_PROVIDER_ID.to_string(),
            schemes: vec!["archive".to_string()],
            display_name: "Archive (ZIP)".to_string(),
            is_builtin: true,
            capabilities: ProviderCapabilities {
                list: true,
                read_file: true,
                ..Default::default()
            },
        }
    }

    fn handles(&self, path: &str) -> bool {
        parse_uri_scheme(path).as_deref() == Some("archive")
    }

    fn normalize_path(&self, raw: &str) -> String {
        match parse_archive_uri(raw) {
            Ok((archive_path, inner)) => format_archive_uri(&archive_path, &inner),
            Err(_) => raw.trim().to_string(),
        }
    }

    fn list_dir(
        &self,
        path: &str,
        show_hidden: bool,
        dirs_only: bool,
    ) -> Result<DirectoryListing, String> {
        let (archive_path, inner_prefix) = parse_archive_uri(path)?;
        let mut archive = open_zip_archive(&archive_path)?;
        let prefix_parts: Vec<&str> = if inner_prefix.is_empty() {
            Vec::new()
        } else {
            inner_prefix.split('/').collect()
        };

        let mut dir_children: BTreeMap<String, FileEntry> = BTreeMap::new();
        let mut file_children: BTreeMap<String, FileEntry> = BTreeMap::new();
        let mut found_target_dir = inner_prefix.is_empty();

        for idx in 0..archive.len() {
            let entry = archive
                .by_index(idx)
                .map_err(|e| format!("Failed reading archive entry #{}: {}", idx, e))?;
            let Some(enclosed) = entry.enclosed_name() else {
                continue;
            };
            let Some(parts) = enclosed_components(&enclosed) else {
                continue;
            };
            if parts.is_empty() {
                continue;
            }
            if !prefix_parts.is_empty() {
                if parts.len() < prefix_parts.len() {
                    continue;
                }
                if parts[..prefix_parts.len()]
                    .iter()
                    .map(String::as_str)
                    .ne(prefix_parts.iter().copied())
                {
                    continue;
                }
                if parts.len() == prefix_parts.len() {
                    if entry.is_dir() {
                        found_target_dir = true;
                    }
                    continue;
                }
            }

            found_target_dir = true;
            let child_name = &parts[prefix_parts.len()];
            let is_hidden = child_name.starts_with('.');
            if !show_hidden && is_hidden {
                continue;
            }

            let is_direct_child = parts.len() == prefix_parts.len() + 1;
            let is_dir_item = !is_direct_child || entry.is_dir();
            let child_inner = if inner_prefix.is_empty() {
                child_name.clone()
            } else {
                format!("{}/{}", inner_prefix, child_name)
            };
            let child_uri = format_archive_uri(&archive_path, &child_inner);
            let modified_ms = zip_datetime_to_unix_ms(entry.last_modified());

            if is_dir_item {
                dir_children
                    .entry(child_name.clone())
                    .or_insert_with(|| FileEntry {
                        name: child_name.clone(),
                        path: child_uri,
                        is_dir: true,
                        is_hidden,
                        is_system: false,
                        size: 0,
                        created_ms: modified_ms,
                        modified_ms,
                        accessed_ms: modified_ms,
                        extension: String::new(),
                        file_type: "Folder".to_string(),
                        attributes: 0,
                        sync_status: String::new(),
                    });
            } else if !dirs_only {
                let ext = effective_ext(Path::new(child_name));
                file_children.insert(
                    child_name.clone(),
                    FileEntry {
                        name: child_name.clone(),
                        path: child_uri,
                        is_dir: false,
                        is_hidden,
                        is_system: false,
                        size: entry.size(),
                        created_ms: modified_ms,
                        modified_ms,
                        accessed_ms: modified_ms,
                        file_type: describe_file_type(&ext, false),
                        extension: ext,
                        attributes: 0,
                        sync_status: String::new(),
                    },
                );
            }
        }

        if !found_target_dir {
            return Err(format!(
                "Archive directory '{}' not found",
                format_archive_uri(&archive_path, &inner_prefix)
            ));
        }

        let mut total_size = 0u64;
        let mut entries = Vec::with_capacity(dir_children.len() + file_children.len());
        entries.extend(dir_children.into_values());
        for file_entry in file_children.into_values() {
            total_size = total_size.saturating_add(file_entry.size);
            entries.push(file_entry);
        }
        let total_count = entries.len();

        Ok(DirectoryListing {
            path: format_archive_uri(&archive_path, &inner_prefix),
            entries,
            total_count,
            total_size,
        })
    }

    fn read_preview(&self, path: &str) -> Result<PreviewData, String> {
        let (archive_path, inner_path) = parse_archive_uri(path)?;
        if inner_path.is_empty() {
            return Err("Cannot preview archive root directory".to_string());
        }
        let mut archive = open_zip_archive(&archive_path)?;
        let target_parts: Vec<&str> = inner_path.split('/').collect();

        for idx in 0..archive.len() {
            let entry = archive
                .by_index(idx)
                .map_err(|e| format!("Failed reading archive entry #{}: {}", idx, e))?;
            let Some(enclosed) = entry.enclosed_name() else {
                continue;
            };
            let Some(parts) = enclosed_components(&enclosed) else {
                continue;
            };
            if parts
                .iter()
                .map(String::as_str)
                .ne(target_parts.iter().copied())
            {
                continue;
            }
            if entry.is_dir() {
                return Err("Cannot preview a directory inside an archive".to_string());
            }

            let size = entry.size();
            let modified_ms = zip_datetime_to_unix_ms(entry.last_modified());
            let name = parts.last().map(String::as_str).unwrap_or("");
            let ext = effective_ext(Path::new(name));
            let file_type = describe_file_type(&ext, false);
            let known_text = is_known_text_ext(&ext);

            if !known_text && size > 4 * 1024 * 1024 {
                return Ok(PreviewData::Binary {
                    size,
                    created_ms: modified_ms,
                    modified_ms,
                    file_type,
                    is_cloud_placeholder: false,
                });
            }

            let target_cap = (size.min(MAX_ARCHIVE_PREVIEW_BYTES as u64) as usize + 1)
                .min(MAX_ARCHIVE_PREVIEW_BYTES + 1);
            let mut buf = Vec::with_capacity(target_cap);
            entry
                .take((MAX_ARCHIVE_PREVIEW_BYTES + 1) as u64)
                .read_to_end(&mut buf)
                .map_err(|e| format!("Failed reading archived file '{}': {}", inner_path, e))?;

            let truncated =
                buf.len() > MAX_ARCHIVE_PREVIEW_BYTES || size > MAX_ARCHIVE_PREVIEW_BYTES as u64;
            if buf.len() > MAX_ARCHIVE_PREVIEW_BYTES {
                buf.truncate(MAX_ARCHIVE_PREVIEW_BYTES);
            }

            let check_len = buf.len().min(4096);
            let has_utf16_bom = buf.starts_with(&[0xFF, 0xFE]) || buf.starts_with(&[0xFE, 0xFF]);
            let has_nul = !has_utf16_bom && buf[..check_len].contains(&0);

            if known_text || !has_nul {
                let (content, encoding) = decode_text_bytes(&buf, truncated);
                return Ok(PreviewData::Text {
                    content,
                    encoding,
                    language: language_for_ext(&ext).to_string(),
                    truncated,
                    total_bytes: size,
                    is_markdown: matches!(ext.as_str(), "md" | "markdown"),
                    is_json: ext == "json",
                });
            }

            return Ok(PreviewData::Binary {
                size,
                created_ms: modified_ms,
                modified_ms,
                file_type,
                is_cloud_placeholder: false,
            });
        }

        Err(format!("Archive entry '{}' not found", inner_path))
    }

    fn copy_out(&self, source: &str, local_dest_dir: &Path) -> Result<PathBuf, String> {
        let (archive_path, inner_path) = parse_archive_uri(source)?;
        let mut archive = open_zip_archive(&archive_path)?;
        std::fs::create_dir_all(local_dest_dir).map_err(|e| {
            format!(
                "Failed creating extraction folder '{}': {}",
                local_dest_dir.display(),
                e
            )
        })?;

        let target_parts: Vec<String> = if inner_path.is_empty() {
            Vec::new()
        } else {
            inner_path.split('/').map(ToString::to_string).collect()
        };

        // Check if source matches an exact file entry first.
        if !target_parts.is_empty() {
            for idx in 0..archive.len() {
                let mut entry = archive
                    .by_index(idx)
                    .map_err(|e| format!("Failed reading archive entry #{}: {}", idx, e))?;
                let Some(enclosed) = entry.enclosed_name() else {
                    continue;
                };
                let Some(parts) = enclosed_components(&enclosed) else {
                    continue;
                };
                if parts == target_parts && !entry.is_dir() {
                    if entry.size() > MAX_ARCHIVE_COPY_BYTES {
                        return Err(format!(
                            "Archived file '{}' exceeds 512 MB extraction limit",
                            inner_path
                        ));
                    }
                    let file_name = parts
                        .last()
                        .ok_or_else(|| "Invalid archived filename".to_string())?;
                    let out_path = local_dest_dir.join(file_name);
                    let mut out_file = File::create(&out_path)
                        .map_err(|e| format!("Failed creating '{}': {}", out_path.display(), e))?;
                    let mut limited = (&mut entry).take(MAX_ARCHIVE_COPY_BYTES + 1);
                    let written = io::copy(&mut limited, &mut out_file).map_err(|e| {
                        format!("Failed extracting '{}': {}", out_path.display(), e)
                    })?;
                    if written > MAX_ARCHIVE_COPY_BYTES {
                        let _ = std::fs::remove_file(&out_path);
                        return Err("Archived file exceeds 512 MB extraction limit".to_string());
                    }
                    return Ok(out_path);
                }
            }
        }

        // Otherwise extract directory (or archive root) recursively.
        let folder_name = target_parts
            .last()
            .cloned()
            .or_else(|| {
                archive_path
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .map(ToString::to_string)
            })
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "archive".to_string());

        let dest_root = local_dest_dir.join(&folder_name);
        let staging = ArchiveTempDir::new()?;
        let mut extracted_files = 0usize;
        let mut extracted_bytes = 0u64;
        let mut matched_any = target_parts.is_empty();

        for idx in 0..archive.len() {
            let mut entry = archive
                .by_index(idx)
                .map_err(|e| format!("Failed reading archive entry #{}: {}", idx, e))?;
            let Some(enclosed) = entry.enclosed_name() else {
                continue;
            };
            let Some(parts) = enclosed_components(&enclosed) else {
                continue;
            };
            if !target_parts.is_empty() {
                if parts == target_parts && entry.is_dir() {
                    matched_any = true;
                    continue;
                }
                if parts.len() <= target_parts.len() || parts[..target_parts.len()] != target_parts
                {
                    continue;
                }
            } else if parts.is_empty() {
                continue;
            }

            matched_any = true;
            let rel_parts = &parts[target_parts.len()..];
            let mut out_path = staging.path.clone();
            for seg in rel_parts {
                out_path.push(seg);
            }

            if entry.is_dir() {
                std::fs::create_dir_all(&out_path).map_err(|e| {
                    format!("Failed creating folder '{}': {}", out_path.display(), e)
                })?;
                continue;
            }

            extracted_files += 1;
            if extracted_files > MAX_ARCHIVE_COPY_FILES {
                return Err(format!(
                    "Archive extraction exceeds {} file limit",
                    MAX_ARCHIVE_COPY_FILES
                ));
            }
            if let Some(parent) = out_path.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed creating folder '{}': {}", parent.display(), e))?;
            }
            let remaining = MAX_ARCHIVE_COPY_BYTES.saturating_sub(extracted_bytes);
            let mut out_file = File::create(&out_path)
                .map_err(|e| format!("Failed creating '{}': {}", out_path.display(), e))?;
            let mut limited = (&mut entry).take(remaining + 1);
            let written = io::copy(&mut limited, &mut out_file)
                .map_err(|e| format!("Failed extracting '{}': {}", out_path.display(), e))?;
            extracted_bytes = extracted_bytes.saturating_add(written);
            if extracted_bytes > MAX_ARCHIVE_COPY_BYTES {
                return Err("Archive extraction exceeds 512 MB limit".to_string());
            }
        }

        if !matched_any {
            return Err(format!(
                "Archive entry '{}' not found",
                format_archive_uri(&archive_path, &inner_path)
            ));
        }
        merge_dir_contents(&staging.path, &dest_root)?;
        Ok(dest_root)
    }
}

#[cfg(test)]
mod tests {
    use super::{format_archive_uri, parse_archive_uri, BuiltinArchiveProvider};
    use crate::models::PreviewData;
    use crate::vfs::DirectoryProvider;
    use std::fs::File;
    use std::io::Write;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("swiftpane-archive-{}-{}", label, nanos));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn parses_and_formats_archive_uris() {
        let (path, inner) = parse_archive_uri("archive://D:/Work/bundle.zip").unwrap();
        assert_eq!(path, PathBuf::from(r"D:\Work\bundle.zip"));
        assert_eq!(inner, "");
        assert_eq!(
            format_archive_uri(&path, &inner),
            "archive://D:/Work/bundle.zip"
        );

        let (sub_path, sub_inner) =
            parse_archive_uri("archive:///D:/Work/my%20pack.zip!/docs/readme.md").unwrap();
        assert_eq!(sub_path, PathBuf::from(r"D:\Work\my pack.zip"));
        assert_eq!(sub_inner, "docs/readme.md");
        assert_eq!(
            format_archive_uri(&sub_path, &sub_inner),
            "archive://D:/Work/my pack.zip!/docs/readme.md"
        );

        assert!(parse_archive_uri("archive:///D:/Work/my%20pack.zip!/docs/../secret.txt").is_err());

        // UNC paths, literal %, and parent dirs ending with `!`
        let (unc_path, unc_inner) =
            parse_archive_uri("archive:////nas/share/team.zip!/dir").unwrap();
        assert_eq!(unc_path, PathBuf::from(r"\\nas\share\team.zip"));
        assert_eq!(unc_inner, "dir");
        assert_eq!(
            format_archive_uri(&unc_path, &unc_inner),
            "archive:////nas/share/team.zip!/dir"
        );

        let (bang_path, bang_inner) =
            parse_archive_uri("archive://D:/Wow!/100%25/arch.zip").unwrap();
        assert_eq!(bang_path, PathBuf::from(r"D:\Wow!\100%\arch.zip"));
        assert_eq!(bang_inner, "");
        assert_eq!(
            format_archive_uri(Path::new(r"D:\Work\100%.zip"), "50%"),
            "archive://D:/Work/100%25.zip!/50%25"
        );
    }

    #[test]
    fn lists_previews_and_extracts_zip_entries_via_vfs() {
        let dir = temp_dir("ops");
        let zip_path = dir.join("sample.zip");
        {
            let file = File::create(&zip_path).unwrap();
            let mut writer = ZipWriter::new(file);
            let opts = SimpleFileOptions::default();
            writer.start_file("README.md", opts).unwrap();
            writer.write_all(b"# Hello Archive\nLine 2\n").unwrap();
            // Nested entry without explicit intermediate folder entries
            writer.start_file("nested/sub/notes.txt", opts).unwrap();
            writer.write_all(b"nested text").unwrap();
            writer.add_directory("empty_dir/", opts).unwrap();
            writer.finish().unwrap();
        }

        let provider = BuiltinArchiveProvider;
        let root_uri = format_archive_uri(&zip_path, "");
        let root_listing = provider.list_dir(&root_uri, false, false).unwrap();
        let names: Vec<&str> = root_listing
            .entries
            .iter()
            .map(|e| e.name.as_str())
            .collect();
        assert_eq!(names, vec!["empty_dir", "nested", "README.md"]);

        // Virtual intermediate directory listing works
        let sub_uri = format_archive_uri(&zip_path, "nested/sub");
        let sub_listing = provider.list_dir(&sub_uri, false, false).unwrap();
        assert_eq!(sub_listing.entries.len(), 1);
        assert_eq!(sub_listing.entries[0].name, "notes.txt");

        // Text preview
        let readme_uri = format_archive_uri(&zip_path, "README.md");
        match provider.read_preview(&readme_uri).unwrap() {
            PreviewData::Text {
                content,
                is_markdown,
                ..
            } => {
                assert!(is_markdown);
                assert!(content.contains("# Hello Archive"));
            }
            other => panic!("expected text preview, got {:?}", other),
        }

        // copy_out file & copy_out nested directory
        let out_dir = dir.join("out");
        let extracted_file = provider.copy_out(&readme_uri, &out_dir).unwrap();
        assert_eq!(
            std::fs::read_to_string(&extracted_file).unwrap(),
            "# Hello Archive\nLine 2\n"
        );

        let nested_uri = format_archive_uri(&zip_path, "nested");
        let extracted_dir = provider.copy_out(&nested_uri, &out_dir).unwrap();
        assert_eq!(
            std::fs::read_to_string(extracted_dir.join("sub").join("notes.txt")).unwrap(),
            "nested text"
        );

        // copy_out works on explicit empty directories inside ZIP
        let empty_uri = format_archive_uri(&zip_path, "empty_dir");
        let extracted_empty = provider.copy_out(&empty_uri, &out_dir).unwrap();
        assert!(extracted_empty.is_dir());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
