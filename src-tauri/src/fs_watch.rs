use crate::fs_scan::normalize_dir_path;
use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FsChangePayload {
    pub pane_ids: Vec<String>,
    pub path: String,
}

enum WatchMsg {
    Event,
    Stop(Option<mpsc::SyncSender<()>>),
}

struct DirWatcherEntry {
    session_id: u64,
    panes: HashSet<String>,
    stop_tx: mpsc::Sender<WatchMsg>,
}

#[derive(Default)]
struct WatchState {
    next_session_id: u64,
    pane_to_dir: HashMap<String, String>,
    dir_watchers: HashMap<String, DirWatcherEntry>,
}

#[derive(Clone, Default)]
pub struct WatchManager {
    state: Arc<Mutex<WatchState>>,
}

fn normalize_watch_key(path: &str) -> String {
    path.trim()
        .trim_end_matches(['\\', '/'])
        .replace('/', "\\")
        .to_ascii_lowercase()
}

fn dir_matches_prefix(dir_key: &str, prefix_key: &str) -> bool {
    if prefix_key.is_empty() {
        return false;
    }
    if dir_key == prefix_key {
        return true;
    }
    let sub_prefix = format!("{}\\", prefix_key);
    dir_key.starts_with(&sub_prefix)
}

impl WatchManager {
    fn remove_pane_locked(guard: &mut WatchState, pane_id: &str) {
        if let Some(prev_key) = guard.pane_to_dir.remove(pane_id) {
            if let Some(entry) = guard.dir_watchers.get_mut(&prev_key) {
                entry.panes.remove(pane_id);
                if entry.panes.is_empty() {
                    if let Some(removed) = guard.dir_watchers.remove(&prev_key) {
                        let _ = removed.stop_tx.send(WatchMsg::Stop(None));
                    }
                }
            }
        }
    }

