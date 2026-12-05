use crate::models::{DirectoryListing, PreviewData, ProviderCapabilities, ProviderInfo};
use crate::plugins::job_object::{create_kill_on_close_job, JobObjectGuard, CREATE_NO_WINDOW};
use crate::vfs::{parse_uri_scheme, DirectoryProvider};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, BufWriter, Read, Write};
use std::os::windows::io::AsRawHandle;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use windows::Win32::Foundation::HANDLE;

const DEFAULT_RPC_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_RPC_RESPONSE_BYTES: usize = 4 * 1024 * 1024;

struct RpcProcessState {
    child: Option<Child>,
    job: Option<JobObjectGuard>,
    stdin: Option<BufWriter<ChildStdin>>,
    line_rx: Option<Receiver<Result<String, String>>>,
    next_id: u64,
}

impl Default for RpcProcessState {
    fn default() -> Self {
        Self {
            child: None,
            job: None,
            stdin: None,
            line_rx: None,
            next_id: 1,
        }
    }
}

pub struct JsonRpcVfsProvider {
    plugin_id: String,
    info: ProviderInfo,
    executable_path: PathBuf,
    working_dir: PathBuf,
    settings_json: String,
    rpc_timeout: Duration,
    state: Mutex<RpcProcessState>,
}

fn read_bounded_line<R: BufRead>(
    reader: &mut R,
    max_bytes: usize,
) -> Result<Option<String>, String> {
    let mut bytes = Vec::new();
    let mut chunk_reader = reader.take((max_bytes + 1) as u64);
    let read_count = chunk_reader
        .read_until(b'\n', &mut bytes)
        .map_err(|e| format!("Failed reading VFS response: {}", e))?;
    if read_count == 0 {
        return Ok(None);
    }
    if bytes.len() > max_bytes {
        return Err(format!(
            "VFS plugin JSON-RPC response exceeded {} bytes limit",
            max_bytes
        ));
    }
    while matches!(bytes.last(), Some(b'\n' | b'\r')) {
        bytes.pop();
    }
    String::from_utf8(bytes)
        .map(Some)
        .map_err(|_| "VFS plugin emitted invalid UTF-8 JSON-RPC line".to_string())
}

fn spawn_stdout_line_reader(stdout: ChildStdout) -> Receiver<Result<String, String>> {
    let (tx, rx) = mpsc::channel();
    let _ = thread::Builder::new()
        .name("swiftpane-vfs-rpc".to_string())
        .spawn(move || {
            let mut reader = BufReader::new(stdout);
            loop {
                match read_bounded_line(&mut reader, MAX_RPC_RESPONSE_BYTES) {
                    Ok(Some(line)) => {
                        if line.trim().is_empty() {
                            continue;
                        }
                        if tx.send(Ok(line)).is_err() {
                            break;
                        }
                    }
                    Ok(None) => {
                        let _ = tx.send(Err("VFS plugin process closed stdout".to_string()));
                        break;
                    }
                    Err(err) => {
                        let _ = tx.send(Err(err));
                        break;
                    }
                }
            }
        });
    rx
}

impl JsonRpcVfsProvider {
    pub fn new(
        plugin_id: String,
        schemes: Vec<String>,
        display_name: String,
        capabilities: ProviderCapabilities,
        executable_path: PathBuf,
        working_dir: PathBuf,
        settings_json: String,
    ) -> Self {
        let normalized_schemes = schemes
            .into_iter()
            .map(|s| s.trim().to_ascii_lowercase())
            .collect();
        Self {
            plugin_id: plugin_id.clone(),
            info: ProviderInfo {
                id: format!("plugin.{}", plugin_id),
                schemes: normalized_schemes,
                display_name,
                is_builtin: false,
                capabilities,
            },
            executable_path,
            working_dir,
            settings_json,
            rpc_timeout: DEFAULT_RPC_TIMEOUT,
            state: Mutex::new(RpcProcessState::default()),
        }
    }

    #[cfg(test)]
    fn with_timeout(mut self, timeout: Duration) -> Self {
        self.rpc_timeout = timeout;
        self
    }

