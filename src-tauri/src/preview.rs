use crate::fs_scan::describe_file_type;
use crate::models::PreviewData;
use crate::win_util::{filetime_i64_to_unix_ms, is_cloud_placeholder_attrs};
use encoding_rs::{GB18030, UTF_16BE, UTF_16LE, UTF_8};
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use std::fs::File;
use std::io::Read;
use std::os::windows::fs::MetadataExt;
use std::path::Path;

const MAX_TEXT_PREVIEW_BYTES: usize = 512 * 1024;

fn is_image_ext(ext: &str) -> bool {
    matches!(
        ext,
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg" | "ico" | "avif"
    )
}

fn language_for_ext(ext: &str) -> &'static str {
    match ext {
        "rs" => "rust",
        "ts" | "tsx" => "typescript",
        "js" | "jsx" | "mjs" | "cjs" => "javascript",
        "json" => "json",
        "md" | "markdown" => "markdown",
        "py" => "python",
        "ps1" => "powershell",
        "bat" | "cmd" => "batch",
        "sh" => "bash",
        "html" | "htm" => "html",
        "css" | "scss" => "css",
        "xml" | "svg" => "xml",
        "yaml" | "yml" => "yaml",
        "toml" => "toml",
        "ini" | "conf" | "cfg" | "env" | "editorconfig" | "npmrc" => "ini",
        "sql" => "sql",
        "c" | "cpp" | "cc" | "h" | "hpp" => "cpp",
        "csv" => "csv",
        _ => "plaintext",
    }
}

fn effective_ext(path: &Path) -> String {
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        return ext.to_ascii_lowercase();
    }
    if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
        if let Some(stripped) = name.strip_prefix('.') {
            if !stripped.is_empty() && !stripped.contains('.') {
                return stripped.to_ascii_lowercase();
            }
        }
    }
    String::new()
}

fn is_known_text_ext(ext: &str) -> bool {
    matches!(
        ext,
        "txt"
            | "log"
            | "md"
            | "markdown"
            | "json"
            | "yaml"
            | "yml"
            | "toml"
            | "ini"
            | "conf"
            | "cfg"
            | "csv"
            | "xml"
            | "html"
            | "htm"
            | "css"
            | "scss"
            | "js"
            | "jsx"
            | "mjs"
            | "cjs"
            | "ts"
            | "tsx"
            | "rs"
            | "py"
            | "ps1"
            | "bat"
            | "cmd"
            | "sh"
            | "c"
            | "cpp"
            | "cc"
            | "h"
            | "hpp"
            | "sql"
            | "reg"
            | "gitignore"
            | "gitattributes"
            | "gitmodules"
            | "env"
            | "editorconfig"
            | "npmrc"
            | "dockerignore"
            | "prettierignore"
            | "eslintignore"
            | "lock"
    )
}

fn trim_trailing_incomplete_utf8(bytes: &[u8]) -> &[u8] {
    match std::str::from_utf8(bytes) {
        Ok(_) => bytes,
        Err(err) if err.error_len().is_none() => &bytes[..err.valid_up_to()],
        Err(_) => bytes,
    }
}

fn decode_text_bytes(bytes: &[u8], truncated: bool) -> (String, String) {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        let body = if truncated {
            trim_trailing_incomplete_utf8(&bytes[3..])
        } else {
            &bytes[3..]
        };
        let (cow, _, _) = UTF_8.decode(body);
        return (cow.into_owned(), "UTF-8 BOM".to_string());
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let body = &bytes[2..];
        let body = if truncated {
            &body[..(body.len() & !1)]
        } else {
            body
        };
        let (cow, _, _) = UTF_16LE.decode(body);
        return (cow.into_owned(), "UTF-16 LE".to_string());
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let body = &bytes[2..];
        let body = if truncated {
            &body[..(body.len() & !1)]
        } else {
            body
        };
        let (cow, _, _) = UTF_16BE.decode(body);
        return (cow.into_owned(), "UTF-16 BE".to_string());
    }

    let utf8_slice = if truncated {
        trim_trailing_incomplete_utf8(bytes)
    } else {
        bytes
    };
    if let Ok(utf8) = std::str::from_utf8(utf8_slice) {
        return (utf8.to_string(), "UTF-8".to_string());
    }

    // Fallback to GB18030 / GBK for Chinese Windows legacy text files
    if truncated {
        let mut decoder = GB18030.new_decoder();
        let cap = decoder
            .max_utf8_buffer_length_without_replacement(bytes.len())
            .unwrap_or_else(|| bytes.len().saturating_mul(3));
        let mut out = String::with_capacity(cap);
        let (res, _) = decoder.decode_to_string_without_replacement(bytes, &mut out, false);
        if matches!(res, encoding_rs::DecoderResult::InputEmpty) {
            return (out, "GB18030 / GBK".to_string());
        }
    } else {
        let (cow, _, had_errors) = GB18030.decode(bytes);
        if !had_errors {
            return (cow.into_owned(), "GB18030 / GBK".to_string());
        }
    }
    let (lossy, _, _) = UTF_8.decode(bytes);
    (lossy.into_owned(), "UTF-8 (lossy)".to_string())
}

