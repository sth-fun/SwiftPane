use crate::fs_scan::normalize_dir_path;
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{mpsc, Mutex, OnceLock};
use windows::core::PCWSTR;
use windows::Win32::Foundation::FILETIME;
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_APARTMENTTHREADED,
};
use windows::Win32::System::Ole::{OleInitialize, OleUninitialize};
use windows::Win32::UI::Shell::{
    FileOperation, IFileOperation, IShellItem, SHCreateItemFromParsingName, FILEOPERATION_FLAGS,
};

const MAX_IDLE_STA_WORKERS: usize = 4;

type StaJob = Box<dyn FnOnce() + Send + 'static>;

struct StaWorker {
    tx: mpsc::Sender<StaJob>,
}

static STA_POOL: OnceLock<Mutex<Vec<StaWorker>>> = OnceLock::new();

fn sta_pool() -> &'static Mutex<Vec<StaWorker>> {
    STA_POOL.get_or_init(|| Mutex::new(Vec::with_capacity(MAX_IDLE_STA_WORKERS)))
}

fn spawn_sta_worker() -> StaWorker {
    let (tx, rx) = mpsc::channel::<StaJob>();
    std::thread::Builder::new()
        .name("swiftpane-sta".to_string())
        .spawn(move || {
            let _com = ComGuard::init_sta();
            while let Ok(job) = rx.recv() {
                job();
            }
        })
        .expect("failed to spawn STA worker thread");
    StaWorker { tx }
}

pub struct ComGuard {
    should_uninit: bool,
}

impl ComGuard {
    pub fn init_sta() -> Self {
        let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        Self {
            should_uninit: hr.is_ok(),
        }
    }
}

impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.should_uninit {
            unsafe {
                CoUninitialize();
            }
        }
    }
}

pub struct OleGuard {
    should_uninit: bool,
}

impl OleGuard {
    pub fn init() -> Self {
        let hr = unsafe { OleInitialize(None) };
        Self {
            should_uninit: hr.is_ok(),
        }
    }
}

impl Drop for OleGuard {
    fn drop(&mut self) {
        if self.should_uninit {
            unsafe {
                OleUninitialize();
            }
        }
    }
}

pub fn run_sta<T, F>(f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    let (res_tx, res_rx) = mpsc::channel::<Result<Result<T, String>, ()>>();
    let mut job: StaJob = Box::new(move || {
        let outcome = catch_unwind(AssertUnwindSafe(f)).map_err(|_| ());
        let _ = res_tx.send(outcome);
    });

    let mut worker = sta_pool()
        .lock()
        .ok()
        .and_then(|mut pool| pool.pop())
        .unwrap_or_else(spawn_sta_worker);

    if let Err(mpsc::SendError(returned_job)) = worker.tx.send(job) {
        worker = spawn_sta_worker();
        job = returned_job;
        if worker.tx.send(job).is_err() {
            return Err("Failed to dispatch job to STA worker".to_string());
        }
    }

    match res_rx.recv() {
        Ok(Ok(result)) => {
            if let Ok(mut pool) = sta_pool().lock() {
                if pool.len() < MAX_IDLE_STA_WORKERS {
                    pool.push(worker);
                }
            }
            result
        }
        Ok(Err(())) | Err(_) => Err("STA worker thread panicked".to_string()),
    }
}

pub fn run_file_operation<T, F>(
    flags: FILEOPERATION_FLAGS,
    action_label: &'static str,
    queue: F,
) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(&IFileOperation) -> Result<T, String> + Send + 'static,
{
    run_sta(move || unsafe {
        let op: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)
            .map_err(|e| format!("IFileOperation init failed: {}", e.message()))?;
        let _ = op.SetOperationFlags(flags);
        let output = queue(&op)?;
        op.PerformOperations()
            .map_err(|e| format!("{} failed: {}", action_label, e.message()))?;
        Ok(output)
    })
}

pub fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

pub fn wide_to_string(buf: &[u16]) -> String {
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    OsString::from_wide(&buf[..end])
        .to_string_lossy()
        .into_owned()
}

pub fn utf16_bytes_to_string(bytes: &[u8]) -> String {
    let u16s: Vec<u16> = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|chunk| u16::from_le_bytes(*chunk))
        .collect();
    wide_to_string(&u16s)
}

pub fn filetime_i64_to_unix_ms(ft: i64) -> i64 {
    if ft <= 0 {
        return 0;
    }
    ft.saturating_sub(116_444_736_000_000_000) / 10_000
}

pub(crate) const FILE_ATTRIBUTE_OFFLINE_FLAG: u32 = 0x0000_1000;
pub(crate) const FILE_ATTRIBUTE_RECALL_ON_OPEN_FLAG: u32 = 0x0004_0000;
pub(crate) const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS_FLAG: u32 = 0x0040_0000;

