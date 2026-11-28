use crate::fs_scan::describe_file_type;
use crate::models::PreviewData;
use crate::win_util::filetime_i64_to_unix_ms;
use encoding_rs::{Encoding, GB18030, UTF_16BE, UTF_16LE, UTF_8};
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
        "ini" | "conf" | "cfg" => "ini",
        "sql" => "sql",
        "c" | "cpp" | "cc" | "h" | "hpp" => "cpp",
        "csv" => "csv",
        _ => "plaintext",
    }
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
            | "env"
            | "lock"
    )
}

fn decode_text_bytes(bytes: &[u8]) -> (String, String) {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        let (cow, _, _) = UTF_8.decode(&bytes[3..]);
        return (cow.into_owned(), "UTF-8 BOM".to_string());
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let (cow, _, _) = UTF_16LE.decode(&bytes[2..]);
        return (cow.into_owned(), "UTF-16 LE".to_string());
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let (cow, _, _) = UTF_16BE.decode(&bytes[2..]);
        return (cow.into_owned(), "UTF-16 BE".to_string());
    }
    if let Some((enc, bom_len)) = Encoding::for_bom(bytes) {
        let (cow, _, _) = enc.decode(&bytes[bom_len..]);
        return (cow.into_owned(), enc.name().to_string());
    }

    if let Ok(utf8) = std::str::from_utf8(bytes) {
        return (utf8.to_string(), "UTF-8".to_string());
    }

    // Fallback to GB18030 / GBK for Chinese Windows legacy text files
    let (cow, _, had_errors) = GB18030.decode(bytes);
    if !had_errors {
        return (cow.into_owned(), "GB18030 / GBK".to_string());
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

        let ext = p
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();

        let size = meta.len();
        let file_type = describe_file_type(&ext, false);

        if is_image_ext(&ext) {
            let encoded = utf8_percent_encode(&path, NON_ALPHANUMERIC).to_string();
            return Ok(PreviewData::Image {
                url: format!("http://swiftfile.localhost/file?path={}", encoded),
                size,
                file_type,
            });
        }

        let mut file = File::open(p).map_err(|e| format!("Cannot open file: {}", e))?;
        let mut buf = vec![0u8; MAX_TEXT_PREVIEW_BYTES.min(size as usize + 1)];
        let mut read_total = 0usize;
        while read_total < MAX_TEXT_PREVIEW_BYTES {
            let n = file
                .read(&mut buf[read_total..])
                .map_err(|e| format!("Read error: {}", e))?;
            if n == 0 {
                break;
            }
            read_total += n;
            if read_total == buf.len() {
                break;
            }
        }
        buf.truncate(read_total);

        let check_len = read_total.min(4096);
        let has_utf16_bom = buf.starts_with(&[0xFF, 0xFE]) || buf.starts_with(&[0xFE, 0xFF]);
        let has_nul = !has_utf16_bom && buf[..check_len].contains(&0);

        if is_known_text_ext(&ext) || (!has_nul && size <= 4 * 1024 * 1024) {
            let (content, encoding) = decode_text_bytes(&buf);
            let truncated = (size as usize) > MAX_TEXT_PREVIEW_BYTES;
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
        })
    })
    .await
    .map_err(|e| format!("Preview task failed: {}", e))?
}
