# SwiftPane Engineering & Agent Guide

SwiftPane is a fast, native, open-source file explorer for Windows 10 & 11 built with **Rust + Tauri 2 + React 19 + TypeScript + Tailwind CSS v4**.

Keep every change aligned with its core goals: **zero UI freezes, crash-isolated Windows Shell interop, full CJK/Chinese filename & text support, zero-I/O column scanning, and clean Win11 Fluent minimalism.**

---

## 1. Repository Layout & Module Boundaries

### Frontend (`src/`)
- `src/App.tsx` — Thin composition shell (top-level layout, split resizer, modal wiring). Extract complex global listeners/handlers into `src/hooks/`.
- `src/components/common/` — Generic reusable UI primitives (`PopupMenu.tsx`).
- `src/components/icons/` — Custom Win11 Fluent SVG icons (`FluentIcons.tsx`).
- `src/components/layout/` — App chrome and pane containers (`TitleBar.tsx`, `Sidebar.tsx`, `Pane.tsx`, `PaneToolbar.tsx`), plus modular sidebar components in `sidebar/` (`SidebarRow.tsx`, `SidebarTreeBranch.tsx`, `SidebarContextMenu.tsx`).
- `src/components/views/` — Pane body views (`FileList.tsx`, `HomeView.tsx`, `RecycleBinView.tsx`), plus virtualized table modules in `fileList/` (`FileListHeader.tsx`, `FileListRow.tsx`, `cellText.ts`, `useFileListColumns.ts`, `useFileListMarquee.ts`).
- `src/components/overlays/` — Floating dialogs and menus (`ContextMenu.tsx`, `QuickPreview.tsx`, `SettingsModal.tsx`, `InputDialog.tsx`, `ConfirmDialog.tsx`), plus categorized settings tabs in `settings/` (`GeneralSettingsTab.tsx`, `AppearanceSettingsTab.tsx`, `ToolbarSettingsTab.tsx`, `ColumnsSettingsTab.tsx`, `ShortcutsSettingsTab.tsx`, `AboutSettingsTab.tsx`, `SettingsToggleRow.tsx`).
- `src/hooks/` — Reusable window/global interaction hooks (`useFileDrag.ts`, `useKeyboardShortcuts.ts`).
- `src/stores/` — Domain Zustand slices (`slices/paneSlice.ts`, `slices/sidebarSlice.ts`, `slices/settingsSlice.ts`, `slices/overlaySlice.ts`), shared helpers/types (`storeHelpers.ts`, `types.ts`), and `useAppStore.ts` (`swiftpane-storage-v1` persistence & schema merge).
- `src/lib/` — Pure helpers and boundary adapters: typed IPC bindings (`tauri.ts`), shared file operations (`fileActions.ts`), virtual-path/folder-key & view-preference helpers (`folderPrefs.ts`), formatting/path utilities (`format.ts`), column & toolbar registries (`columns.ts`, `toolbarActions.ts`), native menu bridge (`nativeMenu.ts`), and HTML sanitizer (`sanitizeHtml.ts`).
- `src/i18n/` — Typed multi-language dictionaries (`en.ts`, `zh-CN.ts`, `zh-TW.ts`, `ja.ts`), system locale detection & localized display helpers (`index.ts`), and parity tests (`i18n.test.ts`).
- `src/types.ts` — Shared frontend domain types and virtual path constants (`VIRTUAL_HOME`, `VIRTUAL_RECYCLE_BIN`).
- `src/test/setup.ts` & `vitest.config.ts` — Vitest + jsdom + React Testing Library setup for colocated `*.test.{ts,tsx}` suites.

