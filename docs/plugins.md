[← Back to README](../README.md)

# Plugin Authoring Guide

SwiftPane supports declarative **L0 Plugins** (`manifest.json` + optional CSS themes) for adding custom context menu actions, configurable parameters, and sanitized color themes — without blocking the UI thread or modifying SwiftPane's source code.

---

## Quick Start & Folder Layout

1. Open **Settings → Plugins** and click **Open Plugins Folder**.
2. SwiftPane discovers plugins from:

```text
%APPDATA%\SwiftPane\
├── plugins\
│   └── com.example.my-plugin\
│       ├── manifest.json          # Required (UTF-8, max 128 KB)
│       └── theme.css              # Optional CSS variable theme (max 64 KB)
├── plugin-data\
│   └── com.example.my-plugin\
│       └── settings.json          # Host-managed per-plugin configuration (max 64 KB)
└── plugin-state.json              # Persisted enable/disable list
```

3. After editing or adding `manifest.json`, click **Reload** in **Settings → Plugins**.
4. To troubleshoot plugins at startup, launch SwiftPane in Safe Mode:

```powershell
SwiftPane.exe --safe-mode
```

In Safe Mode, all plugin actions and themes are temporarily disabled regardless of persisted enable state.

---

## Manifest Reference (`apiVersion: 1`)

Every plugin folder must contain a `manifest.json` file at its root (up to 128 plugin folders scanned on load). Invalid manifests show an inline error card in **Settings → Plugins** without crashing SwiftPane or affecting other plugins.

| Field | Type | Required | Description & Rules |
| :--- | :--- | :--- | :--- |
| `id` | `string` | Yes | Unique reverse-DNS identifier: 2–6 dot-separated segments using lowercase ASCII letters/digits (`-` allowed after the first segment), max 80 chars (e.g. `com.example.archive-tools`). |
| `name` | `string` | Yes | Human-readable display name shown in **Settings → Plugins**. |
| `version` | `string` | Yes | Semver string (e.g. `"1.0.0"`). |
| `apiVersion` | `number` | Yes | Must be `1`. |
| `kind` | `string` | Yes | Currently `"declarative"` (reserved values: `"script"`, `"native-vfs"`). |
| `description` | `string` | No | Short summary displayed on the plugin card. |
| `maintainer` | `string` | No | Maintainer name or handle shown next to the plugin ID in Settings (max 120 characters). |
| `permissions` | `string[]` | No | Declared permissions. `"process:exec"` is **required** if any action defines a `command`; `"ui:action"` covers context menu entries. |
| `contributes` | `object` | No | Declarations for `actions`, `themes`, and `settings`. |

> **Path Safety**: Relative asset paths inside a manifest (such as `cssFile`) must be UTF-8 relative paths without leading slashes, drive letters, NUL bytes, or `.` / `..` traversal segments.

---

## Context Menu Actions (`contributes.actions`)

Each entry in `contributes.actions` adds a menu item (or submenu item) when the active context matches its `when` clause.

### Action Fields

| Field | Type | Description |
| :--- | :--- | :--- |
| `id` | `string` | Unique action ID within the plugin (e.g. `"compress-zip"`). |
| `title` | `string` | Label shown in the context menu. |
| `locations` | `string[]` | Supported: `["contextMenu"]` (defaults to context menu if omitted). |
| `group` | `string` | Optional submenu group name. Actions sharing the same `group` within a plugin are automatically nested under a `<group> ▸` submenu. |
| `when` | `object` | Optional visibility predicate (see below). |
| `command` | `object` | Executable specification (`program`, `args`, `cwd`, `timeoutMs`, `detached`). |

### `when` Clause Filtering

| Field | Type | Values & Behavior |
| :--- | :--- | :--- |
| `selection` | `string` | `"none"` (blank-area right-click), `"singleFile"` (1 file), `"singleFolder"` (1 folder), or `"multi"` (1 or more selected items). |
| `extensions` | `string[]` | Matches when all selected entries are files whose extensions (case-insensitive, with or without leading `.`) are in the list. |
| `schemes` | `string[]` | Matches active directory URI scheme (`"file"` for local Windows paths and UNC shares). |

### Command Execution & Placeholders

SwiftPane invokes `command.program` directly with `command.args` as an argument array (**no shell string interpolation**), preventing command-injection issues with spaces or special characters (`&`, `(`, `)`, `;`).

| Option | Type | Default | Behavior |
| :--- | :--- | :--- | :--- |
| `program` | `string` | — | Executable path or `PATH` binary name; supports `${config.<key>}`. |
| `args` | `string[]` | `[]` | Argument list; each element expands placeholders independently. |
| `cwd` | `string` | `${dir}` | Working directory; supports `${dir}` and `${config.<key>}`. |
| `timeoutMs` | `number` | `10000` | Timeout in ms (`1000`–`30000`) when `detached` is `false`. |
| `detached` | `boolean` | `false` | Set `true` for GUI tools or long-running archive/editor windows so they launch detached without blocking on exit or hitting the Job Object timeout. |

#### Supported Argument Placeholders