#[tauri::command]
pub async fn get_file_preview(path: String) -> Result<PreviewData, String> {
    tokio::task::spawn_blocking(move || {
        let p = Path::new(&path);
        let meta = std::fs::metadata(p).map_err(|e| format!("Cannot read file: {}", e))?;
        if meta.is_dir() {
            return Err("Cannot preview a directory".to_string());
        }

        let ext = effective_ext(p);

        let size = meta.len();
        let file_type = describe_file_type(&ext, false);

        if is_cloud_placeholder_attrs(meta.file_attributes()) {
            return Ok(PreviewData::Binary {
                size,
                created_ms: filetime_i64_to_unix_ms(meta.creation_time() as i64),
                modified_ms: filetime_i64_to_unix_ms(meta.last_write_time() as i64),
                file_type,
                is_cloud_placeholder: true,
            });
        }

        if is_image_ext(&ext) {
            let encoded = utf8_percent_encode(&path, NON_ALPHANUMERIC).to_string();
            return Ok(PreviewData::Image {
                url: format!("http://swiftfile.localhost/file?path={}", encoded),
                size,
                file_type,
            });
        }

        let is_known_text = is_known_text_ext(&ext);
        if !is_known_text && size > 4 * 1024 * 1024 {
            return Ok(PreviewData::Binary {
                size,
                created_ms: filetime_i64_to_unix_ms(meta.creation_time() as i64),
                modified_ms: filetime_i64_to_unix_ms(meta.last_write_time() as i64),
                file_type,
                is_cloud_placeholder: false,
            });
        }

        let mut file = File::open(p).map_err(|e| format!("Cannot open file: {}", e))?;
        let target_len = MAX_TEXT_PREVIEW_BYTES.min(size as usize + 1);
        let mut buf = vec![0u8; target_len];
        let initial_cap = if is_known_text {
            target_len
        } else {
            target_len.min(4096)
        };
        let mut read_total = 0usize;
        while read_total < initial_cap {
            let n = file
                .read(&mut buf[read_total..initial_cap])
                .map_err(|e| format!("Read error: {}", e))?;
            if n == 0 {
                break;
            }
            read_total += n;
        }

        let check_len = read_total.min(4096);
        let has_utf16_bom = buf[..read_total].starts_with(&[0xFF, 0xFE])
            || buf[..read_total].starts_with(&[0xFE, 0xFF]);
        let has_nul = !has_utf16_bom && buf[..check_len].contains(&0);

        if is_known_text || !has_nul {
            while read_total < target_len {
                let n = file
                    .read(&mut buf[read_total..])
                    .map_err(|e| format!("Read error: {}", e))?;
                if n == 0 {
                    break;
                }
                read_total += n;
            }
            buf.truncate(read_total);

            let truncated = size > MAX_TEXT_PREVIEW_BYTES as u64;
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

        Ok(PreviewData::Binary {
            size,
            created_ms: filetime_i64_to_unix_ms(meta.creation_time() as i64),
            modified_ms: filetime_i64_to_unix_ms(meta.last_write_time() as i64),
            file_type,
            is_cloud_placeholder: false,
        })
    })
    .await
    .map_err(|e| format!("Preview task failed: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::{decode_text_bytes, effective_ext, is_known_text_ext};
    use std::path::Path;

    #[test]
    fn truncated_utf8_trailing_char_does_not_misdetect_gb18030() {
        let bytes = "你好世界".as_bytes();
        // Cut right inside the second 3-byte UTF-8 character (after 4 bytes: "你" + 1 byte).
        let (text, encoding) = decode_text_bytes(&bytes[..4], true);
        assert_eq!(encoding, "UTF-8");
        assert_eq!(text, "你");
    }

    #[test]
    fn truncated_utf8_bom_trailing_char_decodes_cleanly() {
        let mut bytes = vec![0xEF, 0xBB, 0xBF];
        bytes.extend_from_slice(&"你好".as_bytes()[..4]);
        let (text, encoding) = decode_text_bytes(&bytes, true);
        assert_eq!(encoding, "UTF-8 BOM");
        assert_eq!(text, "你");
    }

    #[test]
    fn non_truncated_gb18030_falls_back_cleanly() {
        let gb_bytes = [0xC4, 0xE3, 0xBA, 0xC3];
        let (text, encoding) = decode_text_bytes(&gb_bytes, false);
        assert_eq!(encoding, "GB18030 / GBK");
        assert_eq!(text, "你好");
    }

    #[test]
    fn truncated_gb18030_trailing_byte_decodes_cleanly() {
        let gb_bytes = [0xC4, 0xE3, 0xBA, 0xC3, 0xC4];
        let (text, encoding) = decode_text_bytes(&gb_bytes, true);
        assert_eq!(encoding, "GB18030 / GBK");
        assert_eq!(text, "你好");
    }

    #[test]
    fn recognizes_common_dotfiles_as_text() {
        for name in [".gitignore", ".env", ".editorconfig", ".npmrc"] {
            let ext = effective_ext(Path::new(name));
            assert!(is_known_text_ext(&ext), "expected text ext for {}", name);
        }
    }
}
