import type {
  CommunityLocaleInfo,
  PluginSettingValue,
  PluginsOverview,
  ResolvedIconPackData,
} from "../plugins/types";
import type { StateCreator } from "zustand";
import type {
  ClosedTabRecord,
  ColumnKey,
  ContextMenuItem,
  ContextMenuTarget,
  DateFormatMode,
  DensityMode,
  DriveInfo,
  FileEntry,
  FolderViewPrefs,
  KnownFolderInfo,
  LocaleCode,
  NetworkEntry,
  PaneId,
  PaneLayout,
  PaneRuntime,
  PinnedCustomItem,
  SizeFormatMode,
  SortDirection,
  SortField,
  TabState,
  TerminalProfile,
  ThemeMode,
  ToolbarDisplayMode,
  ToolbarItem,
  UpdateCheckResult,
  UpdateProgress,
  UpdateStatus,
  ViewMode,
  WslDistro,
} from "../types";

export interface DragOperationState {
  active: boolean;
  sourcePane: PaneId;
  paths: string[];
  x: number;
  y: number;
  startX: number;
  startY: number;
  hoverTargetPath: string | null;
  hoverPane: PaneId | null;
  hoverPinSection: boolean;
  handedOffToOs: boolean;
}

export interface TypeAheadState {
  paneId: PaneId;
  query: string;
  matched: boolean;
}

export interface AppState {
  // Persisted settings & layout
  theme: ThemeMode;
  density: DensityMode;
  locale: LocaleCode;
  paneLayout: PaneLayout;
  isDualPane: boolean;
  splitRatio: number;
  verticalSplitRatio: number;
  sidebarWidth: number;
  showHidden: boolean;
  foldersFirst: boolean;
  doubleClickBlankToGoUp: boolean;
  minimizeToTray: boolean;
  autoCheckUpdates: boolean;
  globalShortcut: string;
  defaultTerminal: string;
  visibleColumns: ColumnKey[];
  columnWidths: Record<ColumnKey, number>;
  hiddenPluginColumns: string[];
  pluginColumnWidths: Record<string, number>;
  activeIconPackKey: string | null;
  communityLocaleKey: string | null;
  dateFormat: DateFormatMode;
  sizeFormat: SizeFormatMode;
  rememberFolderSort: boolean;
  defaultSortField: SortField;
  defaultSortDirection: SortDirection;
  defaultViewMode: ViewMode;
  folderPrefs: Record<string, FolderViewPrefs>;
  customPinned: PinnedCustomItem[];
  hiddenKnownIds: string[];
  recentEnabled: boolean;
  recentLimit: number;
  recentPaths: string[];
  toolbarEnabled: boolean;
  toolbarDisplayMode: ToolbarDisplayMode;
  toolbarItems: ToolbarItem[];
  contextMenuItems: ContextMenuItem[];
  hiddenContextMenuPlugins: string[];
  activePane: PaneId;
  tabs: Record<PaneId, TabState[]>;
  activeTabId: Record<PaneId, string>;

  // Ephemeral runtime state
  knownFolders: KnownFolderInfo[];
  drives: DriveInfo[];
  wslDistros: WslDistro[];
  networkEntries: NetworkEntry[];
  availableTerminals: TerminalProfile[];
  paneRuntime: Record<PaneId, PaneRuntime>;
  closedTabs: Record<PaneId, ClosedTabRecord[]>;
  previewTarget: { paneId: PaneId; entry: FileEntry } | null;
  contextMenu: ContextMenuTarget | null;
  renamingPath: { paneId: PaneId; path: string } | null;
  typeAhead: TypeAheadState | null;
  dragState: DragOperationState | null;
  overlayModalOpen: boolean;
  toastMessage: { id: number; text: string; kind: "info" | "error" } | null;
  fsRevision: number;
  lastFsChangedPath: string | null;
  updateStatus: UpdateStatus;
  updateInfo: UpdateCheckResult | null;
  updateProgress: UpdateProgress | null;
  updateError: string | null;
  pluginsOverview: PluginsOverview | null;
  activeIconPack: ResolvedIconPackData | null;
  activePluginThemeKey: string | null;
  communityLocales: CommunityLocaleInfo[];

