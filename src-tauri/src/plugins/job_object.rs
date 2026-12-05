use crate::plugins::manifest::{
    PluginExecResult, DEFAULT_ACTION_TIMEOUT_MS, MAX_ACTION_TIMEOUT_MS, MIN_ACTION_TIMEOUT_MS,
};
use std::ffi::c_void;
use std::io::Read;
use std::os::windows::io::AsRawHandle;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};

pub(crate) const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const MAX_PLUGIN_OUTPUT_BYTES: usize = 256 * 1024;

pub(crate) struct JobObjectGuard(HANDLE);

unsafe impl Send for JobObjectGuard {}
unsafe impl Sync for JobObjectGuard {}

impl JobObjectGuard {
    pub(crate) fn assign_process(&self, proc_handle: HANDLE) -> Result<(), String> {
        unsafe {
            AssignProcessToJobObject(self.0, proc_handle)
                .map_err(|e| format!("AssignProcessToJobObject failed: {}", e.message()))
        }
    }

    pub(crate) fn terminate(&self) {
        unsafe {
            let _ = TerminateJobObject(self.0, 1);
        }
    }
}

impl Drop for JobObjectGuard {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

pub(crate) fn create_kill_on_close_job() -> Result<JobObjectGuard, String> {
    unsafe {
        let handle = CreateJobObjectW(None, PCWSTR::null())
            .map_err(|e| format!("CreateJobObjectW failed: {}", e.message()))?;
        let guard = JobObjectGuard(handle);

        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

        SetInformationJobObject(
            guard.0,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
        .map_err(|e| format!("SetInformationJobObject failed: {}", e.message()))?;

        Ok(guard)
    }
}

fn spawn_bounded_reader<R: Read + Send + 'static>(
    reader: Option<R>,
    max_bytes: usize,
) -> JoinHandle<Vec<u8>> {
    thread::spawn(move || {
        let Some(mut r) = reader else {
            return Vec::new();
        };
        let mut out = Vec::new();
        let mut buf = [0u8; 4096];
        loop {
            match r.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if out.len() < max_bytes {
                        let remaining = max_bytes - out.len();
                        let take = n.min(remaining);
                        out.extend_from_slice(&buf[..take]);
                    }
                }
            }
        }
        out
    })
}

pub fn spawn_detached_command(
    program: &str,
    args: &[String],
    cwd: Option<&str>,
) -> Result<PluginExecResult, String> {
    let trimmed_program = program.trim();
    if trimmed_program.is_empty() {
        return Err("Command program cannot be empty".to_string());
    }
    let mut cmd = Command::new(trimmed_program);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    if let Some(dir) = cwd.map(str::trim).filter(|s| !s.is_empty()) {
        if Path::new(dir).is_dir() {
            cmd.current_dir(dir);
        }
    }

    cmd.spawn()
        .map_err(|e| format!("Failed to start '{}': {}", trimmed_program, e))?;

    Ok(PluginExecResult {
        exit_code: None,
        stdout: String::new(),
        stderr: String::new(),
        timed_out: false,
    })
}

pub fn run_command_in_job(
    program: &str,
    args: &[String],
    cwd: Option<&str>,
    timeout_ms: Option<u64>,
) -> Result<PluginExecResult, String> {
    let trimmed_program = program.trim();
    if trimmed_program.is_empty() {
        return Err("Command program cannot be empty".to_string());
    }
    let clamped_ms = timeout_ms
        .unwrap_or(DEFAULT_ACTION_TIMEOUT_MS)
        .clamp(MIN_ACTION_TIMEOUT_MS, MAX_ACTION_TIMEOUT_MS);
    let timeout = Duration::from_millis(clamped_ms);

    let job = create_kill_on_close_job()?;

    let mut cmd = Command::new(trimmed_program);
    cmd.args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if let Some(dir) = cwd.map(str::trim).filter(|s| !s.is_empty()) {
        if Path::new(dir).is_dir() {
            cmd.current_dir(dir);
        }
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to start '{}': {}", trimmed_program, e))?;

    let proc_handle = HANDLE(child.as_raw_handle());
    if let Err(e) = unsafe { AssignProcessToJobObject(job.0, proc_handle) } {
        let _ = child.kill();
        let _ = child.wait();
        return Err(format!("AssignProcessToJobObject failed: {}", e.message()));
    }

    let stdout_handle = spawn_bounded_reader(child.stdout.take(), MAX_PLUGIN_OUTPUT_BYTES);
    let stderr_handle = spawn_bounded_reader(child.stderr.take(), MAX_PLUGIN_OUTPUT_BYTES);

    let deadline = Instant::now() + timeout;
    let mut timed_out = false;
    let mut exit_code: Option<i32> = None;

    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                exit_code = status.code();
                break;
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    timed_out = true;
                    unsafe {
                        let _ = TerminateJobObject(job.0, 1);
                    }
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
                thread::sleep(Duration::from_millis(20));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("Failed while waiting for command: {}", e));
            }
        }
    }

    let stdout_bytes = stdout_handle.join().unwrap_or_default();
    let stderr_bytes = stderr_handle.join().unwrap_or_default();

    Ok(PluginExecResult {
        exit_code,
        stdout: String::from_utf8_lossy(&stdout_bytes).into_owned(),
        stderr: String::from_utf8_lossy(&stderr_bytes).into_owned(),
        timed_out,
    })
}