### Backend (`src-tauri/src/`)
- `lib.rs` — Tauri builder, tray icon, global shortcut registration/rollback, AUMID, `build_response` protocol responder (`swifticon://`, `swiftthumb://`, `swiftfile://`).
- `models.rs` — Serde IPC structs and enums (`FileEntry`, `PreviewData`, `RecycleBinEntry`, `ClipboardState`, etc.).
- `win_util.rs` — Shared `ComGuard` (STA), `run_sta` pool, UTF-16 helpers, `FILETIME` conversion, `create_shell_item`.
- `drives.rs` — Known folders, parallel timeout-bounded drive/network probing, WM device watcher, WSL registry lookup (filtering internal distributions).
- `fs_scan.rs` — Win32 `FindFirstFileExW` directory & subfolder scanner (`ftCreationTime`, `ftLastWriteTime`).
- `fs_watch.rs` — Background `ReadDirectoryChangesW` watcher with normalized path keys and debounced `fs:changed` events.
- `fs_ops.rs` — `IFileOperation` copy/move/delete/rename, name validation, atomic `create_new`, and `ShellExecute` / terminal launchers.
- `clipboard.rs` — Async `tokio::task::spawn_blocking` wrappers for Win32 `CF_HDROP`, `Preferred DropEffect`, text copy, and OLE `FileGroupDescriptorW` paste.
- `recycle_bin.rs` — Bounded `$Recycle.Bin\$I*` metadata walker/parser, guarded restore, and `SHEmptyRecycleBinW`.
- `icons.rs` — Zero-I/O `SHGetFileInfoW` attribute icon cache + STA `IShellItemImageFactory` thumbnail cache with GDI RAII guards.
- `context_menu.rs` — STA-isolated native Windows `IContextMenu2/3` popup menu (`CMIC_MASK_PTINVOKE`).
- `preview.rs` — Bounded 512 KB text/code reader (`UTF-8` / `UTF-16` / `GB18030`), dotfile recognition, and cloud-placeholder skip.

### Architectural Rules
- **Think through the complete UI interaction logic before editing**: for any UI or interaction change (layout, resizing, drag & drop, selection, scrolling, keyboard/mouse flows), never patch only the immediate symptom. Map out the full state transitions (idle, active interaction, release/commit, boundary conditions, and layout-independent invariants) before writing code; whenever requirements or expected behavior are ambiguous, confirm with the user first.
- Keep `src/App.tsx`, views, and Tauri `#[tauri::command]` handlers thin; separate pure parsing, validation, sorting, and path normalization from DOM/OS side effects (**Functional Core, Imperative Shell**).
- Maintain a **Single Source of Truth**: route all IPC through `src/lib/tauri.ts`, use `isVirtualPath()` and `normalizeFolderKey()` (`src/lib/folderPrefs.ts`) instead of ad-hoc comparisons, and keep per-pane runtime state isolated.
- Place new settings inside the categorized tabs of `src/components/overlays/settings/` rendered by `SettingsModal.tsx`.

---

## 2. Critical Technical Invariants (Do Not Regress)

1. **Never Block the Main Thread**:
   - Every Tauri command touching the filesystem, clipboard, drives, network shares, WSL, or Shell must be `pub async fn` running inside `tokio::task::spawn_blocking` (or a dedicated worker/STA thread).
   - Bound drive/network probes (`GetVolumeInformationW`, `GetDiskFreeSpaceExW`, `WNetGetConnectionW`) with a shared deadline (~700 ms) so sleeping HDDs or offline SMB shares never freeze the UI.
   - Inside `WatchManager::watch`, perform `Path::is_dir()` off the IPC caller thread, normalize `/` and `\` consistently, check `session_id` before emitting `fs:changed`, and clean up `dir_watchers` and `pane_to_dir` on exit.
   - Guard async `navigatePane`, `refreshPane`, and `RecycleBinView` loads with monotonic sequence counters (`paneScanSeq`, `loadSeqRef`) so stale results from slow paths are discarded.

2. **COM STA Discipline**:
   - Always execute COM/Shell APIs (`IFileOperation`, `IContextMenu`, `IShellItemImageFactory`, `SHGetFileInfoW`) on dedicated STA threads via `win_util::ComGuard` or `win_util::run_sta`. Never assume Tokio's blocking pool threads are STA.
   - Only call `CoUninitialize()` / `OleUninitialize()` when initialization succeeded (`is_ok()`).

3. **Zero-Base64 Async Icon & Media Pipeline**:
   - Stream icons, thumbnails, and preview images exclusively via custom async protocols (`swifticon://`, `swiftthumb://`, `swiftfile://`), never Base64 over JSON IPC.
   - Build protocol responses via `build_response` (`X-Content-Type-Options: nosniff`), stream `swiftfile://` via single-handle `File::open(...).take(MAX_SWIFTFILE_BYTES + 1)`, and keep `SHGFI_USEFILEATTRIBUTES` + `attr_lock` double-checked caching for folder/extension icons.