    fn reset_process_locked(state: &mut RpcProcessState) {
        state.stdin = None;
        state.line_rx = None;
        if let Some(job) = state.job.take() {
            job.terminate();
            drop(job);
        }
        if let Some(mut child) = state.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn ensure_started_locked(&self, state: &mut RpcProcessState) -> Result<(), String> {
        let needs_spawn = match state.child.as_mut() {
            None => true,
            Some(child) => match child.try_wait() {
                Ok(None) => false,
                Ok(Some(_)) | Err(_) => true,
            },
        };

        if !needs_spawn && state.stdin.is_some() && state.line_rx.is_some() {
            return Ok(());
        }

        Self::reset_process_locked(state);

        let job = create_kill_on_close_job()?;
        let mut cmd = Command::new(&self.executable_path);
        cmd.creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .env("SWIFTPANE_PLUGIN_ID", &self.plugin_id)
            .env("SWIFTPANE_PLUGIN_SETTINGS", &self.settings_json);

        if self.working_dir.is_dir() {
            cmd.current_dir(&self.working_dir);
        }

        let mut child = cmd.spawn().map_err(|e| {
            format!(
                "Failed to launch VFS plugin '{}': {}",
                self.executable_path.display(),
                e
            )
        })?;

        let proc_handle = HANDLE(child.as_raw_handle());
        if let Err(err) = job.assign_process(proc_handle) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(err);
        }

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Failed to capture VFS plugin stdin".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Failed to capture VFS plugin stdout".to_string())?;

        state.stdin = Some(BufWriter::new(stdin));
        state.line_rx = Some(spawn_stdout_line_reader(stdout));
        state.job = Some(job);
        state.child = Some(child);
        Ok(())
    }

    pub fn call_rpc(&self, method: &str, params: Value) -> Result<Value, String> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| "VFS plugin lock poisoned".to_string())?;
        self.ensure_started_locked(&mut state)?;

        let req_id = state.next_id;
        state.next_id += 1;

        let payload = json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "method": method,
            "params": params,
        });
        let encoded = serde_json::to_string(&payload)
            .map_err(|e| format!("Failed to encode JSON-RPC request: {}", e))?;

        let write_res = (|| -> Result<(), String> {
            let stdin = state
                .stdin
                .as_mut()
                .ok_or_else(|| "VFS plugin stdin unavailable".to_string())?;
            stdin
                .write_all(encoded.as_bytes())
                .and_then(|_| stdin.write_all(b"\n"))
                .and_then(|_| stdin.flush())
                .map_err(|e| format!("Failed writing to VFS plugin '{}': {}", method, e))
        })();

        if let Err(err) = write_res {
            Self::reset_process_locked(&mut state);
            return Err(err);
        }

        let response_line = match state
            .line_rx
            .as_ref()
            .ok_or_else(|| "VFS plugin stdout unavailable".to_string())?
            .recv_timeout(self.rpc_timeout)
        {
            Ok(Ok(line)) => line,
            Ok(Err(err)) => {
                Self::reset_process_locked(&mut state);
                return Err(err);
            }
            Err(RecvTimeoutError::Timeout) => {
                Self::reset_process_locked(&mut state);
                return Err(format!(
                    "VFS plugin '{}' timed out calling '{}'",
                    self.plugin_id, method
                ));
            }
            Err(RecvTimeoutError::Disconnected) => {
                Self::reset_process_locked(&mut state);
                return Err(format!(
                    "VFS plugin '{}' disconnected during '{}'",
                    self.plugin_id, method
                ));
            }
        };

        let parsed: Value = serde_json::from_str(&response_line)
            .map_err(|e| format!("Invalid JSON-RPC response from VFS plugin: {}", e))?;

        if let Some(err_obj) = parsed.get("error").filter(|v| !v.is_null()) {
            let msg = err_obj
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("VFS plugin returned an error");
            return Err(msg.to_string());
        }

        let resp_id = parsed.get("id").and_then(Value::as_u64);
        if resp_id != Some(req_id) {
            Self::reset_process_locked(&mut state);
            return Err(format!(
                "VFS plugin '{}' returned mismatched JSON-RPC id (expected {}, got {:?})",
                self.plugin_id, req_id, resp_id
            ));
        }

        Ok(parsed.get("result").cloned().unwrap_or(Value::Null))
    }

    fn require_cap(&self, enabled: bool, op: &str) -> Result<(), String> {
        if enabled {
            Ok(())
        } else {
            Err(format!(
                "Operation '{}' is not enabled by VFS provider '{}'",
                op, self.info.id
            ))
        }
    }
}

impl Drop for JsonRpcVfsProvider {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.state.lock() {
            Self::reset_process_locked(&mut guard);
        }
    }
}

