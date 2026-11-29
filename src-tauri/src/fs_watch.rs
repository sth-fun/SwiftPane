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

struct DirWatcherEntry {
    session_id: u64,
    panes: HashSet<String>,
    stop_tx: mpsc::Sender<()>,
}

#[derive(Default)]
struct WatchState {
    next_session_id: u64,
    pane_to_dir: HashMap<String, String>,
    dir_watchers: HashMap<String, DirWatcherEntry>,
}

#[derive(Default)]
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
                        let _ = removed.stop_tx.send(());
                    }
                }
            }
        }
    }

    pub fn watch(&self, app: AppHandle, pane_id: String, path: String) {
        if path.is_empty() || path.starts_with("swiftpane://") {
            self.unwatch(&pane_id);
            return;
        }
        let dir_key = normalize_watch_key(&path);
        if dir_key.is_empty() {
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
                let (stop_tx, stop_rx) = mpsc::channel::<()>();
                let mut panes = HashSet::new();
                panes.insert(pane_id);
                guard.dir_watchers.insert(
                    dir_key.clone(),
                    DirWatcherEntry {
                        session_id,
                        panes,
                        stop_tx,
                    },
                );
                Some((session_id, stop_rx))
            }
        };

        let Some((session_id, stop_rx)) = session_and_rx else {
            return;
        };

        let state_arc = Arc::clone(&self.state);
        let dir_key_clone = dir_key;
        let path_clone = path;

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

            if !Path::new(&path_clone).is_dir() || stop_rx.try_recv().is_ok() {
                cleanup_session();
                return;
            }

            let (ev_tx, ev_rx) = mpsc::channel::<notify::Result<Event>>();
            let mut watcher = match RecommendedWatcher::new(
                move |res| {
                    let _ = ev_tx.send(res);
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
                cleanup_session();
                return;
            }

            let mut last_dirty: Option<Instant> = None;
            let debounce = Duration::from_millis(140);

            loop {
                if stop_rx.try_recv().is_ok() {
                    break;
                }

                match ev_rx.recv_timeout(Duration::from_millis(70)) {
                    Ok(Ok(_event)) => {
                        last_dirty = Some(Instant::now());
                    }
                    Ok(Err(_)) => {}
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }

                if let Some(t) = last_dirty {
                    if t.elapsed() >= debounce {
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
                            let _ = app.emit(
                                "fs:changed",
                                FsChangePayload {
                                    pane_ids,
                                    path: path_clone.clone(),
                                },
                            );
                        }
                    }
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
                    let _ = entry.stop_tx.send(());
                    removed_any = true;
                }
            }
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
    if path.starts_with("swiftpane://") || path.is_empty() {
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