4. **Crash-Isolated Context Menu**:
   - Default right-click must open `ContextMenu.tsx` immediately (0 ms).
   - Native Windows `IContextMenu2/3` (`show_native_context_menu`) stays opt-in (`Shift + Right-click` or *Show more options*) on an isolated STA thread with `CMIC_MASK_PTINVOKE` coordinates.

5. **Windows WebView2 Drag & Drop**:
   - Keep `dragDropEnabled: true` in `tauri.conf.json` for OS file drop-in (`onDragDropEvent`).
   - Do **not** use HTML5 `draggable` (conflicts with WebView2 `IDropTarget`); preserve pointer-based internal drag + `@crabnebula/tauri-plugin-drag` (`startDrag`) handoff in `src/hooks/useFileDrag.ts`, validate folder-only pins, and block self/descendant transfers.

6. **Virtualized List & Scroll Integrity**:
   - Keep `FileList.tsx` virtualized (`@tanstack/react-virtual`) with `z-20` opaque sticky headers and synced column min-widths so horizontal overflow never overlaps `Size` values.
   - Keep `focusedPath: null` on fresh `navigatePane` completions (raw NTFS order is unsorted) and reset scroll to `(0, 0)` on `cwd`/tab change.

7. **Window Startup, Tray & Taskbar Integrity**:
   - Preserve `visible: false` startup in `tauri.conf.json`, exclude `StateFlags::VISIBLE` in `tauri-plugin-window-state`, and reveal via `setTimeout(..., 0)` -> `revealMainWindow` (do **not** use hidden-window `requestAnimationFrame`, which WebView2 throttles and causes maximize flicker).
   - Preserve `SetCurrentProcessExplicitAppUserModelID("com.swiftpane.explorer")`, explicit `win.set_icon(...)`, the 6-size Win32 `src-tauri/icons/icon.ico`, `window.label() == "main"` tray close guarding, and rollback to `state.current_shortcut` when `set_global_shortcut` fails to register.

8. **Multi-Language (i18n) Discipline**:
   - Support all four shipped locales (`en`, `zh-CN`, `zh-TW`, `ja`), detect OS/system language on first launch via `detectSystemLocale()` (falling back to `"en"` when unsupported), sync `<html lang>`, and keep the native system tray menu synchronized via `set_tray_labels`.
   - Never hardcode user-visible strings in frontend components or backend UI payloads. Add new keys to `src/i18n/en.ts` first and mirror every key and `{placeholder}` across `zh-CN.ts`, `zh-TW.ts`, and `ja.ts` (enforced by `Translations` and `src/i18n/i18n.test.ts`). Use `formatMessage` templates instead of English grammar fragment concatenation.
   - Localize dynamic or OS-sourced labels at render time (`getLocalizedTabTitle`, `getBreadcrumbSegments`, `getFileTypeLabel`, `getPreviewFileTypeLabel`, `getPreviewEncodingLabel`, `getDriveDisplayName` using raw OS `DriveInfo.label`, `getTerminalLabel`, `formatDateTime`, `formatAttributes`, `formatBytes`, and locale-aware `Intl.Collator`) so switching languages updates the entire UI immediately without stale persisted English text.

---

## 3. Code Organization & Writing Standards

### Rust & Win32
- **RAII resource management**: wrap every native COM/OLE, `HGLOBAL`, `HWND`, `HMENU`, `HDC`, and `HBITMAP` handle in a `Drop` guard (`ComGuard`, `OleGuard`, `GlobalMemGuard`, `HwndGuard`, `HmenuGuard`, `HdcGuard`, `HbmpGuard`), and drop child handles before referenced stack data. Check `while GetMessageW(...).0 > 0`.
- **Minimize & harden `unsafe`**: keep `unsafe` blocks small and locally justified; validate clipboard `tymed == TYMED_HGLOBAL` and `GlobalSize` before dereferencing; guard bitmap dimensions with `MAX_BITMAP_DIM` and overflow-checked buffer calculations.
- **Input, I/O & lock discipline**: validate created entry names (`validate_entry_name`), use atomic `OpenOptions::create_new`, pass dynamic paths to external terminals via env vars (`SWIFTPANE_CD`) instead of command-line interpolation, bound reads with `.take(...)` (`swiftfile://`, `$I*` metadata), skip hydrating cloud placeholders (`FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_RECALL_*`) on preview, and never hold `Mutex` locks across `.await` or I/O.