  // Actions
  setTheme: (theme: ThemeMode) => void;
  setDensity: (density: DensityMode) => void;
  setLocale: (locale: LocaleCode) => void;
  setPaneLayout: (layout: PaneLayout) => void;
  setIsDualPane: (dual: boolean) => void;
  toggleDualPane: () => void;
  setSplitRatio: (ratio: number) => void;
  setVerticalSplitRatio: (ratio: number) => void;
  setShowHidden: (show: boolean) => void;
  setFoldersFirst: (val: boolean) => void;
  setDoubleClickBlankToGoUp: (val: boolean) => void;
  setMinimizeToTray: (val: boolean) => void;
  setAutoCheckUpdates: (val: boolean) => void;
  setGlobalShortcut: (shortcut: string) => Promise<void>;
  setDefaultTerminal: (terminalId: string) => void;
  loadAvailableTerminals: () => Promise<void>;
  setToolbarEnabled: (enabled: boolean) => void;
  setToolbarDisplayMode: (mode: ToolbarDisplayMode) => void;
  setToolbarItems: (items: ToolbarItem[]) => void;
  resetToolbarItems: () => void;
  setContextMenuItems: (items: ContextMenuItem[]) => void;
  setHiddenContextMenuPlugins: (pluginIds: string[]) => void;
  resetContextMenuItems: () => void;
  toggleColumn: (col: ColumnKey) => void;
  setVisibleColumns: (cols: ColumnKey[]) => void;
  reorderColumn: (fromIdx: number, toIdx: number) => void;
  setColumnWidth: (col: ColumnKey, width: number) => void;
  setColumnWidths: (widths: Record<ColumnKey, number>) => void;
  resetColumnWidths: () => void;
  resetColumns: () => void;
  togglePluginColumn: (fullKey: string) => void;
  setPluginColumnWidth: (fullKey: string, width: number) => void;
  setActiveIconPackKey: (key: string | null) => void;
  setDateFormat: (mode: DateFormatMode) => void;
  setSizeFormat: (mode: SizeFormatMode) => void;
  setRememberFolderSort: (enabled: boolean) => void;
  setDefaultSort: (field: SortField, direction: SortDirection) => void;
  setDefaultViewMode: (mode: ViewMode) => void;
  resetFolderSort: (path: string) => void;
  resetFolderViewMode: (path: string) => void;
  clearFolderPrefs: () => void;
  setActivePane: (pane: PaneId) => void;

  loadSystemSidebar: () => Promise<void>;
  refreshDrives: () => Promise<void>;
  getActiveTab: (pane: PaneId) => TabState;
  navigatePane: (
    pane: PaneId,
    path: string,
    pushHistory?: boolean,
    expandEnv?: boolean
  ) => Promise<void>;
  refreshPane: (pane: PaneId) => Promise<void>;
  goBack: (pane: PaneId) => Promise<void>;
  goForward: (pane: PaneId) => Promise<void>;
  openNewTab: (pane: PaneId, path?: string, activate?: boolean) => Promise<void>;
  closeTab: (pane: PaneId, tabId: string) => void;
  reopenClosedTab: (pane: PaneId) => Promise<boolean>;
  switchTab: (pane: PaneId, tabId: string) => Promise<void>;
  setTabFilter: (pane: PaneId, filter: string) => void;
  setTabSort: (pane: PaneId, field: SortField) => void;
  setTabViewMode: (pane: PaneId, viewMode: ViewMode) => void;

  setSelection: (
    pane: PaneId,
    selectedPaths: string[],
    focusedPath?: string | null,
    anchorPath?: string | null
  ) => void;
  pinFolder: (name: string, path: string) => boolean;
  unpinFolder: (path: string) => void;
  setRecentEnabled: (enabled: boolean) => void;
  setRecentLimit: (limit: number) => void;
  removeRecentPath: (path: string) => void;
  clearRecentPaths: () => void;
  setPreviewTarget: (target: { paneId: PaneId; entry: FileEntry } | null) => void;
  setContextMenu: (menu: ContextMenuTarget | null) => void;
  setRenamingPath: (val: { paneId: PaneId; path: string } | null) => void;
  setTypeAhead: (val: TypeAheadState | null) => void;
  setDragState: (state: DragOperationState | null) => void;
  setOverlayModalOpen: (open: boolean) => void;
  showToast: (text: string, kind?: "info" | "error") => void;
  notifyFsChanged: (changedPath?: string | null) => void;
  shouldHandleFsEvent: (pane: PaneId, path: string) => boolean;
  pruneDeletedPaths: (deletedPaths: string[]) => void;
  remapMovedPaths: (sources: string[], destDir: string) => void;
  remapRenamedPath: (oldPath: string, newName: string) => void;
  checkForUpdates: (options?: { silent?: boolean }) => Promise<void>;
  setUpdateProgress: (progress: UpdateProgress) => void;
  installUpdate: () => Promise<void>;
  clearTransientUpdateFeedback: () => void;
  loadPlugins: () => Promise<void>;
  reloadPlugins: () => Promise<void>;
  setPluginEnabled: (pluginId: string, enabled: boolean) => Promise<void>;
  savePluginSettings: (
    pluginId: string,
    settings: Record<string, PluginSettingValue>
  ) => Promise<boolean>;
  installPluginZip: (bytes: number[]) => Promise<boolean>;
  uninstallPlugin: (pluginId: string, removeData: boolean) => Promise<boolean>;
  applyIconPack: (key: string | null) => Promise<void>;
  applyPluginTheme: (key: string | null) => Promise<void>;
}

export type AppSlice<T> = StateCreator<AppState, [], [], T>;
