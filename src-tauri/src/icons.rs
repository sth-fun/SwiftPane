use crate::fs_scan::normalize_dir_path;
use crate::win_util::{create_shell_item, is_cloud_placeholder_attrs, run_sta, to_wide};
use lru::LruCache;
use std::ffi::c_void;
use std::num::NonZeroUsize;
use std::os::windows::fs::MetadataExt;
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use windows::core::{Interface, PCWSTR};
use windows::Win32::Foundation::SIZE;
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, GetDIBits, GetObjectW,
    SelectObject, BITMAP, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HDC,
};
use windows::Win32::Storage::FileSystem::{FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_NORMAL};
use windows::Win32::UI::Shell::{
    IShellItemImageFactory, SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON,
    SHGFI_SMALLICON, SHGFI_USEFILEATTRIBUTES, SIIGBF_BIGGERSIZEOK, SIIGBF_ICONONLY,
    SIIGBF_INCACHEONLY, SIIGBF_RESIZETOFIT, SIIGBF_THUMBNAILONLY,
};
use windows::Win32::UI::WindowsAndMessaging::{
    DestroyIcon, DrawIconEx, GetIconInfo, DI_NORMAL, HICON, ICONINFO,
};

struct ShellLimiter {
    count: Mutex<usize>,
    cv: Condvar,
    max: usize,
}

impl ShellLimiter {
    fn new(max: usize) -> Self {
        Self {
            count: Mutex::new(0),
            cv: Condvar::new(),
            max,
        }
    }

    fn acquire(&self) -> ShellPermit<'_> {
        let mut g = self.count.lock().unwrap_or_else(|e| e.into_inner());
        while *g >= self.max {
            g = self.cv.wait(g).unwrap_or_else(|e| e.into_inner());
        }
        *g += 1;
        ShellPermit { limiter: self }
    }
}

struct ShellPermit<'a> {
    limiter: &'a ShellLimiter,
}

impl Drop for ShellPermit<'_> {
    fn drop(&mut self) {
        let mut g = self.limiter.count.lock().unwrap_or_else(|e| e.into_inner());
        *g = g.saturating_sub(1);
        self.limiter.cv.notify_one();
    }
}

pub struct IconPayload {
    pub bytes: Vec<u8>,
    pub cacheable: bool,
}

fn cache_key_in_dir(key: &str, dir_path: &str) -> bool {
    if key.starts_with("__") {
        return false;
    }
    let dir_norm = normalize_dir_path(dir_path).to_ascii_lowercase();
    let dir_trimmed = dir_norm.trim_end_matches(['\\', '/']);
    if dir_trimmed.is_empty() {
        return false;
    }
    let dir_prefix = format!("{}\\", dir_trimmed);
    let path_part = key.split('|').next().unwrap_or("");
    path_part == dir_trimmed || path_part.starts_with(&dir_prefix)
}

fn evict_dir_from_lru(cache: &Mutex<LruCache<String, Vec<u8>>>, dir_path: &str) -> usize {
    let Ok(mut guard) = cache.lock() else {
        return 0;
    };
    let doomed: Vec<String> = guard
        .iter()
        .map(|(k, _)| k)
        .filter(|k| cache_key_in_dir(k, dir_path))
        .cloned()
        .collect();
    let mut removed = 0;
    for key in doomed {
        if guard.pop(&key).is_some() {
            removed += 1;
        }
    }
    removed
}

pub struct IconCache {
    icons: Mutex<LruCache<String, Vec<u8>>>,
    thumbs: Mutex<LruCache<String, Vec<u8>>>,
    attr_lock: Mutex<()>,
    limiter: ShellLimiter,
}

impl IconCache {
    #[cfg(test)]
    fn new_for_test() -> Self {
        Self {
            icons: Mutex::new(LruCache::new(NonZeroUsize::new(32).unwrap())),
            thumbs: Mutex::new(LruCache::new(NonZeroUsize::new(32).unwrap())),
            attr_lock: Mutex::new(()),
            limiter: ShellLimiter::new(1),
        }
    }

