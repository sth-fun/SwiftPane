# SwiftPane Engineering & Agent Guide

SwiftPane is a fast, native, open-source dual-pane file explorer for Windows 11 built with **Rust + Tauri 2 + React 19 + TypeScript + Tailwind CSS v4**.

Keep every change aligned with its core goals: **zero UI freezes, crash-isolated Windows Shell interop, full CJK/Chinese filename & text support, zero-I/O column scanning, and clean Win11 Fluent minimalism.**

---

## 1. Repository Layout & Module Boundaries

### Frontend (`src/`)
- `src/components/icons/` — Custom colorful Win11 Fluent SVG icons (`FluentIcons.tsx`).
- `src/components/layout/` — Top-level chrome and structural panes (`TitleBar.tsx`, `Sidebar.tsx`, `Pane.tsx`, `PaneToolbar.tsx`).
- `src/components/views/` — Pane body views (`FileList.tsx`, `HomeView.tsx`, `RecycleBinView.tsx`).
- `src/components/overlays/` — Context menu, modals, and dialogs (`ContextMenu.tsx`, `QuickPreview.tsx`, `SettingsModal.tsx`, `InputDialog.tsx`, `ConfirmDialog.tsx`).
- `src/hooks/` — Reusable window/global interaction hooks (`useFileDrag.ts`, `useKeyboardShortcuts.ts`).
- `src/stores/useAppStore.ts` — Zustand state + `localStorage` persistence (`swiftpane-storage-v1`). Keep per-pane runtime state isolated.
- `src/lib/` — IPC bindings (`tauri.ts`), shared file operations (`fileActions.ts`), customizable toolbar registry (`toolbarActions.ts`), column metadata registry (`columns.ts`), per-folder view preference store helpers (`folderPrefs.ts`), formatting/path utilities (`format.ts`).
- `src/i18n/` — Typed translation dictionaries (`en.ts`). **Never hardcode UI copy in components**; add keys to `en.ts` first so future language packs remain drop-in.

### Backend (`src-tauri/src/`)
- `lib.rs` — Tauri builder, tray icon, global shortcut (`Alt+E`), AUMID, custom URI protocols.
- `win_util.rs` — Shared `ComGuard` (STA), `run_sta`, UTF-16 helpers, `FILETIME` conversion, `create_shell_item`.
- `drives.rs` — Known folders, parallel timeout-bounded drive/network probing, WSL registry lookup.
- `fs_scan.rs` — Win32 `FindFirstFileExW` directory & subfolder scanner (`ftCreationTime`, `ftLastWriteTime`).
- `fs_watch.rs` — Background `ReadDirectoryChangesW` directory watcher with debounced `fs:changed` events.
- `fs_ops.rs` — `IFileOperation` copy/move/delete/rename and `ShellExecute` launch/terminal/properties.
- `clipboard.rs` — Win32 `CF_HDROP` + `Preferred DropEffect` system clipboard interoperability.
- `recycle_bin.rs` — Direct `$Recycle.Bin\$I*` metadata parser, restore, and `SHEmptyRecycleBinW`.
- `icons.rs` — Zero-I/O `SHGetFileInfoW` attribute icon cache + `IShellItemImageFactory` thumbnail cache.
- `context_menu.rs` — STA-isolated native Windows `IContextMenu2/3` popup menu.
- `preview.rs` — Bounded 512 KB text/code reader with `UTF-8` / `UTF-16` / `GB18030` detection.

### Architectural Rules
- Keep `src/App.tsx` thin (composition + top-level layout only). Extract new global listeners into `src/hooks/`.
- Place new settings inside the category sidebar tabs (`General`, `Appearance`, `Toolbar`, `Columns`, `Shortcuts`, `About`) of `SettingsModal.tsx`.
- Keep file operations and view actions cleanly decoupled in `src/lib/fileActions.ts` and `src/lib/tauri.ts` to support the future TypeScript Extension SDK.

