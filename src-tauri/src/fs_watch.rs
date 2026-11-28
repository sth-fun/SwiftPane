use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FsChangePayload {
    pub pane_id: String,
    pub path: String,
}

struct PaneWatch {
    path: String,
    stop_tx: mpsc::Sender<()>,
}

#[derive(Default)]
pub struct WatchManager {
    watchers: Arc<Mutex<HashMap<String, PaneWatch>>>,
}

impl WatchManager {
    pub fn watch(&self, app: AppHandle, pane_id: String, path: String) {
        let mut guard = match self.watchers.lock() {
            Ok(g) => g,
            Err(_) => return,
        };

        if let Some(existing) = guard.get(&pane_id) {
            if existing.path.eq_ignore_ascii_case(&path) {
                return;
            }
            let _ = existing.stop_tx.send(());
        }
        guard.remove(&pane_id);

        if path.is_empty() || path.starts_with("swiftpane://") {
            return;
        }

        let (stop_tx, stop_rx) = mpsc::channel::<()>();
        let pane_clone = pane_id.clone();
        let path_clone = path.clone();

        // Check is_dir() and initialize watcher strictly on background thread so sleeping HDD/WSL never blocks UI/IPC
        std::thread::spawn(move || {
            if !Path::new(&path_clone).is_dir() {
                return;
            }
            if stop_rx.try_recv().is_ok() {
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
                Err(_) => return,
            };

            if watcher
                .watch(Path::new(&path_clone), RecursiveMode::NonRecursive)
                .is_err()
            {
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
                        let _ = app.emit(
                            "fs:changed",
                            FsChangePayload {
                                pane_id: pane_clone.clone(),
                                path: path_clone.clone(),
                            },
                        );
                    }
                }
            }
        });

        guard.insert(pane_id, PaneWatch { path, stop_tx });
    }

    pub fn unwatch(&self, pane_id: &str) {
        if let Ok(mut guard) = self.watchers.lock() {
            if let Some(w) = guard.remove(pane_id) {
                let _ = w.stop_tx.send(());
            }
        }
    }

    pub fn unwatch_prefix(&self, drive_root: &str) -> bool {
        let prefix = drive_root
            .trim()
            .trim_end_matches(['\\', '/'])
            .to_ascii_lowercase();
        if prefix.is_empty() {
            return false;
        }
        let sub_prefix = format!("{}\\", prefix);
        let mut removed_any = false;
        if let Ok(mut guard) = self.watchers.lock() {
            let matching: Vec<String> = guard
                .iter()
                .filter_map(|(pane_id, w)| {
                    let wp = w
                        .path
                        .trim()
                        .trim_end_matches(['\\', '/'])
                        .to_ascii_lowercase();
                    if wp == prefix || wp.starts_with(&sub_prefix) {
                        Some(pane_id.clone())
                    } else {
                        None
                    }
                })
                .collect();
            for pane_id in matching {
                if let Some(w) = guard.remove(&pane_id) {
                    let _ = w.stop_tx.send(());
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
