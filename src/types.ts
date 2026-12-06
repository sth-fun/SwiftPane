export const ALL_PANE_IDS = [
  "left",
  "right",
  "bottomLeft",
  "bottomRight",
] as const;
export type PaneId = (typeof ALL_PANE_IDS)[number];
export type PaneLayout =
  | "single"
  | "dual-horizontal"
  | "dual-vertical"
  | "grid";
export type ThemeMode = "system" | "light" | "dark";
export type DensityMode = "comfortable" | "compact";
export type ViewMode = "details" | "grid-medium" | "grid-large";
export type BuiltinLocaleCode = "en" | "zh-CN" | "zh-TW" | "ja";
export type LocaleCode = BuiltinLocaleCode | (string & {});
export type ColumnKey =
  | "name"
  | "created"
  | "modified"
  | "accessed"
  | "extension"
  | "file_type"
  | "size"
  | "attributes"
  | "sync_status";
export type SortField = ColumnKey;
export type SortDirection = "asc" | "desc";
export type DateFormatMode = "standard" | "seconds" | "relative";
export type SizeFormatMode = "auto" | "kb" | "bytes";
export type SyncStatus = "" | "cloud" | "available" | "pinned";
export type SettingsTab =
  | "general"
  | "appearance"
  | "toolbar"
  | "contextMenu"
  | "columns"
  | "shortcuts"
  | "plugins"
  | "about";
export type ToolbarDisplayMode = "icons" | "icons-labels";
export type ToolbarActionId =
  | "new-folder"
  | "new-file"
  | "cut"
  | "copy"
  | "paste"
  | "rename"
  | "delete"
  | "copy-to-other"
  | "move-to-other"
  | "preview"
  | "copy-path"
  | "open-terminal"
  | "toggle-hidden"
  | "properties";
export type ToolbarItem = ToolbarActionId | "separator";
export type ContextMenuActionId =
  | "open"
  | "browse-archive"
  | "open-with"
  | "quick-preview"
  | "open-other-pane"
  | "open-new-tab"
  | "cut"
  | "copy"
  | "paste"
  | "copy-path"
  | "open-terminal"
  | "pin-sidebar"
  | "new-folder"
  | "new-file"
  | "rename"
  | "delete"
  | "properties"
  | "show-more-options";
export type ContextMenuItem =
  | ContextMenuActionId
  | "plugins"
  | "separator"
  | `plugin:${string}`;

export const VIRTUAL_HOME = "swiftpane://home";
export const VIRTUAL_RECYCLE_BIN = "swiftpane://recycle-bin";

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  isHidden: boolean;
  isSystem: boolean;
  size: number;
  createdMs: number;
  modifiedMs: number;
  accessedMs: number;
  extension: string;
  fileType: string;
  attributes: number;
  syncStatus: SyncStatus;
}

export interface DirectoryListing {
  path: string;
  entries: FileEntry[];
  totalCount: number;
  totalSize: number;
}

export interface DriveInfo {
  letter: string;
  path: string;
  label: string;
  displayName: string;
  isSystem: boolean;
  driveType: string;
  totalBytes: number;
  freeBytes: number;
}

export interface KnownFolderInfo {
  id: string;
  name: string;
  path: string;
}

export interface WslDistro {
  name: string;
  path: string;
}

export interface TerminalProfile {
  id: string;
  label: string;
  kind: "powershell" | "pwsh" | "cmd" | "wsl";
}

export interface NetworkEntry {
  name: string;
  path: string;
  kind: string;
}

export interface RecycleBinEntry {
  name: string;
  originalPath: string;
  recyclePath: string;
  deletedMs: number;
  size: number;
  isDir: boolean;
}

export interface ClipboardState {
  paths: string[];
  isCut: boolean;
}

export type PreviewData =
  | {
      kind: "image";
      url: string;
      size: number;
      fileType: string;
    }
  | {
      kind: "text";
      content: string;
      encoding: string;
      language: string;
      truncated: boolean;
      totalBytes: number;
      isMarkdown: boolean;
      isJson: boolean;
    }
  | {
      kind: "binary";
      size: number;
      createdMs: number;
      modifiedMs: number;
      fileType: string;
      isCloudPlaceholder?: boolean;
    };

export interface PinnedCustomItem {
  id: string;
  name: string;
  path: string;
}

export interface TabState {
  id: string;
  path: string;
  title: string;
  history: string[];
  historyIndex: number;
  filter: string;
  sortField: SortField;
  sortDirection: SortDirection;
  viewMode: ViewMode;
}

export interface ClosedTabRecord {
  path: string;
  history: string[];
  historyIndex: number;
  sortField: SortField;
  sortDirection: SortDirection;
  viewMode: ViewMode;
  insertIndex: number;
}

export interface PaneRuntime {
  entries: FileEntry[];
  loading: boolean;
  error: string | null;
  selectedPaths: string[];
  anchorPath: string | null;
  focusedPath: string | null;
}

export interface ContextMenuTarget {
  x: number;
  y: number;
  paneId: PaneId;
  cwd: string;
  entries: FileEntry[];
  isBlankArea: boolean;
}

export interface FolderViewPrefs {
  sortField?: SortField;
  sortDirection?: SortDirection;
  viewMode?: ViewMode;
  updatedAt: number;
}

export interface AppInfo {
  version: string;
  buildNumber: string;
  tauriVersion: string;
  arch: string;
  os: string;
}

export interface AutostartState {
  enabled: boolean;
  startMinimized: boolean;
}

export interface UpdateCheckResult {
  updateAvailable: boolean;
  currentVersion: string;
  currentBuild: number;
  latestVersion: string;
  latestBuild: number;
  releaseName: string;
  publishedAt: string;
  releaseUrl: string;
  assetName: string;
  assetSize: number;
  downloadUrl: string;
  sha256: string;
  canSelfUpdate: boolean;
}

export type UpdateStage =
  | "downloading"
  | "verifying"
  | "installing"
  | "restarting";

export interface UpdateProgress {
  stage: UpdateStage;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
}

export type UpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "up-to-date"
  | UpdateStage
  | "error";

export interface ProviderCapabilities {
  list: boolean;
  watch: boolean;
  readFile: boolean;
  write: boolean;
  rename: boolean;
  delete: boolean;
  trash: boolean;
  properties: boolean;
  openTerminal: boolean;
  nativeContextMenu: boolean;
  openExternal: boolean;
}

export interface ProviderInfo {
  id: string;
  schemes: string[];
  displayName: string;
  isBuiltin: boolean;
  capabilities: ProviderCapabilities;
}
