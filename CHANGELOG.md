# Changelog

All notable changes to **SwiftPane** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.1] - 2026-12-01

### Added
- Automatic background update checking (configurable via **Settings → General → Automatically check for updates**) backed by `swiftpane.sthfun.app/api/latest-release` with GitHub Releases API fallback.
- Update notification red-dot indicators on the titlebar Settings gear button and the **Settings → About** tab.
- One-click in-place self-update in **Settings → About** with live download progress, strict download-URL and SHA-256 verification, atomic same-directory executable swap with rollback, read-only directory fallback, and `--finish-update` single-instance coordination/cleanup.
- Magnetic 50% midpoint snap (hold `Alt` to bypass) and double-click recenter on the dual-pane split divider.
- GitHub Issue Forms for bug reports and feature requests, plus repository social preview asset.

### Fixed
- Live-shrank the file list horizontal scrollbar and table track width immediately when narrowing columns.

### Security
- Upgraded `lru` to `0.16.4` to resolve RustSec advisory (`IterMut` Stacked Borrows soundness issue).

### Performance & Reliability
- Enabled GitHub Actions CI concurrency cancellation on `main` and skipped duplicate CI runs for changelog-only and `chore(release):` commits.

## [0.1.0] - 2026-11-29

### Added
- Native Windows 10 & 11 dual-pane and multi-tab file explorer built with Rust, Tauri 2, React 19, TypeScript, and Tailwind CSS v4.
- Single-pass Win32 `FindFirstFileExW` directory scanning (`Name`, `Date Created`, `Date Modified`, `Date Accessed`, `Extension`, `Type`, `Size`, `Attributes`, `Sync Status`), virtualized file list (`@tanstack/react-virtual`), marquee selection, inline `F2` rename, and `ReadDirectoryChangesW` live auto-refresh.
- Non-blocking sidebar with expandable folder trees for **Home**, **Pinned** folders, **Recycle Bin** (native `$Recycle.Bin\$I*` metadata browsing, restore, and empty), **Drives** (with drive eject/disconnect), **Network**, and **WSL** distributions.
- Zero-I/O `SHGetFileInfoW` attribute icon cache and STA `IShellItemImageFactory` thumbnail cache streamed via `swifticon://`, `swiftthumb://`, and `swiftfile://`.
- Crash-isolated context menu: instant self-drawn menu on right-click plus opt-in STA Windows Shell `IContextMenu2/3` (`Shift + Right-click` or *Show more options*).
- Quick Preview (`Space`) for images, JSON, Markdown, code, and text with `UTF-8`, `UTF-16`, and legacy `GB18030` decoding.
- Native `IFileOperation` file operations, `CF_HDROP` + OLE virtual file clipboard interoperability (`Ctrl+C`/`X`/`V`), internal/OS drag-and-drop, configurable terminal launcher (`pwsh`, PowerShell, CMD, WSL), customizable toolbar/columns/theme/shortcuts, About settings with version/build metadata, full i18n copy coverage, system tray minimize-to-tray, and global `Alt+E` toggle.
- Rust unit test suites (`cargo test`), frontend test suite (`Vitest` + `React Testing Library` + `@testing-library/user-event`), and GitHub Actions CI & automated portable `amd64` + `arm64` GitHub Release workflows.

### Fixed
- Handled empty drive roots cleanly, truncated `GB18030` preview decoding, STA-isolated native context menus, and per-user `$Recycle.Bin` SID scoping.
- Resolved directory watcher registration/cleanup issues, filter selection pruning, keyboard shortcut conflict handling, viewport-clamped popups, and dialog/ARIA accessibility gaps.

### Security
- Sanitized Quick Preview Markdown output via DOMPurify-equivalent allowlist (`sanitizeHtml`) with raw HTML and unsafe URL schemes stripped, plus `X-Content-Type-Options: nosniff` and single-handle bounded streaming on `swiftfile://`.
- Hardened entry name validation (`validate_entry_name`), atomic file creation (`OpenOptions::create_new`), clipboard path/virtual-filename traversal guards, WSL argument separation (`--`) and distro validation, environment-variable working directory handoff (`SWIFTPANE_CD`) for terminal launchers, bitmap dimension/overflow bounds (`MAX_BITMAP_DIM`), clipboard `HGLOBAL`/`tymed`/`GlobalSize` validation, bounded `$I*` recycle metadata reads, cloud-placeholder skip in Quick Preview, and strict persisted `localStorage` schema validation.

### Performance & Reliability
- Parallelized network probing under shared timeouts, filtered internal Docker Desktop WSL distros, eliminated idle `ReadDirectoryChangesW` watcher wakeups, reduced unnecessary React re-renders and `localStorage` writes, optimized icon/drive probing pipelines, deduplicated sidebar/watcher/drive state updates, stabilized virtualized `FileListRow` memoization, and avoided async navigation races via monotonic sequence counters (`paneScanSeq`, `loadSeqRef`).
- Eliminated startup maximize flicker (`visible: false` until first paint via zero-delay timer), wrapped Win32/COM/OLE/GDI handles in RAII `Drop` guards, moved clipboard IPC calls to `tokio::task::spawn_blocking`, skipped hydrating cloud placeholders during text preview, and rolled back global shortcut state on registration failures.