| Placeholder | Expands To | Notes |
| :--- | :--- | :--- |
| `${path}` | First selected entry path (or current directory on blank-area click) | Substituted inside any argument string. |
| `${dir}` | Current directory path of the active pane | Safe to use in `-o:${dir}` or `"${dir}\\${stem}.zip"`. |
| `${name}` | Basename of the primary target (with extension) | e.g. `report.pdf`. |
| `${stem}` | Stem of the primary target (without extension; folder name for folders) | e.g. `report` or `MyFolder`. |
| `${paths}` | All selected paths spliced as **separate arguments** | Must be a standalone array element (e.g. `["x", "${paths}"]`). Falls back to `[cwd]` if empty. |
| `${config.<key>}` | Saved value of plugin setting `<key>` (or schema default) | Works in `program`, `args`, and `cwd`. Trailing `\`/`/` is trimmed automatically when followed directly by `\` or `/`. |

---

## Plugin Settings (`contributes.settings`)

Plugins can declare typed settings in `manifest.json`. SwiftPane renders a native form under **Settings → Plugins → Configure**, validates types/bounds on save, and persists values per plugin under `%APPDATA%\SwiftPane\plugin-data\<plugin-id>\settings.json`.

| Field | Type | Required | Notes |
| :--- | :--- | :--- | :--- |
| `key` | `string` | Yes | Unique key (`^[a-zA-Z][a-zA-Z0-9_-]{0,47}$`). Referenced as `${config.<key>}`. |
| `title` | `string` | Yes | Field label shown in the Settings UI. |
| `description` | `string` | No | Helper text below the label. |
| `type` | `string` | Yes | `"string"`, `"path"` (monospace path input), `"number"`, `"boolean"`, or `"select"`. |
| `default` | `any` | Yes | Default value matching `type`. |
| `placeholder` | `string` | No | Optional placeholder text for `"string"` / `"path"`. |
| `min` / `max` | `number` | No | Inclusive bounds for `"number"` fields. |
| `options` | `Array<{ value, label }>` | Required for `"select"` | Dropdown options; `default` must match one of the option `value`s. |

---

## Theme Packs (`contributes.themes`)

Themes provide custom color palettes via CSS custom properties, applied from **Settings → Plugins** (`Apply <Theme>`).

| Field | Type | Description |
| :--- | :--- | :--- |
| `id` | `string` | Theme identifier unique within the plugin. |
| `label` | `string` | Display name on the toggle button. |
| `base` | `"light" \| "dark"` | Base polarity hint. |
| `cssFile` | `string` | Relative path to CSS file (max 64 KB). |

For security and UI consistency, SwiftPane strips CSS comments, selectors, `@import`, `url(...)`, and `expression(...)`, extracting only whitelisted variables (`--bg-*`, `--text-*`, `--accent*`, `--border-*`, `--shadow-*`, `--danger`, `--warning`, `--success`, `--file-icon-filter`) into `:root`.

---

## Complete Examples

### 1. Configurable Archiver Context Menu Plugin

```json
{
  "id": "com.example.archiver",
  "name": "Archive Tools",
  "version": "1.0.0",
  "apiVersion": 1,
  "kind": "declarative",
  "description": "Extract and compress files via an external GUI archiver",
  "maintainer": "Example Org",
  "permissions": ["ui:action", "process:exec"],
  "contributes": {
    "settings": [
      {
        "key": "installDir",
        "title": "Archiver Install Folder",
        "description": "Folder containing archiver.exe",
        "type": "path",
        "default": "C:\\Program Files\\ExampleArchiver",
        "placeholder": "D:\\Tools\\ExampleArchiver"
      }
    ],
    "actions": [
      {
        "id": "extract-auto",
        "title": "Smart Extract Here",
        "locations": ["contextMenu"],
        "group": "Archive Tools",
        "when": {
          "selection": "multi",
          "extensions": ["zip", "7z", "rar", "tar", "gz"]
        },
        "command": {
          "program": "${config.installDir}\\archiver.exe",
          "args": ["bx", "-target:auto", "-o:${dir}", "${paths}"],
          "detached": true
        }
      },
      {
        "id": "compress-zip",
        "title": "Compress to .zip",
        "locations": ["contextMenu"],
        "group": "Archive Tools",
        "when": {
          "selection": "multi"
        },
        "command": {
          "program": "${config.installDir}\\archiver.exe",
          "args": ["c", "${dir}\\${stem}.zip", "${paths}"],
          "detached": true
        }
      }
    ]
  }
}
```

### 2. Theme Pack (`manifest.json` + `theme.css`)

**`manifest.json`**

```json
{
  "id": "com.example.nord-theme",
  "name": "Nord Palette",
  "version": "1.0.0",
  "apiVersion": 1,
  "kind": "declarative",
  "description": "Cool Arctic color tokens for SwiftPane",
  "maintainer": "Example Org",
  "contributes": {
    "themes": [
      {
        "id": "nord-dark",
        "label": "Nord Dark",
        "base": "dark",
        "cssFile": "theme.css"
      }
    ]
  }
}
```

**`theme.css`**

```css
:root {
  --bg-app: #2e3440;
  --bg-surface: #3b4252;
  --bg-surface-subtle: #353c4a;
  --bg-sidebar: #2e3440;
  --text-primary: #eceff4;
  --text-secondary: #d8dee9;
  --accent: #88c0d0;
  --accent-hover: #8fbcbb;
}
```

---

## Security & Isolation Guarantees

- **Zero Startup Overhead**: Only `manifest.json` metadata is read on startup; external commands only spawn when explicitly clicked.
- **No Shell Execution**: Programs are launched directly with `Command::new(program).args(args)`.
- **Job Object & Bulkhead (`detached: false`)**: Non-detached commands run with `CREATE_NO_WINDOW`, `PluginBulkhead` concurrency limits (max 2 concurrent commands), `256 KB` stdout/stderr bounds, `1s–30s` timeout enforcement, and Windows Job Object `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`.
- **Safe Mode**: Launching with `--safe-mode` disables all plugins and themes immediately.
- **Upcoming Extension Tiers**: SwiftPane already exposes a unified `DirectoryProvider` / `ProviderRegistry` foundation (`src-tauri/src/vfs/`, `src/lib/directoryProvider.ts`) for future **L1 Web Worker script plugins** (custom Quick Previewers and visible-row columns) and **L2 VFS providers** (Archive / SFTP / WebDAV).