    pub fn watch(&self, app: AppHandle, pane_id: String, path: String) {
        if path.is_empty()
            || path.starts_with("swiftpane://")
            || !crate::vfs::registry::ProviderRegistry::global()
                .capabilities_for(&path)
                .watch
        {
            self.unwatch(&pane_id);
            return;
        }
        let clean_path = crate::vfs::registry::ProviderRegistry::global()
            .resolve(&path)
            .map(|provider| provider.normalize_path(&path))
            .unwrap_or_else(|_| normalize_dir_path(&path));
        let dir_key = normalize_watch_key(&clean_path);
        if clean_path.is_empty() || dir_key.is_empty() {
            self.unwatch(&pane_id);
            return;
        }

        let session_and_rx = {
            let Ok(mut guard) = self.state.lock() else {
                return;
            };

            if guard.pane_to_dir.get(&pane_id) == Some(&dir_key)
                && guard.dir_watchers.contains_key(&dir_key)
            {
                return;
            }

            Self::remove_pane_locked(&mut guard, &pane_id);
            guard.pane_to_dir.insert(pane_id.clone(), dir_key.clone());

            if let Some(existing) = guard.dir_watchers.get_mut(&dir_key) {
                existing.panes.insert(pane_id);
                None
            } else {
                guard.next_session_id += 1;
                let session_id = guard.next_session_id;
                let (msg_tx, msg_rx) = mpsc::channel::<WatchMsg>();
                let mut panes = HashSet::new();
                panes.insert(pane_id);
                guard.dir_watchers.insert(
                    dir_key.clone(),
                    DirWatcherEntry {
                        session_id,
                        panes,
                        stop_tx: msg_tx.clone(),
                    },
                );
                Some((session_id, msg_tx, msg_rx))
            }
        };

        let Some((session_id, msg_tx, msg_rx)) = session_and_rx else {
            return;
        };

        let state_arc = Arc::clone(&self.state);
        let dir_key_clone = dir_key;
        let path_clone = clean_path;

        // Check is_dir() and initialize watcher strictly on background thread so sleeping HDD/WSL never blocks UI/IPC
        std::thread::spawn(move || {
            let cleanup_session = || {
                if let Ok(mut guard) = state_arc.lock() {
                    if guard
                        .dir_watchers
                        .get(&dir_key_clone)
                        .is_some_and(|e| e.session_id == session_id)
                    {
                        guard.dir_watchers.remove(&dir_key_clone);
                        guard.pane_to_dir.retain(|_, v| v != &dir_key_clone);
                    }
                }
            };

            let mut stop_ack: Option<mpsc::SyncSender<()>> = None;
            let mut stopped = false;
            while let Ok(msg) = msg_rx.try_recv() {
                if let WatchMsg::Stop(ack) = msg {
                    stop_ack = ack;
                    stopped = true;
                    break;
                }
            }
            if stopped || !Path::new(&path_clone).is_dir() {
                if let Some(tx) = stop_ack {
                    let _ = tx.send(());
                }
                cleanup_session();
                return;
            }

            let ev_tx = msg_tx;
            let mut watcher = match RecommendedWatcher::new(
                move |res: notify::Result<Event>| {
                    if res.is_ok() {
                        let _ = ev_tx.send(WatchMsg::Event);
                    }
                },
                Config::default(),
            ) {
                Ok(w) => w,
                Err(_) => {
                    cleanup_session();
                    return;
                }
            };

            if watcher
                .watch(Path::new(&path_clone), RecursiveMode::NonRecursive)
                .is_err()
            {
                drop(watcher);
                cleanup_session();
                return;
            }

            let mut first_dirty: Option<Instant> = None;
            let mut last_dirty: Option<Instant> = None;
            let debounce = Duration::from_millis(140);
            let max_wait = Duration::from_millis(500);

            loop {
                let msg_res = match (first_dirty, last_dirty) {
                    (Some(first), Some(last)) => {
                        let deb_rem = debounce.saturating_sub(last.elapsed());
                        let max_rem = max_wait.saturating_sub(first.elapsed());
                        let wait = deb_rem.min(max_rem);
                        if wait.is_zero() {
                            Err(mpsc::RecvTimeoutError::Timeout)
                        } else {
                            msg_rx.recv_timeout(wait)
                        }
                    }
                    _ => msg_rx
                        .recv()
                        .map_err(|_| mpsc::RecvTimeoutError::Disconnected),
                };

                match msg_res {
                    Ok(WatchMsg::Event) => {
                        let now = Instant::now();
                        if first_dirty.is_none() {
                            first_dirty = Some(now);
                        }
                        last_dirty = Some(now);
                    }
                    Ok(WatchMsg::Stop(ack)) => {
                        drop(watcher);
                        if let Some(tx) = ack {
                            let _ = tx.send(());
                        }
                        break;
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        first_dirty = None;
                        last_dirty = None;
                        let pane_ids: Vec<String> = state_arc
                            .lock()
                            .ok()
                            .and_then(|guard| {
                                guard
                                    .dir_watchers
                                    .get(&dir_key_clone)
                                    .filter(|e| e.session_id == session_id)
                                    .map(|e| e.panes.iter().cloned().collect())
                            })
                            .unwrap_or_default();
                        if !pane_ids.is_empty() {
                            crate::icons::IconCache::global().invalidate_dir(&path_clone);
                            let _ = app.emit(
                                "fs:changed",
                                FsChangePayload {
                                    pane_ids,
                                    path: path_clone.clone(),
                                },
                            );
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
            }
            cleanup_session();
        });
    }

    pub fn unwatch(&self, pane_id: &str) {
        if let Ok(mut guard) = self.state.lock() {
            Self::remove_pane_locked(&mut guard, pane_id);
        }
    }

    pub fn unwatch_prefix(&self, drive_root: &str) -> bool {
        let prefix = normalize_watch_key(drive_root);
        if prefix.is_empty() {
            return false;
        }
        let mut removed_any = false;
        let mut ack_rxs = Vec::new();
        if let Ok(mut guard) = self.state.lock() {
            let matching_dirs: Vec<String> = guard
                .dir_watchers
                .keys()
                .filter(|dir_key| dir_matches_prefix(dir_key, &prefix))
                .cloned()
                .collect();
            for dir_key in &matching_dirs {
                if let Some(entry) = guard.dir_watchers.remove(dir_key) {
                    for pane_id in entry.panes {
                        guard.pane_to_dir.remove(&pane_id);
                    }
                    let (ack_tx, ack_rx) = mpsc::sync_channel::<()>(1);
                    if entry.stop_tx.send(WatchMsg::Stop(Some(ack_tx))).is_ok() {
                        ack_rxs.push(ack_rx);
                    }
                    removed_any = true;
                }
            }
        }
        let deadline = Instant::now() + Duration::from_millis(250);
        for ack_rx in ack_rxs {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                break;
            }
            let _ = ack_rx.recv_timeout(remaining);
        }
        removed_any
    }
}

#[tauri::command]
pub async fn watch_directory(
    app: AppHandle,
    state: tauri::State<'_, WatchManager>,
    pane_id: String,
    path: String,
) -> Result<(), String> {
    if path.starts_with("swiftpane://")
        || path.is_empty()
        || !crate::vfs::registry::ProviderRegistry::global()
            .capabilities_for(&path)
            .watch
    {
        state.unwatch(&pane_id);
    } else {
        state.watch(app, pane_id, path);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{dir_matches_prefix, normalize_watch_key};

    #[test]
    fn watch_key_and_prefix_matching() {
        assert_eq!(normalize_watch_key(r"D:\Projects\"), r"d:\projects");
        assert_eq!(normalize_watch_key("F:/Sub/"), r"f:\sub");
        assert_eq!(normalize_watch_key(r"F:\"), "f:");
        assert!(dir_matches_prefix("f:", &normalize_watch_key(r"F:\")));
        assert!(dir_matches_prefix(
            &normalize_watch_key("F:/Sub/Nested"),
            &normalize_watch_key(r"F:\Sub\")
        ));
        assert!(dir_matches_prefix(
            &normalize_watch_key(r"F:\Guitar\Tabs"),
            &normalize_watch_key(r"F:\")
        ));
        assert!(!dir_matches_prefix(
            &normalize_watch_key(r"E:\Projects"),
            &normalize_watch_key(r"F:\")
        ));
    }
}