    pub fn global() -> &'static Arc<IconCache> {
        static CACHE: OnceLock<Arc<IconCache>> = OnceLock::new();
        CACHE.get_or_init(|| {
            Arc::new(IconCache {
                icons: Mutex::new(LruCache::new(NonZeroUsize::new(800).unwrap())),
                thumbs: Mutex::new(LruCache::new(NonZeroUsize::new(512).unwrap())),
                attr_lock: Mutex::new(()),
                limiter: ShellLimiter::new(4),
            })
        })
    }

    pub fn invalidate_dir(&self, dir_path: &str) -> usize {
        evict_dir_from_lru(&self.icons, dir_path) + evict_dir_from_lru(&self.thumbs, dir_path)
    }

    pub fn get_icon_png(
        &self,
        path: &str,
        size: i32,
        is_dir_hint: Option<bool>,
        ext_hint: Option<&str>,
    ) -> Option<IconPayload> {
        let clamped = size.clamp(16, 256);
        let attr_size = if clamped <= 16 { 16 } else { 32 };

        let (key, use_attr_dir, attr_ext, norm_for_shell) = if is_dir_hint == Some(true) {
            (format!("__dir__|{}", attr_size), true, None, None)
        } else if let Some(eh) = ext_hint {
            let clean_ext = eh.trim().to_ascii_lowercase();
            (
                format!("__ext__:{}|{}", clean_ext, attr_size),
                false,
                Some(clean_ext),
                None,
            )
        } else {
            let norm = normalize_dir_path(path);
            let is_unc = norm.starts_with("\\\\");
            let ext = Path::new(&norm)
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();

            let has_unique_icon = !is_unc
                && matches!(
                    ext.as_str(),
                    "exe" | "ico" | "lnk" | "cur" | "ani" | "url" | "scr"
                );

            if has_unique_icon {
                let meta = std::fs::metadata(&norm).ok();
                let mtime = meta.as_ref().map(|m| m.last_write_time()).unwrap_or(0);
                let file_size = meta.as_ref().map(|m| m.file_size()).unwrap_or(0);
                (
                    format!(
                        "{}|{}|{}|{}",
                        norm.to_lowercase(),
                        clamped,
                        mtime,
                        file_size
                    ),
                    false,
                    Some(ext),
                    Some(norm),
                )
            } else {
                (
                    format!("__ext__:{}|{}", ext, attr_size),
                    false,
                    Some(ext),
                    None,
                )
            }
        };

        if let Ok(mut guard) = self.icons.lock() {
            if let Some(cached) = guard.get(&key) {
                return Some(IconPayload {
                    bytes: cached.clone(),
                    cacheable: true,
                });
            }
        }

        if let Some(norm) = norm_for_shell {
            let _permit = self.limiter.acquire();
            if let Ok(mut guard) = self.icons.lock() {
                if let Some(cached) = guard.get(&key) {
                    return Some(IconPayload {
                        bytes: cached.clone(),
                        cacheable: true,
                    });
                }
            }
            let norm_clone = norm.clone();
            if let Some(png_bytes) =
                run_sta(move || Ok(render_shell_image_sync(&norm_clone, clamped, false, false)))
                    .ok()
                    .flatten()
            {
                if let Ok(mut guard) = self.icons.lock() {
                    guard.put(key, png_bytes.clone());
                }
                return Some(IconPayload {
                    bytes: png_bytes,
                    cacheable: true,
                });
            }

            let _g = self.attr_lock.lock().ok();
            let ext = attr_ext.as_deref().unwrap_or("");
            let fake_name = if ext.is_empty() {
                "file".to_string()
            } else {
                format!("file.{}", ext)
            };
            let fallback_bytes =
                run_sta(move || Ok(render_attr_icon_sync(&fake_name, false, attr_size)))
                    .ok()
                    .flatten()?;
            return Some(IconPayload {
                bytes: fallback_bytes,
                cacheable: false,
            });
        }

        let _attr_guard = self.attr_lock.lock().ok();
        if let Ok(mut guard) = self.icons.lock() {
            if let Some(cached) = guard.get(&key) {
                return Some(IconPayload {
                    bytes: cached.clone(),
                    cacheable: true,
                });
            }
        }

        let png_bytes = if use_attr_dir {
            run_sta(move || Ok(render_attr_icon_sync("folder", true, attr_size)))
                .ok()
                .flatten()
        } else {
            let ext = attr_ext.unwrap_or_default();
            let fake_name = if ext.is_empty() {
                "file".to_string()
            } else {
                format!("file.{}", ext)
            };
            run_sta(move || Ok(render_attr_icon_sync(&fake_name, false, attr_size)))
                .ok()
                .flatten()
        }?;

        if let Ok(mut guard) = self.icons.lock() {
            guard.put(key, png_bytes.clone());
        }
        Some(IconPayload {
            bytes: png_bytes,
            cacheable: true,
        })
    }

    pub fn get_thumb_png(&self, path: &str, size: i32) -> Option<Vec<u8>> {
        let clamped = size.clamp(32, 512);
        let norm = normalize_dir_path(path);
        let ext = Path::new(&norm)
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        let meta = std::fs::metadata(&norm).ok();
        let is_dir = meta.as_ref().is_some_and(|m| m.is_dir());
        let mtime = meta.as_ref().map(|m| m.last_write_time()).unwrap_or(0);
        let file_size = meta.as_ref().map(|m| m.file_size()).unwrap_or(0);
        let is_placeholder = meta
            .as_ref()
            .is_some_and(|m| is_cloud_placeholder_attrs(m.file_attributes()));

        if !can_have_unique_thumbnail(&norm, &ext, is_dir) && !is_dir {
            let key = format!("__ext_thumb__:{}|{}", ext, clamped);
            if let Ok(mut guard) = self.thumbs.lock() {
                if let Some(cached) = guard.get(&key) {
                    return Some(cached.clone());
                }
            }
            let _permit = self.limiter.acquire();
            if let Ok(mut guard) = self.thumbs.lock() {
                if let Some(cached) = guard.get(&key) {
                    return Some(cached.clone());
                }
            }
            let norm_clone = norm.clone();
            let png_bytes =
                run_sta(move || Ok(render_shell_image_sync(&norm_clone, clamped, false, false)))
                    .ok()
                    .flatten()?;
            if let Ok(mut guard) = self.thumbs.lock() {
                guard.put(key, png_bytes.clone());
            }
            return Some(png_bytes);
        }

        let key = format!(
            "{}|{}|{}|{}",
            norm.to_lowercase(),
            clamped,
            mtime,
            file_size
        );

        if let Ok(mut guard) = self.thumbs.lock() {
            if let Some(cached) = guard.get(&key) {
                return Some(cached.clone());
            }
        }

        let _permit = self.limiter.acquire();
        if let Ok(mut guard) = self.thumbs.lock() {
            if let Some(cached) = guard.get(&key) {
                return Some(cached.clone());
            }
        }
        let norm_clone = norm.clone();
        let png_bytes = run_sta(move || {
            Ok(
                render_shell_image_sync(&norm_clone, clamped, true, is_placeholder).or_else(|| {
                    render_shell_image_sync(&norm_clone, clamped, false, is_placeholder)
                }),
            )
        })
        .ok()
        .flatten()?;

        if let Ok(mut guard) = self.thumbs.lock() {
            guard.put(key, png_bytes.clone());
        }
        Some(png_bytes)
    }
}

