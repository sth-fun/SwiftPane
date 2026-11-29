# Changelog

All notable changes to **SwiftPane** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-11-29

### Added
- Native Windows 11 dual-pane and multi-tab file explorer built with Rust, Tauri 2, React 19, TypeScript, and Tailwind CSS v4.
- Single-pass Win32 `FindFirstFileExW` directory scanning (`Name`, `Date Created`, `Date Modified`, `Date Accessed`, `Extension`, `Type`, `Size`, `Attributes`, `Sync Status`), virtualized file list (`@tanstack/react-virtual`), marquee selection, inline `F2` rename, and `ReadDirectoryChangesW` live auto-refresh.
- Non-blocking sidebar with expandable folder trees for **Home**, **Pinned** folders, **Recycle Bin** (native `$Recycle.Bin\$I*` metadata browsing, restore, and empty), **Drives** (with drive eject/disconnect), **Network**, and **WSL** distributions.
- Zero-I/O `SHGetFileInfoW` attribute icon cache and STA `IShellItemImageFactory` thumbnail cache streamed via `swifticon://`, `swiftthumb://`, and `swiftfile://`.
- Crash-isolated context menu: instant self-drawn menu on right-click plus opt-in STA Windows Shell `IContextMenu2/3` (`Shift + Right-click` or *Show more options*).
- Quick Preview (`Space`) for images, JSON, Markdown, code, and text with `UTF-8`, `UTF-16`, and legacy `GB18030` decoding.
- Native `IFileOperation` file operations, `CF_HDROP` + OLE virtual file clipboard interoperability (`Ctrl+C`/`X`/`V`), internal/OS drag-and-drop, configurable terminal launcher (`pwsh`, PowerShell, CMD, WSL), customizable toolbar/columns/theme/shortcuts, system tray minimize-to-tray, and global `Alt+E` toggle.
- Rust unit test suites (`cargo test`) and frontend test suite (`Vitest` + `React Testing Library` + `@testing-library/user-event`), plus GitHub Actions CI.

### Security
- Sanitized Quick Preview Markdown output via DOMPurify-equivalent allowlist (`sanitizeHtml`) with raw HTML and unsafe URL schemes stripped, plus `X-Content-Type-Options: nosniff` and single-handle bounded streaming on `swiftfile://`.
- Hardened entry name validation (`validate_entry_name`), atomic file creation (`OpenOptions::create_new`), environment-variable working directory handoff (`SWIFTPANE_CD`) for terminal launchers, bitmap dimension/overflow bounds (`MAX_BITMAP_DIM`), clipboard `HGLOBAL`/`tymed`/`GlobalSize` validation, and bounded `$I*` recycle metadata reads.

### Performance & Reliability
- Parallelized network probing under shared timeouts, filtered internal Docker Desktop WSL distros, deduplicated sidebar/watcher/drive state updates, stabilized virtualized `FileListRow` memoization, and avoided async navigation races via monotonic sequence counters (`paneScanSeq`, `loadSeqRef`).
- Eliminated startup maximize flicker (`visible: false` until first paint via zero-delay timer), wrapped Win32/COM/OLE/GDI handles in RAII `Drop` guards, moved clipboard IPC calls to `tokio::task::spawn_blocking`, skipped hydrating cloud placeholders during text preview, and rolled back global shortcut state on registration failures.
