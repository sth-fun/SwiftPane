# SwiftPane

A fast, modern, open-source dual-pane file explorer for Windows 11 built with **Rust + Tauri 2 + React 19 + TypeScript**.

Designed to eliminate the UI stutters, crashes, and missing `Date Created` support common in heavy desktop wrappers while keeping native Windows integration, full CJK/Chinese rendering, and clean UI extensibility.

---

## Features

- **Native Win32 Performance**: Uses Win32 `FindFirstFileExW` for single-pass directory scanning (`Name`, `Date Created`, `Date Modified`, `Type`, `Size`), virtualized rows (`@tanstack/react-virtual`), and `ReadDirectoryChangesW` incremental refresh.
- **Dual-Pane & Multi-Tab**: Toggle single/dual pane (`F3`), resizable split divider, independent tabs per pane, middle-click to open folders in new tabs, persistent session restore.
- **Non-Blocking Sidebar**: Fluent-inspired sidebar with **Home**, **Pinned** (system folders, custom pins, Recycle Bin), **Drives** (expandable lazy folder tree + bounded timeout probing so sleeping HDDs never freeze the UI), **Network**, and **WSL**.
- **Zero-I/O Icon Cache & Async Protocols**: `SHGetFileInfoW` attribute-based icon caching + custom `swifticon://`, `swiftthumb://`, and `swiftfile://` protocols (zero Base64 IPC overhead).
- **Crash-Isolated Context Menu**: Instant self-drawn Win11 context menu by default; press `Shift + Right-click` or click *Show more options (System)* for the full Windows Shell `IContextMenu`.
- **Native File Ops & Clipboard**: Copy, move, rename, recycle, and `CF_HDROP` clipboard sync via `IFileOperation`, plus internal dual-pane drag, OS drop-in, and native OLE drag-out (`tauri-plugin-drag`).
- **Quick Preview (`Space`)**: Instant centered preview for images, JSON (formatted/raw), Markdown (rendered/source), code, and text with automatic `UTF-8` / `UTF-16` / `GB18030` decoding.
- **Tray & Global Hotkey**: Minimize to system tray on close; toggle window anytime with `Alt + E` (customizable in Settings).

---

## Keyboard & Mouse Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Tab` | Switch focus between Left / Right pane |
| `F3` / `Ctrl+\` | Toggle Single / Dual pane |
| `Ctrl+T` / `Ctrl+W` | New tab / Close current tab |
| `Double-click blank area` / `Backspace` / `Alt+Up` | Navigate to parent folder |
| `Alt+Left` / `Alt+Right` | History Back / Forward |
| `Ctrl+L` / `Alt+D` | Focus / edit address bar path (supports `%ENV%`) |
| `Ctrl+F` | Filter current folder |
| `Space` | Quick preview (`Up`/`Down` to step files) |
| `F2` | Inline rename |
| `F5` / `F6` | Copy / Move selection to opposite pane |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / Cut / Paste (Windows Clipboard sync) |
| `Del` / `Shift+Del` | Move to Recycle Bin / Permanent delete |
| `Shift + Right-click` | Open native Windows Shell context menu |
| `Alt + E` | Global toggle show / hide window |

---

## Architecture

```text
swift-pane/
├── src/                        # React 19 + TypeScript + Tailwind CSS v4
│   ├── components/
│   │   ├── icons/              # Win11 Fluent SVG sidebar icons
│   │   ├── layout/             # TitleBar, Sidebar, Pane
│   │   ├── views/              # FileList, HomeView, RecycleBinView
│   │   └── overlays/           # ContextMenu, QuickPreview, SettingsModal, Dialogs
│   ├── hooks/                  # useFileDrag, useKeyboardShortcuts
│   ├── i18n/                   # Strong-typed dictionary (English v1, i18n-ready)
│   ├── lib/                    # Tauri IPC wrappers, file actions, path/size formatters
│   └── stores/                 # Persisted Zustand state
└── src-tauri/                  # Rust + Win32 Backend
    └── src/
        ├── lib.rs              # Tauri builder, tray, global shortcut, custom protocols
        ├── win_util.rs         # COM STA guard, Win32 UTF-16 & FILETIME helpers
        ├── drives.rs           # Known folders, bounded-timeout drive & network/WSL discovery
        ├── fs_scan.rs          # Win32 FindFirstFileExW directory & subfolder scanner
        ├── fs_watch.rs         # Background ReadDirectoryChangesW watcher
        ├── fs_ops.rs           # IFileOperation copy/move/delete/rename & shell launch
        ├── clipboard.rs        # Win32 CF_HDROP / Preferred DropEffect clipboard sync
        ├── recycle_bin.rs      # Native $Recycle.Bin $I metadata reader, restore, empty
        ├── icons.rs            # Zero-I/O attribute icon + thumbnail LRU cache
        ├── context_menu.rs     # Isolated STA IContextMenu2/3 native shell popup
        └── preview.rs          # Safe bounded reader with UTF-8 / UTF-16 / GB18030 detection
```

---

## Development & Build

### Prerequisites (Windows)
- **Node.js** 20+
- **Rust** (stable MSVC toolchain via `rustup`)
- **Visual Studio Build Tools** (*Desktop development with C++* + Windows SDK)
- **Edge WebView2 Runtime** (pre-installed on Windows 11)

> **Note for users in Mainland China:** If `crates.io` is slow, copy `.cargo/config.toml.example` to `.cargo/config.toml` (gitignored).

### Commands

```powershell
# Install frontend dependencies
npm install

# Run in hot-reload dev mode
npm run tauri dev

# Build standalone portable executable (src-tauri/target/release/swift-pane.exe)
npm run tauri build -- --no-bundle

# Build NSIS installer + standalone executable
npm run tauri build
```

---

## Roadmap

- **TypeScript Extension SDK**: User-loadable plugins (`manifest.json` + ESM `index.js`) for custom context menu actions, file previewers, custom columns, and themes.
- **Additional Localizations**: Community language packs under `src/i18n/`.
- **Thumbnail Grid View & Instant Search**: Media grid layout and optional Everything SDK integration.

---

## License

[MIT](LICENSE)