#[tauri::command]
pub async fn invalidate_dir_icons(path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        IconCache::global().invalidate_dir(&path);
    })
    .await
    .map_err(|e| e.to_string())
}

fn can_have_unique_thumbnail(norm_path: &str, ext: &str, is_dir: bool) -> bool {
    if is_dir {
        return !norm_path.starts_with("\\\\");
    }
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "png"
            | "jpg"
            | "jpeg"
            | "jpe"
            | "jfif"
            | "gif"
            | "bmp"
            | "webp"
            | "avif"
            | "heic"
            | "heif"
            | "tif"
            | "tiff"
            | "svg"
            | "ico"
            | "cur"
            | "ani"
            | "jxl"
            | "raw"
            | "cr2"
            | "nef"
            | "arw"
            | "dng"
            | "orf"
            | "rw2"
            | "psd"
            | "tga"
            | "dds"
            | "exr"
            | "hdr"
            | "mp4"
            | "m4v"
            | "mkv"
            | "mov"
            | "avi"
            | "webm"
            | "wmv"
            | "flv"
            | "ts"
            | "m2ts"
            | "mts"
            | "mpg"
            | "mpeg"
            | "3gp"
            | "3g2"
            | "ogv"
            | "vob"
            | "rmvb"
            | "pdf"
            | "exe"
            | "lnk"
            | "url"
            | "scr"
            | "msi"
            | "appx"
            | "mp3"
            | "flac"
            | "m4a"
            | "ogg"
            | "opus"
            | "wma"
            | "wav"
            | "docx"
            | "doc"
            | "pptx"
            | "ppt"
            | "xlsx"
            | "xls"
            | "epub"
            | "ai"
            | "eps"
            | "xps"
            | "cbz"
            | "cbr"
            | "stl"
            | "obj"
            | "glb"
            | "gltf"
            | "3mf"
            | "blend"
    )
}

