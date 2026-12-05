[← Back to README](../README.md)

# Architecture

**SwiftPane** pairs a lightweight React + TypeScript UI with a pure Rust / Win32 backend orchestrated by Tauri 2.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Desktop Shell** | Tauri 2 (`global-shortcut`, `single-instance`, `window-state`, `drag`), custom protocols (`swifticon://`, `swiftthumb://`, `swiftfile://`) |
| **Native Backend** | Rust (2021 edition), `windows` (`0.58`), `tokio`, `notify`, `lru`, `encoding_rs`, `png`, `zip`, `reqwest`, `sha2`, `percent-encoding` |
| **Frontend UI** | React 19, TypeScript 5, Tailwind CSS v4, Zustand 5, `@tanstack/react-virtual`, `lucide-react`, `marked`, `pinyin-pro` |
| **Testing & CI** | Vitest + React Testing Library (`jsdom`), `cargo fmt`, `cargo clippy`, `cargo test`, GitHub Actions |

---

## Repository Layout

```text
swift-pane/
├── .agents/skills/release/     # Project-level autonomous release runbook (SKILL.md)
├── .github/workflows/
│   ├── ci.yml                  # Frontend (test + build) & Windows (fmt, clippy, cargo test, exe)
│   └── release.yml             # Cross-arch Windows (amd64 + arm64) direct Release pipeline
├── docs/
│   ├── assets/                 # README hero showcase graphic (hero-showcase.png)
│   ├── user-guide.md           # End-user guide & shortcut reference
│   ├── plugins.md              # Plugin authoring guide (declarative, script, native VFS)
│   ├── architecture.md         # System design, Win32 engine, VFS & security overview
│   └── development.md          # Build, verification & release workflow
├── scripts/
│   ├── extract-changelog.mjs   # Release notes extractor for CHANGELOG.md
│   └── release-meta.mjs        # Manifest version checker/bumper & build-number resolver
├── src/                        # React 19 + TypeScript + Tailwind CSS v4 frontend
│   ├── components/
│   │   ├── common/             # Shared UI primitives (PopupMenu)
│   │   ├── icons/              # Brand icon (AppBrandIcon) & Fluent Win11 SVG icons
│   │   ├── layout/             # TitleBar, Sidebar, Pane, PaneToolbar, sidebar tree components
│   │   ├── overlays/           # ContextMenu, QuickPreview, Confirm/Input Dialogs, SettingsModal & tabs
│   │   └── views/              # FileList (header/row/marquee/columns), HomeView, RecycleBinView
│   ├── hooks/                  # useFileDrag, useKeyboardShortcuts
│   ├── i18n/                   # Strong-typed localization dictionaries, community locales & lookup
│   ├── lib/                    # Tauri IPC wrappers, file actions, folder prefs, formatters, HTML sanitizer
│   ├── plugins/                # Web Worker host, watchdog, circuit breaker & SwiftPaneAPI v1 RPC bridge
│   ├── stores/                 # Domain Zustand slices & persisted workspace/settings state
│   └── types.ts                # Shared frontend/backend domain types
├── src-tauri/                  # Rust + Win32 native backend
│   ├── icons/                  # Application icon assets (PNG & multi-frame ICO)
│   ├── build.rs                # Embeds icons/icon.ico & commit-count SWIFTPANE_BUILD_NUMBER
│   ├── Cargo.toml              # Rust dependencies & release optimization profile
│   ├── tauri.conf.json         # Tauri window config, CSP, and bundle metadata
│   └── src/
│       ├── main.rs             # Binary entrypoint (`--safe-mode` detection)
│       ├── lib.rs              # Tauri builder, app info, tray, global hotkey, custom protocols
│       ├── models.rs           # IPC DTOs & shared backend types
│       ├── win_util.rs         # RAII COM STA helpers, Win32 UTF-16 & FILETIME utilities
│       ├── drives.rs           # Known folders, bounded-timeout drives, network & WSL discovery
│       ├── fs_scan.rs          # Win32 FindFirstFileExW directory & lazy subfolder scanner
│       ├── fs_watch.rs         # Background ReadDirectoryChangesW directory watcher
│       ├── fs_ops.rs           # IFileOperation copy/move/delete/rename, shell & external URL open
│       ├── clipboard.rs        # Win32 CF_HDROP & OLE Preferred DropEffect clipboard sync
│       ├── recycle_bin.rs      # Native $Recycle.Bin $I metadata reader, restore & empty
│       ├── icons.rs            # Attribute-keyed icon cache & STA thumbnail LRU cache
│       ├── context_menu.rs     # Isolated STA IContextMenu2/3 native shell popup
│       ├── preview.rs          # Bounded file reader with UTF-8 / UTF-16 / GB18030 detection
│       ├── autostart.rs        # Windows startup registry toggle
│       ├── updater.rs          # GitHub Release update check & SHA-256 verified self-updater
│       ├── plugins/            # Manifest parser/sanitizer, manager, bulkhead, Job Object, VFS RPC bridge
│       └── vfs/                # DirectoryProvider trait, ProviderRegistry, local & archive:// providers
├── CHANGELOG.md
├── LICENSE
└── README.md
```