impl DirectoryProvider for JsonRpcVfsProvider {
    fn info(&self) -> ProviderInfo {
        self.info.clone()
    }

    fn handles(&self, path: &str) -> bool {
        let Some(scheme) = parse_uri_scheme(path) else {
            return false;
        };
        self.info
            .schemes
            .iter()
            .any(|s| s.eq_ignore_ascii_case(&scheme))
    }

    fn normalize_path(&self, raw: &str) -> String {
        let trimmed = raw.trim().replace('\\', "/");
        if let Some(sep) = trimmed.find("://") {
            let prefix = trimmed[..sep].to_ascii_lowercase();
            let rest = &trimmed[sep + 3..];
            let rest_trimmed = rest.trim_end_matches('/');
            if rest_trimmed.is_empty() {
                return format!("{}:///", prefix);
            }
            return format!("{}://{}", prefix, rest_trimmed);
        }
        trimmed
    }

    fn list_dir(
        &self,
        path: &str,
        show_hidden: bool,
        dirs_only: bool,
    ) -> Result<DirectoryListing, String> {
        self.require_cap(self.info.capabilities.list, "list_dir")?;
        let val = self.call_rpc(
            "vfs/listDir",
            json!({
                "path": path,
                "showHidden": show_hidden,
                "dirsOnly": dirs_only,
            }),
        )?;
        serde_json::from_value(val).map_err(|e| {
            format!(
                "Invalid vfs/listDir result from '{}': {}",
                self.plugin_id, e
            )
        })
    }

    fn create_folder(&self, parent: &str, name: &str) -> Result<String, String> {
        self.require_cap(self.info.capabilities.write, "create_folder")?;
        let val = self.call_rpc(
            "vfs/createFolder",
            json!({ "parent": parent, "name": name }),
        )?;
        Ok(val
            .as_str()
            .or_else(|| val.get("path").and_then(Value::as_str))
            .unwrap_or_default()
            .to_string())
    }

    fn create_file(&self, parent: &str, name: &str) -> Result<String, String> {
        self.require_cap(self.info.capabilities.write, "create_file")?;
        let val = self.call_rpc("vfs/createFile", json!({ "parent": parent, "name": name }))?;
        Ok(val
            .as_str()
            .or_else(|| val.get("path").and_then(Value::as_str))
            .unwrap_or_default()
            .to_string())
    }

    fn rename_item(&self, path: &str, new_name: &str) -> Result<(), String> {
        self.require_cap(self.info.capabilities.rename, "rename_item")?;
        let _ = self.call_rpc(
            "vfs/renameItem",
            json!({ "path": path, "newName": new_name }),
        )?;
        Ok(())
    }

    fn delete_items(&self, paths: &[String], permanent: bool) -> Result<(), String> {
        let allowed = if permanent {
            self.info.capabilities.delete
        } else {
            self.info.capabilities.trash || self.info.capabilities.delete
        };
        self.require_cap(allowed, "delete_items")?;
        let _ = self.call_rpc(
            "vfs/deleteItems",
            json!({ "paths": paths, "permanent": permanent }),
        )?;
        Ok(())
    }

    fn copy_items(&self, sources: &[String], dest_dir: &str) -> Result<(), String> {
        self.require_cap(self.info.capabilities.write, "copy_items")?;
        let _ = self.call_rpc(
            "vfs/copyItems",
            json!({ "sources": sources, "destDir": dest_dir }),
        )?;
        Ok(())
    }

    fn move_items(&self, sources: &[String], dest_dir: &str) -> Result<(), String> {
        self.require_cap(self.info.capabilities.write, "move_items")?;
        let _ = self.call_rpc(
            "vfs/moveItems",
            json!({ "sources": sources, "destDir": dest_dir }),
        )?;
        Ok(())
    }

    fn copy_out(&self, source: &str, local_dest_dir: &Path) -> Result<PathBuf, String> {
        self.require_cap(self.info.capabilities.read_file, "copy_out")?;
        let val = self.call_rpc(
            "vfs/copyOut",
            json!({
                "source": source,
                "localDestDir": local_dest_dir.to_string_lossy().as_ref(),
            }),
        )?;
        let out_str = val
            .as_str()
            .or_else(|| val.get("path").and_then(Value::as_str))
            .ok_or_else(|| {
                format!(
                    "Invalid vfs/copyOut result from '{}': missing output path",
                    self.plugin_id
                )
            })?;
        let out_path = PathBuf::from(out_str);
        let canon_dest = local_dest_dir.canonicalize().map_err(|e| {
            format!(
                "Failed resolving destination '{}': {}",
                local_dest_dir.display(),
                e
            )
        })?;
        let canon_out = out_path.canonicalize().map_err(|e| {
            format!(
                "VFS plugin '{}' copyOut output '{}' does not exist: {}",
                self.plugin_id,
                out_path.display(),
                e
            )
        })?;
        if !canon_out.starts_with(&canon_dest) || canon_out == canon_dest {
            return Err(format!(
                "VFS plugin '{}' returned unsafe copyOut path outside destination directory",
                self.plugin_id
            ));
        }
        Ok(canon_out)
    }