fn encode_rgba_png(w: u32, h: u32, rgba: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, w, h);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fast);
        encoder.set_filter(png::FilterType::NoFilter);
        let mut writer = encoder.write_header().ok()?;
        writer.write_image_data(rgba).ok()?;
    }
    Some(out)
}

fn bgra_to_rgba(buf: &mut [u8]) {
    for px in buf.as_chunks_mut::<4>().0 {
        px.swap(0, 2);
    }
}

struct HbmpGuard(HBITMAP);

impl Drop for HbmpGuard {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            unsafe {
                let _ = DeleteObject(self.0);
            }
        }
    }
}

struct HdcGuard(HDC);

impl Drop for HdcGuard {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            unsafe {
                let _ = DeleteDC(self.0);
            }
        }
    }
}

const MAX_BITMAP_DIM: i32 = 4096;

fn checked_rgba_len(w: i32, h: i32) -> Option<usize> {
    if w <= 0 || h <= 0 || w > MAX_BITMAP_DIM || h > MAX_BITMAP_DIM {
        return None;
    }
    usize::try_from(w)
        .ok()?
        .checked_mul(usize::try_from(h).ok()?)?
        .checked_mul(4)
}

fn bitmap_dimensions(hbmp: HBITMAP) -> Option<(i32, i32)> {
    unsafe {
        let mut bm = BITMAP::default();
        if GetObjectW(
            hbmp,
            std::mem::size_of::<BITMAP>() as i32,
            Some(&mut bm as *mut BITMAP as *mut c_void),
        ) == 0
        {
            return None;
        }
        let w = bm.bmWidth;
        let h = bm.bmHeight.abs();
        checked_rgba_len(w, h)?;
        Some((w, h))
    }
}

fn read_bitmap_bgra(hbmp: HBITMAP, w: i32, h: i32) -> Option<Vec<u8>> {
    let len = checked_rgba_len(w, h)?;
    unsafe {
        let hdc = HdcGuard(CreateCompatibleDC(None));
        if hdc.0.is_invalid() {
            return None;
        }

        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };

        let mut bgra = vec![0u8; len];
        let lines = GetDIBits(
            hdc.0,
            hbmp,
            0,
            h as u32,
            Some(bgra.as_mut_ptr() as *mut c_void),
            &mut bmi,
            DIB_RGB_COLORS,
        );
        if lines == 0 {
            None
        } else {
            Some(bgra)
        }
    }
}

