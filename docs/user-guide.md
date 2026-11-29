[← Back to README](../README.md)

# User Guide

This guide covers daily usage, workspace features, Windows integration, and keyboard shortcuts in **SwiftPane**.

---

## Workspace Navigation

### Single & Dual-Pane Layouts
- Toggle between **Single-Pane** and **Dual-Pane** modes at any time using `F3`, `Ctrl+\`, or the layout button in the title bar.
- Drag the center split divider to resize left and right panes freely; tabs and active folder paths persist across sessions.
- Click inside a pane or press `Tab` (in Dual-Pane mode) to switch the active focus target for keyboard commands and shortcuts.

### Multi-Tab Browsing
- Open new tabs with `Ctrl+T` or the `+` button, close tabs with `Ctrl+W`, and cycle between tabs with `Ctrl+Tab` / `Ctrl+Shift+Tab`.
- **Middle-click** any folder in the file list or sidebar to open it directly in a background/new tab.
- **Double-click** an empty region inside the file list (or press `Backspace` / `Alt+Up`) to navigate to the parent directory.

### Address Bar & Live Filter
- Focus the editable address bar with `Ctrl+L` or `Alt+D`. Environment variables such as `%USERPROFILE%`, `%LOCALAPPDATA%`, or `%TEMP%` expand automatically on submit.
- Press `Ctrl+F` to focus the per-tab filter box and narrow visible entries instantaneously in memory.

### Non-Blocking Sidebar
- **Home**: Quick-access landing view with pinned folders and drives.
- **Pinned**: Preconfigured Windows known folders (**Desktop**, **Downloads**, **Documents**, **Pictures**, **Music**, **Videos**), custom pinned directories, and **Recycle Bin**.
- **Drives**: Expandable lazy folder tree with bounded-timeout probing so sleeping or slow HDDs never freeze the UI; supports drive eject and network share disconnect.
- **Network & WSL**: Discovers mapped network shares and installed WSL distributions automatically (filtering internal runtime distributions such as Docker Desktop helpers).
- **Recent**: Tracks recently visited folders with per-item removal or one-click clear.

---

## File Operations and Shell Integration

### Native Win32 Operations & Clipboard
- File copy, move, rename, recycle, and permanent delete run through Windows `IFileOperation` so OS progress dialogs, conflict resolution, and cloud-file semantics work natively.
- Clipboard actions (`Ctrl+C`, `Ctrl+X`, `Ctrl+V`) sync `CF_HDROP` and `Preferred DropEffect` directly with Windows Explorer and other desktop applications.
- Use `F5` (Copy) and `F6` (Move) in Dual-Pane mode to transfer selected items directly to the opposite pane's active folder.

### Drag-and-Drop
- Drag files and folders between panes, onto folder tabs, or onto pinned sidebar destinations.
- Drop files from Windows Explorer/Desktop into SwiftPane, or drag items out of SwiftPane to external Windows apps via native OLE drag (`tauri-plugin-drag`).

### Crash-Isolated Context Menu
- **Regular Right-Click**: Opens SwiftPane's instant, self-drawn Windows 11 Fluent context menu — zero latency and immune to buggy third-party shell extensions.
- **`Shift + Right-Click`** (or selecting **Show more options (System)**): Launches the full Windows Shell `IContextMenu2/3` popup on an isolated STA thread when you need third-party shell verbs.

### Native Recycle Bin & Terminal Launcher
- Open **Recycle Bin** from the sidebar to inspect deleted items (original location, deletion date, size parsed from `$Recycle.Bin` `$I*` metadata), restore selected entries, or empty the bin.
- Open the active directory directly in your configured terminal (**PowerShell 7 `pwsh`**, **Windows PowerShell**, **CMD**, or **WSL**) from the toolbar or context menu.

---

## Quick Preview

Press `Space` on any focused file to open the centered **Quick Preview** overlay (`ArrowUp` / `ArrowDown` steps through files without leaving the preview):

- **Images**: Streamed directly via custom protocol URLs without Base64 IPC overhead.
- **JSON**: View both pretty-formatted and raw JSON source.
- **Markdown**: Toggle between sanitized rendered HTML and raw Markdown source.
- **Code & Plain Text**: Bounded preview reads with automatic `UTF-8` (with/without BOM), `UTF-16`, and legacy `GB18030` CJK encoding detection.
- **Cloud Placeholder Safety**: Dehydrated OneDrive/cloud placeholders are skipped rather than accidentally triggering background downloads during text preview.

---

## Customization and System Tray

Open **Settings** from the title bar gear icon to customize SwiftPane:

- **General**: Startup behavior, close-to-tray behavior, preferred terminal shell, and customizable global hotkey (`Alt+E` by default to show/hide the window).
- **Appearance**: Choose **Light**, **Dark**, or **Follow System** theme.
- **Columns & Toolbar**: Configure visible file metadata columns (including `Date Created`, `Date Modified`, `Date Accessed`, `Extension`, `Type`, `Size`, `Attributes`, `Sync Status`) and toolbar actions.
- **Shortcuts**: View and customize keyboard bindings directly in-app under **Settings → Shortcuts**.
- **About & Diagnostics**: Check app version/runtime details or click **Copy System Info** under **Settings → About** when filing bug reports.

---

## Keyboard and Mouse Shortcuts

Default bindings registered in [`useKeyboardShortcuts.ts`](../src/hooks/useKeyboardShortcuts.ts) and the application shell (customizable in **Settings → Shortcuts**):

| Shortcut | Action |
| :--- | :--- |
| `Tab` | Switch focus between Left and Right pane (Dual-Pane mode) |
| `F3` / `Ctrl+\` | Toggle Single / Dual-Pane layout |
| `Ctrl+T` / `Ctrl+W` | Open new tab / Close active tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Cycle next / previous tab in active pane |
| `Middle-click` folder | Open folder in a new tab |
| `Alt+Left` / `Alt+Right` | Navigate History Back / Forward |
| `Alt+Up` / `Backspace` / `Double-click blank area` | Navigate to parent folder |
| `Ctrl+L` / `Alt+D` | Focus address bar (supports `%ENV%` variables) |
| `Ctrl+F` | Focus live folder filter |
| `Ctrl+R` | Refresh active pane |
| `Ctrl+Shift+N` | Create new folder |
| `Ctrl+A` | Select all visible items |
| `ArrowUp` / `ArrowDown` / `Home` / `End` | Move row selection (`Shift` extends range) |
| `Enter` | Open focused folder or launch file |
| `Space` | Toggle Quick Preview (`Up` / `Down` to step files) |
| `F2` | Inline rename selected item |
| `F5` / `F6` | Copy / Move selection to opposite pane |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / Cut / Paste (Windows Clipboard sync) |
| `Del` / `Shift+Del` | Move to Recycle Bin / Permanent delete |
| `Shift + Right-click` | Open native Windows Shell context menu |
| `Alt+E` | Global toggle show / hide window (customizable) |