pub(crate) fn is_cloud_placeholder_attrs(attrs: u32) -> bool {
    (attrs
        & (FILE_ATTRIBUTE_OFFLINE_FLAG
            | FILE_ATTRIBUTE_RECALL_ON_OPEN_FLAG
            | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS_FLAG))
        != 0
}

pub(crate) fn is_invalid_win_filename_char(c: char) -> bool {
    c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
}

pub(crate) fn is_reserved_dos_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim_end_matches(' ');
    let upper = stem.to_ascii_uppercase();
    matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

pub fn filetime_to_unix_ms(ft: FILETIME) -> i64 {
    let ticks = ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64);
    filetime_i64_to_unix_ms(ticks as i64)
}

pub unsafe fn create_shell_item(path: &str) -> Result<IShellItem, String> {
    let norm = normalize_dir_path(path);
    let wide = to_wide(&norm);
    SHCreateItemFromParsingName::<_, _, IShellItem>(PCWSTR(wide.as_ptr()), None)
        .map_err(|e| format!("Invalid path '{}': {}", path, e.message()))
}

#[cfg(test)]
mod tests {
    use super::{
        filetime_i64_to_unix_ms, filetime_to_unix_ms, is_cloud_placeholder_attrs, run_sta, to_wide,
        utf16_bytes_to_string, wide_to_string, FILE_ATTRIBUTE_OFFLINE_FLAG,
        FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS_FLAG, FILE_ATTRIBUTE_RECALL_ON_OPEN_FLAG,
    };
    use windows::Win32::Foundation::FILETIME;

    #[test]
    fn wide_string_helpers_roundtrip_and_nul_truncate() {
        let wide = to_wide("你好 SwiftPane");
        assert_eq!(wide.last().copied(), Some(0));
        assert_eq!(wide_to_string(&wide), "你好 SwiftPane");
        assert_eq!(wide_to_string(&['a' as u16, 0, 'b' as u16]), "a");

        let mut le_bytes = Vec::new();
        for u in "文档".encode_utf16() {
            le_bytes.extend_from_slice(&u.to_le_bytes());
        }
        le_bytes.extend_from_slice(&0u16.to_le_bytes());
        le_bytes.extend_from_slice(b"extra");
        // Slice cleanly includes LE bytes ending with NUL and ignores odd trailing byte.
        assert_eq!(utf16_bytes_to_string(&le_bytes), "文档");
        assert_eq!(utf16_bytes_to_string(&[b'X', 0, 0xFF]), "X");
    }

    #[test]
    fn filetime_conversion_cases() {
        assert_eq!(filetime_i64_to_unix_ms(0), 0);
        assert_eq!(filetime_i64_to_unix_ms(-10), 0);
        // 1970-01-01T00:00:00Z in Win32 FILETIME ticks
        let unix_epoch_ticks = 116_444_736_000_000_000i64;
        assert_eq!(filetime_i64_to_unix_ms(unix_epoch_ticks), 0);

        let one_day_ticks = (unix_epoch_ticks + 86_400 * 10_000_000) as u64;
        let ft = FILETIME {
            dwLowDateTime: one_day_ticks as u32,
            dwHighDateTime: (one_day_ticks >> 32) as u32,
        };
        assert_eq!(filetime_to_unix_ms(ft), 86_400_000);
    }

    #[test]
    fn cloud_placeholder_attrs_cases() {
        assert!(!is_cloud_placeholder_attrs(0));
        assert!(!is_cloud_placeholder_attrs(0x20)); // ARCHIVE
        assert!(is_cloud_placeholder_attrs(FILE_ATTRIBUTE_OFFLINE_FLAG));
        assert!(is_cloud_placeholder_attrs(
            FILE_ATTRIBUTE_RECALL_ON_OPEN_FLAG
        ));
        assert!(is_cloud_placeholder_attrs(
            FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS_FLAG
        ));
    }

    #[test]
    fn run_sta_handles_sequential_and_error_results() {
        for i in 0..8 {
            let res = run_sta(move || Ok::<usize, String>(i * 2));
            assert_eq!(res.expect("STA ok"), i * 2);
        }

        let err = run_sta(|| Err::<(), String>("boom".to_string()));
        assert_eq!(err.expect_err("STA err"), "boom");
    }

    #[test]
    fn run_sta_expands_concurrently_beyond_pool_limit() {
        std::thread::scope(|scope| {
            let handles: Vec<_> = (0..6)
                .map(|idx| {
                    scope.spawn(move || {
                        run_sta(move || {
                            std::thread::sleep(std::time::Duration::from_millis(15));
                            Ok::<usize, String>(idx + 1)
                        })
                    })
                })
                .collect();

            for (idx, handle) in handles.into_iter().enumerate() {
                assert_eq!(handle.join().unwrap().unwrap(), idx + 1);
            }
        });
    }
}
