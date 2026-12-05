<div align="center">

<img src="src-tauri/icons/128x128.png" alt="SwiftPane Logo" width="84" height="84" />

# SwiftPane

**A fast, native, open-source file explorer for Windows 10 & 11.**

Built with **Rust**, **Tauri 2**, **React 19**, and **TypeScript** — delivering native Win32 filesystem performance in a clean, Fluent UI.

[![CI](https://github.com/sth-fun/SwiftPane/actions/workflows/ci.yml/badge.svg)](https://github.com/sth-fun/SwiftPane/actions/workflows/ci.yml)
[![Release](https://github.com/sth-fun/SwiftPane/actions/workflows/release.yml/badge.svg)](https://github.com/sth-fun/SwiftPane/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-0EA5E9.svg)](LICENSE)
[![Platform: Windows 10 & 11 x64 & ARM64](https://img.shields.io/badge/Windows-10_%26_11_%7C_x64_%26_ARM64-121E3D.svg)](https://github.com/sth-fun/SwiftPane/releases)
[![Stack: Tauri 2 · Rust · React 19](https://img.shields.io/badge/Stack-Tauri_2_%C2%B7_Rust_%C2%B7_React_19-1775A8.svg)](docs/architecture.md)

[Overview](#overview) · [Highlights](#highlights) · [Installation](#installation) · [Documentation](#documentation) · [Roadmap](#roadmap) · [Contributing](#contributing)

<br />

<img src="docs/assets/hero-showcase.png" alt="SwiftPane Light and Dark Theme Interface" width="100%" />

</div>

---

## Overview

**SwiftPane** is built to eliminate UI stutters, third-party shell extension crashes, and missing Win32 metadata (such as `Date Created`) while preserving deep Windows integration and full CJK/Chinese rendering.

- **Native Win32 Performance**: Reads directory metadata, thumbnails, clipboard objects, and file operations directly through Windows APIs under a compact Tauri 2 shell.
- **Flexible Multi-Pane Workspace**: Single, Left/Right, Top/Bottom, and 2×2 Grid layouts with multi-tab browsing, magnetic split snapping, and persisted workspace state.
- **Safe & Crash-Isolated**: Keeps third-party Shell `IContextMenu` handlers opt-in (`Shift + Right-click`), sanitizes Markdown previews, and enforces RAII ownership across Win32/COM handles.

---

## Highlights

- **Single-Pass Win32 Scanning**: Virtualized directory browsing with `Date Created`, `Date Modified`, `Date Accessed`, sync status, and `ReadDirectoryChangesW` live refresh.
- **Zero-Base64 Asset Streaming**: Custom `swifticon://`, `swiftthumb://`, and `swiftfile://` protocols for instant icons, thumbnails, and file previews.
- **Non-Blocking Sidebar**: **Home**, **Pinned**, **Recycle Bin** (native `$Recycle.Bin` restore/empty), **Drives** (timeout-guarded for sleeping HDDs), **Network**, **WSL**, and **Recent**.
- **Native Windows Interop**: `IFileOperation` transfers, `CF_HDROP` clipboard sync, OLE/internal drag-and-drop, terminal launcher (`pwsh` / PowerShell / CMD / WSL), tray mode, and global toggle hotkey.
- **Quick Preview (`Space`)**: Instant centered preview for images, JSON, sanitized Markdown, code, and text (`UTF-8` / `UTF-16` / `GB18030`).
- **Multi-Language & In-App Updates**: Built-in English, Simplified Chinese, Traditional Chinese, and Japanese UI (auto-detected on first launch), Chinese Pinyin live filtering, and one-click SHA-256 verified self-updates.
- **Built-in Archive Browsing & Extensible Plugins**: Browse `.zip` archives directly as folders, and extend SwiftPane with **declarative packs** (custom menu & toolbar actions, themes, community language packs), **sandboxed Web Worker scripts** (custom Quick Previewers, file list columns, search providers), and **isolated subprocess VFS providers** for custom filesystems, all with `.zip` installation and `--safe-mode` recovery — see the [**Plugin Authoring Guide**](docs/plugins.md).

---

## Installation

Download the latest portable executable from [**GitHub Releases**](https://github.com/sth-fun/SwiftPane/releases):

| Architecture | Artifact | Target Triple |
| :--- | :--- | :--- |
| Windows x64 (Intel / AMD) | `swift-pane-v<version>-build<N>-windows-amd64.exe` | `x86_64-pc-windows-msvc` |
| Windows ARM64 (Snapdragon / Copilot+ PC) | `swift-pane-v<version>-build<N>-windows-arm64.exe` | `aarch64-pc-windows-msvc` |

Verify the download checksum in PowerShell:

```powershell
Get-FileHash .\swift-pane-v*-windows-*.exe -Algorithm SHA256
```

**Requirements**: Windows 10 (1809+) or Windows 11 (x64 / ARM64) with Microsoft Edge WebView2 Runtime (pre-installed on Windows 11; available via Edge or the WebView2 Runtime installer on Windows 10).

---

## Documentation

| Guide | Contents |
| :--- | :--- |
| [**User Guide**](docs/user-guide.md) | Dual-pane & tab workflows, sidebar features, Quick Preview, settings, and [shortcut reference](docs/user-guide.md#keyboard-and-mouse-shortcuts) |
| [**Plugin Authoring Guide**](docs/plugins.md) | Building declarative packs, Web Worker scripts, and subprocess VFS plugins, plus permissions, themes, and locales |
| [**Architecture**](docs/architecture.md) | Tech stack, repository layout, custom protocols, STA concurrency, and security model |
| [**Development & Contributing**](docs/development.md) | Prerequisites, local dev, CI test suite, Release builds, and PR guidelines |
| [**Changelog**](CHANGELOG.md) | Release history and notable changes |

---

## Roadmap

- **More Virtual Filesystem Providers**: Expand beyond built-in ZIP archive browsing to additional archive formats (`.7z`, `.tar`) and remote filesystems (SFTP, WebDAV) via VFS providers.
- **Type-Ahead & Workspace Polish**: Complete tab context actions, cross-pane tab drag, and media streaming enhancements.
- **Plugin Ecosystem & Distribution**: Official example plugins, plugin catalog discovery, and richer community themes and language packs.

---

## Contributing

Bug reports, feature requests, and pull requests are welcome:

- **Issues**: [Open an issue](https://github.com/sth-fun/SwiftPane/issues/new) and include environment details via **Settings → About → Copy System Info**.
- **Pull Requests**: Follow the setup, verification, and changelog steps in the [**Development & Contributing Guide**](docs/development.md).

---

## License

Licensed under the [MIT License](LICENSE). Copyright © 2026 SthFun Studio.