    fn copy_in(&self, local_source: &Path, dest_dir: &str) -> Result<(), String> {
        self.require_cap(self.info.capabilities.write, "copy_in")?;
        let _ = self.call_rpc(
            "vfs/copyIn",
            json!({
                "localSource": local_source.to_string_lossy().as_ref(),
                "destDir": dest_dir,
            }),
        )?;
        Ok(())
    }

    fn read_preview(&self, path: &str) -> Result<PreviewData, String> {
        self.require_cap(self.info.capabilities.read_file, "read_preview")?;
        let val = self.call_rpc("vfs/readPreview", json!({ "path": path }))?;
        serde_json::from_value(val).map_err(|e| {
            format!(
                "Invalid vfs/readPreview result from '{}': {}",
                self.plugin_id, e
            )
        })
    }
}

#[cfg(test)]
mod tests {
    use super::JsonRpcVfsProvider;
    use crate::models::ProviderCapabilities;
    use crate::vfs::DirectoryProvider;
    use std::fs;
    use std::path::PathBuf;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    fn make_temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("swiftpane_vfs_rpc_{}_{}", tag, nanos));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn json_rpc_vfs_provider_handles_paths_and_lists_via_subprocess() {
        let dir = make_temp_dir("list");
        let script = dir.join("vfs_mock.cmd");
        fs::write(
            &script,
            "@echo off\r\nset /p line=\r\necho {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"path\":\"mock://root\",\"entries\":[{\"name\":\"readme.txt\",\"path\":\"mock://root/readme.txt\",\"isDir\":false,\"isHidden\":false,\"isSystem\":false,\"size\":12,\"createdMs\":0,\"modifiedMs\":0,\"accessedMs\":0,\"extension\":\"txt\",\"fileType\":\"TXT File\",\"attributes\":0,\"syncStatus\":\"\"}],\"totalCount\":1,\"totalSize\":12}}\r\n",
        )
        .unwrap();

        let provider = JsonRpcVfsProvider::new(
            "com.example.mockvfs".to_string(),
            vec!["mock".to_string()],
            "Mock VFS".to_string(),
            ProviderCapabilities {
                list: true,
                ..Default::default()
            },
            script,
            dir.clone(),
            "{}".to_string(),
        )
        .with_timeout(Duration::from_secs(5));

        assert!(provider.handles("mock://root/sub"));
        assert!(!provider.handles("C:\\Windows"));
        assert_eq!(
            provider.normalize_path("MOCK://server\\dir\\"),
            "mock://server/dir"
        );

        let listing = provider.list_dir("mock://root", false, false).unwrap();
        assert_eq!(listing.total_count, 1);
        assert_eq!(listing.entries[0].name, "readme.txt");

        // Disabled capability must fail before RPC
        assert!(provider.create_folder("mock://root", "newdir").is_err());

        drop(provider);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn json_rpc_vfs_provider_times_out_and_recovers() {
        let dir = make_temp_dir("timeout");
        let script = dir.join("hang.cmd");
        fs::write(
            &script,
            "@echo off\r\nset /p line=\r\nping -n 5 127.0.0.1 > nul\r\n",
        )
        .unwrap();

        let provider = JsonRpcVfsProvider::new(
            "com.example.slowvfs".to_string(),
            vec!["slow".to_string()],
            "Slow VFS".to_string(),
            ProviderCapabilities {
                list: true,
                ..Default::default()
            },
            script,
            dir.clone(),
            "{}".to_string(),
        )
        .with_timeout(Duration::from_millis(150));

        let err = provider.list_dir("slow:///", false, false).unwrap_err();
        assert!(err.contains("timed out") || err.contains("closed stdout"));

        drop(provider);
        let _ = fs::remove_dir_all(&dir);
    }
}