---

## 2. Critical Technical Invariants (Do Not Regress)

1. **Never Block the Main Thread**:
   - Every Tauri command touching the filesystem, drives, network shares, WSL, or Shell must be `pub async fn` running inside `tokio::task::spawn_blocking` (or a background thread).
   - Bound drive/network probes (`GetVolumeInformationW`, `GetDiskFreeSpaceExW`, `WNetGetConnectionW`) with timeouts (~700ms) so sleeping HDDs or offline SMB shares never freeze the UI.
   - Inside `WatchManager::watch`, perform `Path::is_dir()` on the background thread, never on the IPC caller thread.
   - Guard async `navigatePane` / `refreshPane` calls with monotonic `paneScanSeq` so stale results from slow locations are discarded.

2. **COM STA Discipline**:
   - Always execute COM/Shell APIs (`IFileOperation`, `IContextMenu`, `IShellItemImageFactory`, `SHGetFileInfoW`) on dedicated STA threads via `win_util::ComGuard` or `win_util::run_sta`. Never assume Tokio's blocking pool threads are STA.
   - Only call `CoUninitialize()` when `CoInitializeEx` succeeded (`hr.is_ok()`).

3. **Zero-Base64 Async Icon & Media Pipeline**:
   - Stream icons, thumbnails, and preview images exclusively via custom async protocols (`swifticon://`, `swiftthumb://`, `swiftfile://`), never Base64 over JSON IPC.
   - Route folders (`kind=dir`) and non-unique file extensions (`ext=<ext>`) through `SHGetFileInfoW` with `SHGFI_USEFILEATTRIBUTES` (zero disk/network I/O) and `attr_lock` double-checked caching to prevent cold-start 404 races.

4. **Crash-Isolated Context Menu**:
   - Default right-click must open the self-drawn `ContextMenu.tsx` immediately (0ms).
   - Native Windows `IContextMenu` (`show_native_context_menu`) stays opt-in (`Shift + Right-click` or *Show more options*) on an isolated STA thread.

5. **Windows WebView2 Drag & Drop**:
   - Keep `dragDropEnabled: true` in `tauri.conf.json` for OS file drop-in (`onDragDropEvent`).
   - Do **not** use HTML5 `draggable` (conflicts with WebView2 `IDropTarget` on Windows); keep pointer-based internal drag + `@crabnebula/tauri-plugin-drag` (`startDrag`) handoff near window edges in `src/hooks/useFileDrag.ts`.

6. **Virtualized List & Scroll Integrity**:
   - Keep `FileList.tsx` virtualized (`@tanstack/react-virtual`) and wrapped in `minWidth: totalMinWidth` with `z-20` opaque sticky headers so horizontal overflow never overlaps `Size` values.
   - Keep `focusedPath: null` on fresh `navigatePane` completions (raw NTFS order is unsorted) and reset scroll to `(0, 0)` on `cwd`/tab change.

7. **Taskbar Icon with Custom Titlebar**:
   - With `decorations: false`, preserve `SetCurrentProcessExplicitAppUserModelID("com.swiftpane.explorer")`, explicit `win.set_icon(...)` in `lib.rs`, and the 6-size Win32 `src-tauri/icons/icon.ico` (avoid re-adding mobile/store icons).

---

## 3. Verification & Git Hygiene

Before finishing any code change, verify inside `d:\CodexProjects\WindowsOptimize\swift-pane`:

```powershell
# Ensure Rust is on PATH in Windows shells if needed:
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"

npm run build
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
npm run tauri build -- --no-bundle   # stop any running swift-pane.exe first
```

- Keep `.cargo/config.toml`, `node_modules/`, `dist/`, and `src-tauri/target/` untracked (use `.cargo/config.toml.example` for mirror documentation).
- Keep repository commits privacy-safe (use GitHub noreply email; never commit secrets or local machine paths).