fn hicon_color_to_png(icon_info: &ICONINFO) -> Option<Vec<u8>> {
    if icon_info.hbmColor.is_invalid() {
        return None;
    }
    let (w, h) = bitmap_dimensions(icon_info.hbmColor)?;
    let mut bgra = read_bitmap_bgra(icon_info.hbmColor, w, h)?;

    let has_alpha = bgra.as_chunks::<4>().0.iter().any(|px| px[3] != 0);
    if !has_alpha {
        let mask_bgra = (!icon_info.hbmMask.is_invalid())
            .then(|| read_bitmap_bgra(icon_info.hbmMask, w, h))
            .flatten();
        if let Some(mask) = mask_bgra {
            for (px, m) in bgra
                .as_chunks_mut::<4>()
                .0
                .iter_mut()
                .zip(mask.as_chunks::<4>().0.iter())
            {
                if m[0] == 0 {
                    px[3] = 255;
                } else {
                    *px = [0, 0, 0, 0];
                }
            }
        } else {
            for px in bgra.as_chunks_mut::<4>().0 {
                px[3] = 255;
            }
        }
    }

    bgra_to_rgba(&mut bgra);
    encode_rgba_png(w as u32, h as u32, &bgra)
}

fn draw_icon_fallback(hicon: HICON, size: i32) -> Option<Vec<u8>> {
    let len = checked_rgba_len(size, size)?;
    unsafe {
        let hdc_mem = HdcGuard(CreateCompatibleDC(None));
        if hdc_mem.0.is_invalid() {
            return None;
        }

        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: size,
                biHeight: -size,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };

        let mut bits: *mut c_void = std::ptr::null_mut();
        let hbmp =
            HbmpGuard(CreateDIBSection(hdc_mem.0, &bmi, DIB_RGB_COLORS, &mut bits, None, 0).ok()?);
        if hbmp.0.is_invalid() || bits.is_null() {
            return None;
        }

        let old = SelectObject(hdc_mem.0, hbmp.0);
        std::ptr::write_bytes(bits as *mut u8, 0, len);

        let _ = DrawIconEx(hdc_mem.0, 0, 0, hicon, size, size, 0, None, DI_NORMAL);
        let _ = GdiFlush();

        let mut rgba = std::slice::from_raw_parts(bits as *const u8, len).to_vec();
        fix_opaque_bgra_alpha(&mut rgba);
        bgra_to_rgba(&mut rgba);

        SelectObject(hdc_mem.0, old);
        drop(hbmp);
        drop(hdc_mem);

        encode_rgba_png(size as u32, size as u32, &rgba)
    }
}

fn hicon_to_png(hicon: HICON, size: i32) -> Option<Vec<u8>> {
    let mut icon_info = ICONINFO::default();
    if unsafe { GetIconInfo(hicon, &mut icon_info) }.is_ok() {
        let _color_guard = HbmpGuard(icon_info.hbmColor);
        let _mask_guard = HbmpGuard(icon_info.hbmMask);
        if let Some(png) = hicon_color_to_png(&icon_info) {
            return Some(png);
        }
    }
    draw_icon_fallback(hicon, size)
}

fn render_attr_icon_sync(name_or_ext: &str, is_dir: bool, size: i32) -> Option<Vec<u8>> {
    unsafe {
        let wide = to_wide(name_or_ext);
        let mut shfi = SHFILEINFOW::default();
        let attrs = if is_dir {
            FILE_ATTRIBUTE_DIRECTORY
        } else {
            FILE_ATTRIBUTE_NORMAL
        };
        let size_flag = if size <= 16 {
            SHGFI_SMALLICON
        } else {
            SHGFI_LARGEICON
        };
        let res = SHGetFileInfoW(
            PCWSTR(wide.as_ptr()),
            attrs,
            Some(&mut shfi),
            std::mem::size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | SHGFI_USEFILEATTRIBUTES | size_flag,
        );
        if res == 0 || shfi.hIcon.is_invalid() {
            return None;
        }
        let png = hicon_to_png(shfi.hIcon, size);
        let _ = DestroyIcon(shfi.hIcon);
        png
    }
}