---

## Native Win32 Engine & Custom Protocols

- **Single-Pass Directory Scanning (`fs_scan.rs`)**: Queries Windows filesystem entries with `FindFirstFileExW`, retrieving timestamps (`Date Created`, `Date Modified`, `Date Accessed`), sizes, attributes, and cloud sync status in one traversal without secondary per-file `stat` calls.
- **Zero-Base64 Asset Streaming (`icons.rs`, `lib.rs`)**: Registers custom WebView2 schemes (`swifticon://`, `swiftthumb://`, `swiftfile://`) backed by attribute-keyed icon caching (`SHGetFileInfoW`) and STA thumbnail extraction (`IShellItemImageFactory`), streaming binary payloads with `X-Content-Type-Options: nosniff` instead of serializing Base64 over JSON IPC.
- **STA Concurrency Model (`win_util.rs`, `context_menu.rs`, `fs_ops.rs`)**: COM Single-Threaded Apartment work (`IFileOperation`, `IContextMenu2/3`, `ShellExecuteExW`, thumbnail extraction) executes on dedicated STA workers with bounded pool expansion so shell extensions cannot block async IPC or UI rendering.
- **Race-Free Navigation & Watchers (`fs_watch.rs`, `stores/`)**: Uses `ReadDirectoryChangesW` per active tab and monotonic request sequencing (`paneScanSeq`, `loadSeqRef`) so fast directory switching never applies stale results.
- **Unified VFS & Archive Layer (`vfs/`)**: Routes directory listing, previews, and cross-provider transfers through `DirectoryProvider` and `ProviderRegistry`, backing local Windows paths (`LocalFsProvider`), built-in `.zip` archive browsing (`archive://`), and external JSON-RPC VFS subprocesses (`vfs_rpc.rs`).
- **Three-Boundary Plugin Isolation (`plugins/`, `workerHost.ts`)**: Isolates declarative external commands inside `PluginBulkhead` + Windows Job Objects (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`), executes script plugins lazily inside Web Workers with watchdog timeouts and circuit breakers, and confines native VFS providers to kill-on-close subprocesses.

---

## Security & Reliability Highlights

- **Strict WebView CSP & HTML Sanitization**: [`tauri.conf.json`](../src-tauri/tauri.conf.json) restricts scripts to `'self'` and workers to `'self' blob:`; rendered Markdown and plugin HTML previews pass through an allowlist HTML sanitizer (`sanitizeHtml`), while interactive plugin preview frames run inside `<iframe sandbox="allow-scripts">` without `allow-same-origin`.
- **Validated Inputs & External Links**: External link launches require validated `https://` URLs before calling `ShellExecuteExW`; entry creation validates filenames (`validate_entry_name`) and opens new files atomically (`OpenOptions::create_new`).
- **RAII Win32 / COM / GDI Ownership**: COM apartments, OLE `IDataObject`s, HICON/HBITMAP handles, clipboard locks, and global memory handles are wrapped in `Drop` guards. Clipboard IPC calls run off the async executor via `tokio::task::spawn_blocking`, and bitmap/metadata readers validate dimensions (`MAX_BITMAP_DIM`), `HGLOBAL` sizes, and `$I*` recycle metadata bounds.
- **Flicker-Free Startup**: Main window launches hidden (`visible: false`) until first paint completes, avoiding white/unmaximized startup flashes.
