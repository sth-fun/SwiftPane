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
    OsString::from_wide(&buf[..end]).to_string_lossy().into_owned()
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
    use super::run_sta;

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