fn fix_opaque_bgra_alpha(bgra: &mut [u8]) {
    let mut any_alpha = false;
    let mut any_rgb = false;
    for px in bgra.as_chunks::<4>().0 {
        if px[3] != 0 {
            any_alpha = true;
            break;
        }
        if px[0] != 0 || px[1] != 0 || px[2] != 0 {
            any_rgb = true;
        }
    }
    if !any_alpha && any_rgb {
        for px in bgra.as_chunks_mut::<4>().0 {
            px[3] = 255;
        }
    }
}

fn hbitmap_to_png(hbmp: HBITMAP) -> Option<Vec<u8>> {
    let (w, h) = bitmap_dimensions(hbmp)?;
    let mut bgra = read_bitmap_bgra(hbmp, w, h)?;
    fix_opaque_bgra_alpha(&mut bgra);
    bgra_to_rgba(&mut bgra);
    encode_rgba_png(w as u32, h as u32, &bgra)
}

fn render_shell_image_sync(
    path: &str,
    size: i32,
    thumbnail_only: bool,
    cache_only: bool,
) -> Option<Vec<u8>> {
    unsafe {
        let item = create_shell_item(path).ok()?;
        let factory: IShellItemImageFactory = item.cast().ok()?;
        let mut flags = if thumbnail_only {
            SIIGBF_THUMBNAILONLY | SIIGBF_RESIZETOFIT
        } else {
            SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK
        };
        if cache_only {
            flags |= SIIGBF_INCACHEONLY;
        }
        let hbmp = factory.GetImage(SIZE { cx: size, cy: size }, flags).ok()?;

        let _guard = HbmpGuard(hbmp);
        hbitmap_to_png(hbmp)
    }
}

#[cfg(test)]
mod tests {
    use super::{
        bgra_to_rgba, cache_key_in_dir, can_have_unique_thumbnail, checked_rgba_len,
        encode_rgba_png, fix_opaque_bgra_alpha, render_attr_icon_sync, IconCache, MAX_BITMAP_DIM,
    };

    #[test]
    fn unknown_extension_renders_valid_png() {
        let bytes = render_attr_icon_sync("file.unknown_ext_test_12345", false, 20)
            .expect("expected icon PNG bytes for unknown extension");
        assert!(bytes.starts_with(b"\x89PNG\r\n\x1a\n"));
    }

    #[test]
    fn checked_rgba_len_guards_bounds() {
        assert_eq!(checked_rgba_len(16, 16), Some(16 * 16 * 4));
        assert_eq!(
            checked_rgba_len(MAX_BITMAP_DIM, MAX_BITMAP_DIM),
            Some((MAX_BITMAP_DIM as usize) * (MAX_BITMAP_DIM as usize) * 4)
        );
        assert_eq!(checked_rgba_len(0, 16), None);
        assert_eq!(checked_rgba_len(16, -1), None);
        assert_eq!(checked_rgba_len(MAX_BITMAP_DIM + 1, 16), None);
        assert_eq!(checked_rgba_len(16, MAX_BITMAP_DIM + 1), None);
    }

    #[test]
    fn bgra_to_rgba_and_alpha_fix() {
        let mut opaque_no_alpha = [10u8, 20, 30, 0, 0, 0, 0, 0];
        fix_opaque_bgra_alpha(&mut opaque_no_alpha);
        assert_eq!(opaque_no_alpha, [10, 20, 30, 255, 0, 0, 0, 255]);

        let mut all_black = [0u8, 0, 0, 0, 0, 0, 0, 0];
        fix_opaque_bgra_alpha(&mut all_black);
        assert_eq!(all_black, [0, 0, 0, 0, 0, 0, 0, 0]);

        let mut with_alpha = [1u8, 2, 3, 128, 4, 5, 6, 0];
        fix_opaque_bgra_alpha(&mut with_alpha);
        assert_eq!(with_alpha, [1, 2, 3, 128, 4, 5, 6, 0]);

        bgra_to_rgba(&mut with_alpha);
        assert_eq!(with_alpha, [3, 2, 1, 128, 6, 5, 4, 0]);
        let png = encode_rgba_png(2, 1, &with_alpha).expect("valid 2x1 png");
        assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
    }