### React & TypeScript
- **Derive rather than duplicate state**: compute filtered/sorted entries once in `Pane` and pass `sortedEntries` down to `FileList`, `FileListHeader`, and list subhooks instead of mirroring derived state in `useEffect`.
- **Keep hot paths cheap**: subscribe to fine-grained Zustand selectors, read transient store state via `useAppStore.getState()` inside callbacks so `React.memo` rows (`FileListRow`) remain stable, and update high-frequency drag-badge transforms directly on the DOM node.
- **Effect & persistence hygiene**: guard focus signal effects with `last*SignalRef`, clean up every listener and timer on unmount/`pointercancel`/`blur`, clear stale async overlay data (`QuickPreview`) immediately when the target changes, and validate persisted `localStorage` data in `useAppStore.ts` `merge`.
- **Security & Accessibility**: sanitize all Markdown/HTML previews through `src/lib/sanitizeHtml.ts`; never nest `<button>` elements inside `role="button"` wrappers; support `Enter`/`Space` on custom `role="button"` rows; apply `role="dialog" aria-modal="true"`, `aria-label`, `Escape` closing, and `overlayModalOpen` coordination to modals; clamp popups within the viewport (`>= 8px`).
- **Strict TypeScript**: keep `strict: true`, `noUnusedLocals`, and `noUnusedParameters` green; avoid `any` and validate persisted or external values at the boundary.

---

## 4. Unit Testing Standards

### Rust Unit Tests (Active)
- Colocate `#[cfg(test)] mod tests` alongside pure helpers (`lib.rs`, `drives.rs`, `fs_ops.rs`, `fs_scan.rs`, `fs_watch.rs`, `icons.rs`, `preview.rs`, `recycle_bin.rs`, `win_util.rs`).
- Whenever adding or changing parsers, validators, path/key normalizers, encoders, or bounds/security checks, add deterministic unit tests covering valid inputs, truncation/boundary cases, and error paths (without touching real host user directories).
- Verify test targets pass both tests and Clippy (`cargo clippy --all-targets -- -D warnings`).

### Frontend / React Unit Tests (Active)
- Run via `npm test` using **Vitest + React Testing Library + `@testing-library/user-event`** (`vitest.config.ts`, `src/test/setup.ts`), with colocated `*.test.{ts,tsx}` files verified by `tsc` as well.
- **Follow the test pyramid**: prioritize fast, DOM-free tests for pure `src/lib/*` modules (`fileActions`, `folderPrefs`, `format`, `columns`, `sanitizeHtml`) and Zustand store helpers/slices (`src/stores/*`); test React components through user-visible accessible queries (`getByRole`, `getByLabelText`, `getByText`), keyboard flows, and error/empty states rather than CSS selectors, internal state, or large DOM snapshots.
- **Mock only boundaries**: mock `src/lib/tauri.ts` (or use `@tauri-apps/api/mocks`), and reset mocks, rendered DOM, `localStorage`, and Zustand state in `afterEach`.

---

## 5. Verification & Git Hygiene

Run verification commands from the `swift-pane/` repository root:

```powershell
# Ensure Rust is on PATH in Windows shells if needed:
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"

npm test
npm run build
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
npm run tauri build -- --no-bundle   # stop any running swift-pane.exe first
```

- Releases follow [CHANGELOG.md](CHANGELOG.md): move notes under `## [X.Y.Z] - YYYY-MM-DD` before tagging `vX.Y.Z` so `.github/workflows/release.yml` attaches the changelog and portable `amd64` + `arm64` single-file executables (`--no-bundle`).
- For backend or startup-lifecycle changes, run a brief Release binary smoke launch to verify clean startup.
- Keep commits small and atomic (one logical fix or refactor per commit).
- Keep `.cargo/config.toml`, `GEMINI.md`, `node_modules/`, `dist/`, and `src-tauri/target/` untracked.
- Keep repository commits privacy-safe (use GitHub noreply email; never commit secrets or local machine paths).
