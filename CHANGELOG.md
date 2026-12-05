# Changelog

All notable changes to **SwiftPane** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-12-06

### Added
- Extensible plugin system in **Settings → Plugins** supporting declarative packs (custom context menu/toolbar actions, configurable settings, CSS themes, SVG icon packs, and community language packs), sandboxed Web Worker script plugins (custom Quick Previewers, visible-row file list columns, custom search providers, and live logs), and isolated virtual filesystem providers, with one-click `.zip` import/uninstall and `--safe-mode` recovery.
- Built-in `.zip` archive browsing: right-click any `.zip` file and choose **Browse Archive** to explore folders, Quick Preview contents, and copy or drag files directly out of archives.
- Virtualized grid thumbnail views with per-folder view mode memory.
- CJK-aware type-ahead navigation in the file list with Chinese Pinyin and Japanese Romaji support.
- Launch at Windows startup and silent start-to-tray options in **Settings → General**.
- New keyboard shortcuts: `Alt+Enter` (Properties), `Ctrl+Shift+C` (Copy Path), and `Ctrl+Shift+T` (Reopen Closed Tab).

### Improved
- Resizable and toggleable plugin columns in the file list header and **Settings → Columns**, plus refined context menu visibility for file, folder, and multi-item selections.

### Fixed
- File and folder icons now refresh reliably when files change or panes reload.
- Performance improvements and bug fixes.

## [0.1.2] - 2026-12-02

### Added
- Multi-language support for English, Simplified Chinese, Traditional Chinese, and Japanese, with automatic system language detection on first launch (falling back to English when unsupported) and localized system tray menu labels.
- Top/Bottom split and 2×2 Grid pane layouts, accessible from the title bar layout picker and **Settings → Appearance**.

### Improved
- Reorganized **Settings** with grouped options in **General** (placing Language at the top), moved the automatic update check toggle into **Settings → About**, removed the duplicate columns entry from **Appearance**, and synced the live global hotkey in **Shortcuts**.
- Routed in-app updates and website downloads through the official Cloudflare download proxy for faster access without requiring direct GitHub connectivity.

### Fixed
- Column resizing now widens and narrows smoothly without jumping or snapping back across all pane widths, keeping the horizontal scrollbar live and expanding the **Name** column to fill remaining width on release.
- Transient "Up to date" and error notices in **Settings → About** now reset cleanly when switching tabs or closing Settings, and no longer appear from silent startup checks.
- Performance improvements and bug fixes.

## [0.1.1] - 2026-12-01

### Added
- Automatic background update checking with red-dot indicators on the Settings button and the **Settings → About** tab (configurable in **Settings → General**).
- One-click in-place self-update in **Settings → About** with live download progress and SHA-256 verification.
- Magnetic 50% midpoint snap (hold `Alt` to bypass) and double-click recenter on the dual-pane split divider.

### Fixed
- Horizontal scrollbar now shrinks immediately when narrowing columns in the file list.
- Performance improvements and bug fixes.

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