    #[test]
    fn can_have_unique_thumbnail_cases() {
        assert!(can_have_unique_thumbnail(r"D:\Photos", "", true));
        assert!(!can_have_unique_thumbnail(
            r"\\server\share\Photos",
            "",
            true
        ));

        for ext in [
            "png", "JPG", "mp4", "ts", "pdf", "exe", "docx", "glb", "mp3",
        ] {
            assert!(
                can_have_unique_thumbnail(r"D:\Work\item", ext, false),
                "expected true for {}",
                ext
            );
        }

        for ext in ["7z", "zip", "txt", "tsx", "rs", "json", ""] {
            assert!(
                !can_have_unique_thumbnail(r"D:\Work\item", ext, false),
                "expected false for {}",
                ext
            );
        }
    }

    #[test]
    fn cache_key_in_dir_matches_children_and_ignores_shared_and_siblings() {
        assert!(!cache_key_in_dir("__dir__|16", r"D:\Downloads"));
        assert!(!cache_key_in_dir("__ext__:exe|32", r"D:\Downloads"));
        assert!(!cache_key_in_dir("__ext_thumb__:txt|96", r"D:\Downloads"));

        assert!(cache_key_in_dir(
            r"d:\downloads\app.exe|20|123|456",
            r"D:\Downloads\"
        ));
        assert!(cache_key_in_dir(r"d:\downloads|96|123|0", r"D:\Downloads"));
        assert!(!cache_key_in_dir(
            r"d:\downloads2\app.exe|20|123|456",
            r"D:\Downloads"
        ));
        assert!(cache_key_in_dir(r"c:\app.exe|20|1|2", r"C:\"));
        assert!(!cache_key_in_dir(r"d:\downloads\app.exe|20|123|456", ""));
    }

    #[test]
    fn invalidate_dir_evicts_only_target_directory_entries() {
        let cache = IconCache::new_for_test();
        {
            let mut icons = cache.icons.lock().unwrap();
            icons.put("__dir__|16".into(), vec![1]);
            icons.put("__ext__:exe|32".into(), vec![2]);
            icons.put(r"d:\downloads\setup.exe|20|100|200".into(), vec![3]);
            icons.put(r"d:\other\tool.exe|20|100|200".into(), vec![4]);
        }
        {
            let mut thumbs = cache.thumbs.lock().unwrap();
            thumbs.put("__ext_thumb__:txt|96".into(), vec![5]);
            thumbs.put(r"d:\downloads\setup.exe|96|100|200".into(), vec![6]);
            thumbs.put(r"d:\other\pic.png|96|100|200".into(), vec![7]);
        }

        let evicted = cache.invalidate_dir(r"D:\Downloads");
        assert_eq!(evicted, 2);

        let icons = cache.icons.lock().unwrap();
        assert!(icons.peek("__dir__|16").is_some());
        assert!(icons.peek("__ext__:exe|32").is_some());
        assert!(icons.peek(r"d:\downloads\setup.exe|20|100|200").is_none());
        assert!(icons.peek(r"d:\other\tool.exe|20|100|200").is_some());

        let thumbs = cache.thumbs.lock().unwrap();
        assert!(thumbs.peek("__ext_thumb__:txt|96").is_some());
        assert!(thumbs.peek(r"d:\downloads\setup.exe|96|100|200").is_none());
        assert!(thumbs.peek(r"d:\other\pic.png|96|100|200").is_some());
    }
}
