import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  COLUMN_MAP,
  DEFAULT_COLUMN_WIDTHS,
  DEFAULT_VISIBLE_COLUMNS,
  mergeColumnWidths,
  sanitizeVisibleColumns,
} from "../lib/columns";
import {
  clearFolderSortEntry,
  findKnownFolderByPath,
  isVirtualPath,
  normalizeFolderKey,
  resolveFolderSort,
  sanitizeFolderPrefs,
  touchFolderPref,
  upsertFolderSort,
} from "../lib/folderPrefs";
import { getParentPath, getTabTitle } from "../lib/format";
import { DEFAULT_TOOLBAR_ITEMS } from "../lib/toolbarActions";
import { api } from "../lib/tauri";
import {
  VIRTUAL_HOME,
  VIRTUAL_RECYCLE_BIN,
  type ColumnKey,
  type ContextMenuTarget,
  type DateFormatMode,
  type DensityMode,
  type DriveInfo,
  type FileEntry,
  type FolderViewPrefs,
  type KnownFolderInfo,
  type LocaleCode,
  type NetworkEntry,
  type PaneId,
  type PaneRuntime,
  type PinnedCustomItem,
  type SizeFormatMode,
  type SortDirection,
  type SortField,
  type TabState,
  type TerminalProfile,
  type ThemeMode,
  type ToolbarDisplayMode,
  type ToolbarItem,
  type WslDistro,
} from "../types";

const FALLBACK_TERMINALS: TerminalProfile[] = [
  { id: "powershell", label: "Windows PowerShell", kind: "powershell" },
  { id: "cmd", label: "Command Prompt (CMD)", kind: "cmd" },
];

function makeTab(
  path: string,
  sortField: SortField = "name",
  sortDirection: SortDirection = "asc"
): TabState {
  return {
    id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
    path,
    title: getTabTitle(path),
    history: [path],
    historyIndex: 0,
    filter: "",
    sortField,
    sortDirection,
  };
}

function joinChildPath(parent: string, name: string): string {
  if (!parent) return name;
  return parent.endsWith("\\") || parent.endsWith("/")
    ? `${parent}${name}`
    : `${parent}\\${name}`;
}

function replacePathPrefix(
  rawPath: string,
  oldKey: string,
  newBasePath: string
): string | null {
  const key = normalizeFolderKey(rawPath);
  if (!key) return null;
  if (key === oldKey) return newBasePath;
  const prefix = oldKey.endsWith("\\") ? oldKey : `${oldKey}\\`;
  if (!key.startsWith(prefix)) return null;
  const normRaw = rawPath.trim().replace(/\//g, "\\");
  const rest = normRaw.slice(prefix.length).replace(/\\+$/, "");
  return rest ? joinChildPath(newBasePath, rest) : newBasePath;
}

function remapPathRecords(
  recentPaths: string[],
  customPinned: PinnedCustomItem[],
  folderPrefs: Record<string, FolderViewPrefs>,
  mappings: Array<{ oldKey: string; newPath: string; renamedTitle?: string }>
): {
  recentPaths: string[];
  customPinned: PinnedCustomItem[];
  folderPrefs: Record<string, FolderViewPrefs>;
} {
  const nextRecent: string[] = [];
  const seenRecent = new Set<string>();
  for (const rp of recentPaths) {
    let updated = rp;
    for (const m of mappings) {
      const candidate = replacePathPrefix(rp, m.oldKey, m.newPath);
      if (candidate !== null) {
        updated = candidate;
        break;
      }
    }
    const k = normalizeFolderKey(updated);
    if (k && !seenRecent.has(k)) {
      seenRecent.add(k);
      nextRecent.push(updated);
    }
  }

  const nextCustom: PinnedCustomItem[] = [];
  const seenCustom = new Set<string>();
  for (const cp of customPinned) {
    let updatedPath = cp.path;
    let updatedName = cp.name;
    for (const m of mappings) {
      const candidate = replacePathPrefix(cp.path, m.oldKey, m.newPath);
      if (candidate !== null) {
        updatedPath = candidate;
        if (m.renamedTitle && normalizeFolderKey(cp.path) === m.oldKey) {
          updatedName = m.renamedTitle;
        }
        break;
      }
    }
    const k = normalizeFolderKey(updatedPath);
    if (k && !seenCustom.has(k)) {
      seenCustom.add(k);
      nextCustom.push({ ...cp, name: updatedName, path: updatedPath });
    }
  }

  const nextPrefs: Record<string, FolderViewPrefs> = {};
  for (const [prefKey, prefVal] of Object.entries(folderPrefs)) {
    let mappedKey = prefKey;
    for (const m of mappings) {
      const candidate = replacePathPrefix(prefKey, m.oldKey, m.newPath);
      if (candidate !== null) {
        mappedKey = normalizeFolderKey(candidate) || prefKey;
        break;
      }
    }
    nextPrefs[mappedKey] = prefVal;
  }

  return {
    recentPaths: nextRecent,
    customPinned: nextCustom,
    folderPrefs: nextPrefs,
  };
}

function syncAllPaneTabsSort(
  tabs: Record<PaneId, TabState[]>,
  rememberFolderSort: boolean,
  folderPrefs: Record<string, FolderViewPrefs>,
  defaultField: SortField,
  defaultDirection: SortDirection
): Record<PaneId, TabState[]> {
  const nextTabs = { ...tabs };
  for (const paneKey of Object.keys(nextTabs) as PaneId[]) {
    nextTabs[paneKey] = nextTabs[paneKey].map((tab) => {
      const resolved = rememberFolderSort
        ? resolveFolderSort(tab.path, folderPrefs, defaultField, defaultDirection)
        : { sortField: defaultField, sortDirection: defaultDirection };
      if (
        tab.sortField === resolved.sortField &&
        tab.sortDirection === resolved.sortDirection
      ) {
        return tab;
      }
      return {
        ...tab,
        sortField: resolved.sortField,
        sortDirection: resolved.sortDirection,
      };
    });
  }
  return nextTabs;
}

const emptyRuntime = (): PaneRuntime => ({
  entries: [],
  loading: false,
  error: null,
  selectedPaths: [],
  anchorPath: null,
  focusedPath: null,
});

const paneScanSeq: Record<PaneId, number> = { left: 0, right: 0 };
let toastSeq = 0;
let drivesRefreshInFlight: Promise<void> | null = null;
const lastPaneRefresh: Record<PaneId, { pathKey: string; at: number }> = {
  left: { pathKey: "", at: 0 },
  right: { pathKey: "", at: 0 },
};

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

interface AppState {
  // Persisted settings & layout
  theme: ThemeMode;
  density: DensityMode;
  locale: LocaleCode;
  isDualPane: boolean;
  splitRatio: number;
  sidebarWidth: number;
  showHidden: boolean;
  foldersFirst: boolean;
  doubleClickBlankToGoUp: boolean;
  minimizeToTray: boolean;
  globalShortcut: string;
  defaultTerminal: string;
  visibleColumns: ColumnKey[];
  columnWidths: Record<ColumnKey, number>;
  dateFormat: DateFormatMode;
  sizeFormat: SizeFormatMode;
  rememberFolderSort: boolean;
  defaultSortField: SortField;
  defaultSortDirection: SortDirection;
  folderPrefs: Record<string, FolderViewPrefs>;
  customPinned: PinnedCustomItem[];
  hiddenKnownIds: string[];
  recentEnabled: boolean;
  recentLimit: number;
  recentPaths: string[];
  toolbarEnabled: boolean;
  toolbarDisplayMode: ToolbarDisplayMode;
  toolbarItems: ToolbarItem[];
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
  previewTarget: { paneId: PaneId; entry: FileEntry } | null;
  contextMenu: ContextMenuTarget | null;
  renamingPath: { paneId: PaneId; path: string } | null;
  dragState: DragOperationState | null;
  toastMessage: { id: number; text: string; kind: "info" | "error" } | null;
  fsRevision: number;
  lastFsChangedPath: string | null;

  // Actions
  setTheme: (theme: ThemeMode) => void;
  setDensity: (density: DensityMode) => void;
  setIsDualPane: (dual: boolean) => void;
  toggleDualPane: () => void;
  setSplitRatio: (ratio: number) => void;
  setShowHidden: (show: boolean) => void;
  setFoldersFirst: (val: boolean) => void;
  setDoubleClickBlankToGoUp: (val: boolean) => void;
  setMinimizeToTray: (val: boolean) => void;
  setGlobalShortcut: (shortcut: string) => Promise<void>;
  setDefaultTerminal: (terminalId: string) => void;
  loadAvailableTerminals: () => Promise<void>;
  setToolbarEnabled: (enabled: boolean) => void;
  setToolbarDisplayMode: (mode: ToolbarDisplayMode) => void;
  setToolbarItems: (items: ToolbarItem[]) => void;
  resetToolbarItems: () => void;
  toggleColumn: (col: ColumnKey) => void;
  setVisibleColumns: (cols: ColumnKey[]) => void;
  reorderColumn: (fromIdx: number, toIdx: number) => void;
  setColumnWidth: (col: ColumnKey, width: number) => void;
  setColumnWidths: (widths: Record<ColumnKey, number>) => void;
  resetColumnWidths: () => void;
  resetColumns: () => void;
  setDateFormat: (mode: DateFormatMode) => void;
  setSizeFormat: (mode: SizeFormatMode) => void;
  setRememberFolderSort: (enabled: boolean) => void;
  setDefaultSort: (field: SortField, direction: SortDirection) => void;
  resetFolderSort: (path: string) => void;
  clearFolderPrefs: () => void;
  setActivePane: (pane: PaneId) => void;

  loadSystemSidebar: () => Promise<void>;
  refreshDrives: () => Promise<void>;
  getActiveTab: (pane: PaneId) => TabState;
  navigatePane: (pane: PaneId, path: string, pushHistory?: boolean) => Promise<void>;
  refreshPane: (pane: PaneId) => Promise<void>;
  goBack: (pane: PaneId) => Promise<void>;
  goForward: (pane: PaneId) => Promise<void>;
  openNewTab: (pane: PaneId, path?: string, activate?: boolean) => Promise<void>;
  closeTab: (pane: PaneId, tabId: string) => void;
  switchTab: (pane: PaneId, tabId: string) => Promise<void>;
  setTabFilter: (pane: PaneId, filter: string) => void;
  setTabSort: (pane: PaneId, field: SortField) => void;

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
  setDragState: (state: DragOperationState | null) => void;
  showToast: (text: string, kind?: "info" | "error") => void;
  notifyFsChanged: (changedPath?: string | null) => void;
  shouldHandleFsEvent: (pane: PaneId, path: string) => boolean;
  pruneDeletedPaths: (deletedPaths: string[]) => void;
  remapMovedPaths: (sources: string[], destDir: string) => void;
  remapRenamedPath: (oldPath: string, newName: string) => void;
}

const initialLeftTab = makeTab(VIRTUAL_HOME);
const initialRightTab = makeTab(VIRTUAL_HOME);

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      theme: "system",
      density: "comfortable",
      locale: "en",
      isDualPane: true,
      splitRatio: 0.5,
      sidebarWidth: 224,
      showHidden: false,
      foldersFirst: true,
      doubleClickBlankToGoUp: true,
      minimizeToTray: true,
      globalShortcut: "Alt+E",
      defaultTerminal: "powershell",
      visibleColumns: DEFAULT_VISIBLE_COLUMNS,
      columnWidths: { ...DEFAULT_COLUMN_WIDTHS },
      dateFormat: "standard",
      sizeFormat: "auto",
      rememberFolderSort: true,
      defaultSortField: "name",
      defaultSortDirection: "asc",
      folderPrefs: {},
      customPinned: [],
      hiddenKnownIds: [],
      recentEnabled: true,
      recentLimit: 10,
      recentPaths: [],
      toolbarEnabled: true,
      toolbarDisplayMode: "icons",
      toolbarItems: DEFAULT_TOOLBAR_ITEMS,
      activePane: "left",
      tabs: {
        left: [initialLeftTab],
        right: [initialRightTab],
      },
      activeTabId: {
        left: initialLeftTab.id,
        right: initialRightTab.id,
      },

      knownFolders: [],
      drives: [],
      wslDistros: [],
      networkEntries: [],
      availableTerminals: FALLBACK_TERMINALS,
      paneRuntime: {
        left: emptyRuntime(),
        right: emptyRuntime(),
      },
      previewTarget: null,
      contextMenu: null,
      renamingPath: null,
      dragState: null,
      toastMessage: null,
      fsRevision: 0,
      lastFsChangedPath: null,

      setTheme: (theme) => set({ theme }),
      setDensity: (density) => set({ density }),
      setIsDualPane: (isDualPane) => set({ isDualPane }),
      toggleDualPane: () =>
        set((s) => ({
          isDualPane: !s.isDualPane,
          activePane: !s.isDualPane ? s.activePane : "left",
        })),
      setSplitRatio: (splitRatio) =>
        set({ splitRatio: Math.max(0.22, Math.min(0.78, splitRatio)) }),
      setShowHidden: (showHidden) => {
        set({ showHidden });
        void get().refreshPane("left");
        void get().refreshPane("right");
      },
      setFoldersFirst: (foldersFirst) => set({ foldersFirst }),
      setDoubleClickBlankToGoUp: (doubleClickBlankToGoUp) =>
        set({ doubleClickBlankToGoUp }),
      setRecentEnabled: (recentEnabled) => set({ recentEnabled }),
      setRecentLimit: (limit) =>
        set((s) => {
          const clamped = Math.max(1, Math.min(50, Math.round(limit)));
          return {
            recentLimit: clamped,
            recentPaths: s.recentPaths.slice(0, clamped),
          };
        }),
      removeRecentPath: (path) =>
        set((s) => ({
          recentPaths: s.recentPaths.filter(
            (p) => p.toLowerCase() !== path.toLowerCase()
          ),
        })),
      clearRecentPaths: () => set({ recentPaths: [] }),
      setMinimizeToTray: (minimizeToTray) => {
        set({ minimizeToTray });
        void api.setMinimizeToTray(minimizeToTray);
      },
      setGlobalShortcut: async (globalShortcut) => {
        await api.setGlobalShortcut(globalShortcut);
        set({ globalShortcut });
      },
      setDefaultTerminal: (defaultTerminal) => set({ defaultTerminal }),
      loadAvailableTerminals: async () => {
        try {
          const list = await api.getAvailableTerminals();
          if (Array.isArray(list) && list.length > 0) {
            set({ availableTerminals: list });
          }
        } catch {
          // ignore
        }
      },
      setToolbarEnabled: (toolbarEnabled) => set({ toolbarEnabled }),
      setToolbarDisplayMode: (toolbarDisplayMode) => set({ toolbarDisplayMode }),
      setToolbarItems: (toolbarItems) => set({ toolbarItems }),
      resetToolbarItems: () => set({ toolbarItems: [...DEFAULT_TOOLBAR_ITEMS] }),
      toggleColumn: (col) => {
        if (col === "name") return;
        set((s) => {
          const current = sanitizeVisibleColumns(s.visibleColumns);
          const exists = current.includes(col);
          const next = exists
            ? current.filter((c) => c !== col)
            : [...current, col];
          return { visibleColumns: next };
        });
      },
      setVisibleColumns: (cols) =>
        set({ visibleColumns: sanitizeVisibleColumns(cols) }),
      reorderColumn: (fromIdx, toIdx) =>
        set((s) => {
          const current = sanitizeVisibleColumns(s.visibleColumns);
          if (
            fromIdx <= 0 ||
            toIdx <= 0 ||
            fromIdx >= current.length ||
            toIdx >= current.length ||
            fromIdx === toIdx
          ) {
            return {};
          }
          const copy = [...current];
          const [moved] = copy.splice(fromIdx, 1);
          copy.splice(toIdx, 0, moved);
          return { visibleColumns: copy };
        }),
      setColumnWidth: (col, width) =>
        set((s) => {
          const meta = COLUMN_MAP[col];
          const clamped = Math.max(
            meta.minWidth,
            Math.min(meta.maxWidth, Math.round(width))
          );
          return {
            columnWidths: {
              ...mergeColumnWidths(s.columnWidths),
              [col]: clamped,
            },
          };
        }),
      setColumnWidths: (widths) =>
        set({ columnWidths: mergeColumnWidths(widths) }),
      resetColumnWidths: () =>
        set({ columnWidths: { ...DEFAULT_COLUMN_WIDTHS } }),
      resetColumns: () =>
        set({
          visibleColumns: [...DEFAULT_VISIBLE_COLUMNS],
          columnWidths: { ...DEFAULT_COLUMN_WIDTHS },
        }),
      setDateFormat: (dateFormat) => set({ dateFormat }),
      setSizeFormat: (sizeFormat) => set({ sizeFormat }),
      setRememberFolderSort: (enabled) =>
        set((s) => ({
          rememberFolderSort: enabled,
          tabs: enabled
            ? syncAllPaneTabsSort(
                s.tabs,
                true,
                s.folderPrefs,
                s.defaultSortField,
                s.defaultSortDirection
              )
            : s.tabs,
        })),
      setDefaultSort: (field, direction) =>
        set((s) => {
          const nextPrefs: Record<string, FolderViewPrefs> = {};
          for (const [key, pref] of Object.entries(s.folderPrefs)) {
            if (pref.sortField === field && pref.sortDirection === direction) {
              continue;
            }
            nextPrefs[key] = pref;
          }
          return {
            defaultSortField: field,
            defaultSortDirection: direction,
            folderPrefs: nextPrefs,
            tabs: s.rememberFolderSort
              ? syncAllPaneTabsSort(s.tabs, true, nextPrefs, field, direction)
              : s.tabs,
          };
        }),
      resetFolderSort: (path) =>
        set((s) => {
          const targetKey = normalizeFolderKey(path);
          if (!targetKey) return {};
          const nextPrefs = clearFolderSortEntry(s.folderPrefs, path);
          const nextTabs = { ...s.tabs };
          for (const paneKey of Object.keys(nextTabs) as PaneId[]) {
            nextTabs[paneKey] = nextTabs[paneKey].map((tab) =>
              normalizeFolderKey(tab.path) === targetKey
                ? {
                    ...tab,
                    sortField: s.defaultSortField,
                    sortDirection: s.defaultSortDirection,
                  }
                : tab
            );
          }
          return { folderPrefs: nextPrefs, tabs: nextTabs };
        }),
      clearFolderPrefs: () =>
        set((s) => ({
          folderPrefs: {},
          tabs: s.rememberFolderSort
            ? syncAllPaneTabsSort(
                s.tabs,
                true,
                {},
                s.defaultSortField,
                s.defaultSortDirection
              )
            : s.tabs,
        })),
      setActivePane: (activePane) => set({ activePane }),

      loadSystemSidebar: async () => {
        // Load fast registry/known folders independently from drive & network probing so slow disks never block sidebar rendering
        void api
          .getKnownFolders()
          .then((knownFolders) =>
            set((s) => {
              const visibleKnownKeys = new Set(
                knownFolders
                  .filter((kf) => !s.hiddenKnownIds.includes(kf.id))
                  .map((kf) => normalizeFolderKey(kf.path))
              );
              const filteredCustom = s.customPinned.filter(
                (cp) => !visibleKnownKeys.has(normalizeFolderKey(cp.path))
              );
              return filteredCustom.length === s.customPinned.length
                ? { knownFolders }
                : { knownFolders, customPinned: filteredCustom };
            })
          )
          .catch(() => {});
        void api.getWslDistros().then((wslDistros) => set({ wslDistros })).catch(() => {});
        void get().refreshDrives();
        void get().loadAvailableTerminals();

        void get().refreshPane("left");
        void get().refreshPane("right");
      },

      refreshDrives: () => {
        if (drivesRefreshInFlight) {
          return drivesRefreshInFlight;
        }
        drivesRefreshInFlight = Promise.allSettled([
          api.getDrives(),
          api.getNetworkLocations(),
        ])
          .then(([drivesRes, netRes]) => {
            const partial: Partial<AppState> = {};
            if (drivesRes.status === "fulfilled") {
              partial.drives = drivesRes.value;
            }
            if (netRes.status === "fulfilled") {
              partial.networkEntries = netRes.value;
            }
            if (partial.drives || partial.networkEntries) {
              set(partial);
            }
          })
          .finally(() => {
            drivesRefreshInFlight = null;
          });
        return drivesRefreshInFlight;
      },

      getActiveTab: (pane) => {
        const state = get();
        const list = state.tabs[pane];
        return list.find((t) => t.id === state.activeTabId[pane]) ?? list[0];
      },

      navigatePane: async (pane, rawPath, pushHistory = true) => {
        let targetPath = rawPath.trim();
        if (!targetPath) return;

        if (!targetPath.startsWith("swiftpane://")) {
          if (targetPath.includes("%")) {
            try {
              targetPath = await api.resolveEnvPath(targetPath);
            } catch {
              // ignore
            }
          }
          targetPath = targetPath.replace(/\//g, "\\");
          if (/^[A-Za-z]:$/.test(targetPath)) {
            targetPath += "\\";
          }
        }

        const seq = ++paneScanSeq[pane];
        const state = get();
        const currentTab = state.getActiveTab(pane);

        set((s) => {
          const isRealDir =
            targetPath !== VIRTUAL_HOME && targetPath !== VIRTUAL_RECYCLE_BIN;

          const updatedTabs = s.tabs[pane].map((tab) => {
            if (tab.id !== currentTab.id) return tab;
            let nextHistory = tab.history;
            let nextIndex = tab.historyIndex;
            if (pushHistory && tab.path !== targetPath) {
              nextHistory = [...tab.history.slice(0, tab.historyIndex + 1), targetPath].slice(-40);
              nextIndex = nextHistory.length - 1;
            }
            const resolved =
              s.rememberFolderSort && isRealDir
                ? resolveFolderSort(
                    targetPath,
                    s.folderPrefs,
                    s.defaultSortField,
                    s.defaultSortDirection
                  )
                : { sortField: tab.sortField, sortDirection: tab.sortDirection };
            return {
              ...tab,
              path: targetPath,
              title: getTabTitle(targetPath),
              history: nextHistory,
              historyIndex: nextIndex,
              filter: "",
              sortField: resolved.sortField,
              sortDirection: resolved.sortDirection,
            };
          });

          const nextFolderPrefs =
            s.rememberFolderSort && isRealDir
              ? touchFolderPref(s.folderPrefs, targetPath)
              : s.folderPrefs;

          const nextRecent =
            isRealDir && s.recentEnabled
              ? [
                  targetPath,
                  ...s.recentPaths.filter(
                    (p) => p.toLowerCase() !== targetPath.toLowerCase()
                  ),
                ].slice(0, s.recentLimit)
              : s.recentPaths;

          return {
            tabs: { ...s.tabs, [pane]: updatedTabs },
            folderPrefs: nextFolderPrefs,
            recentPaths: nextRecent,
            paneRuntime: {
              ...s.paneRuntime,
              [pane]: {
                entries: [],
                loading: isRealDir,
                error: null,
                selectedPaths: [],
                anchorPath: null,
                focusedPath: null,
              },
            },
          };
        });

        void api.watchDirectory(pane, targetPath);

        if (targetPath === VIRTUAL_HOME || targetPath === VIRTUAL_RECYCLE_BIN) {
          set((s) => ({
            paneRuntime: {
              ...s.paneRuntime,
              [pane]: { ...emptyRuntime() },
            },
          }));
          return;
        }

        try {
          const listing = await api.scanDirectory(targetPath, get().showHidden);
          if (paneScanSeq[pane] !== seq || get().getActiveTab(pane).path !== targetPath) {
            return;
          }
          lastPaneRefresh[pane] = {
            pathKey: normalizeFolderKey(targetPath),
            at: Date.now(),
          };
          set((s) => ({
            paneRuntime: {
              ...s.paneRuntime,
              [pane]: {
                entries: listing.entries,
                loading: false,
                error: null,
                selectedPaths: [],
                anchorPath: null,
                focusedPath: null,
              },
            },
          }));
        } catch (err) {
          if (paneScanSeq[pane] !== seq || get().getActiveTab(pane).path !== targetPath) {
            return;
          }
          set((s) => ({
            paneRuntime: {
              ...s.paneRuntime,
              [pane]: {
                entries: [],
                loading: false,
                error: String(err),
                selectedPaths: [],
                anchorPath: null,
                focusedPath: null,
              },
            },
          }));
        }
      },

      refreshPane: async (pane) => {
        const tab = get().getActiveTab(pane);
        if (!tab) return;
        const prevSelected = get().paneRuntime[pane].selectedPaths;
        if (tab.path === VIRTUAL_HOME || tab.path === VIRTUAL_RECYCLE_BIN) {
          void get().refreshDrives();
          return;
        }

        const seq = ++paneScanSeq[pane];
        set((s) => ({
          paneRuntime: {
            ...s.paneRuntime,
            [pane]: { ...s.paneRuntime[pane], loading: true, error: null },
          },
        }));

        try {
          const listing = await api.scanDirectory(tab.path, get().showHidden);
          if (paneScanSeq[pane] !== seq || get().getActiveTab(pane).path !== tab.path) {
            return;
          }
          lastPaneRefresh[pane] = {
            pathKey: normalizeFolderKey(tab.path),
            at: Date.now(),
          };
          const existingSet = new Set(listing.entries.map((e) => e.path));
          const preserved = prevSelected.filter((p) => existingSet.has(p));
          set((s) => ({
            paneRuntime: {
              ...s.paneRuntime,
              [pane]: {
                entries: listing.entries,
                loading: false,
                error: null,
                selectedPaths: preserved,
                anchorPath: preserved[0] ?? null,
                focusedPath: preserved[0] ?? s.paneRuntime[pane].focusedPath,
              },
            },
          }));
        } catch (err) {
          if (paneScanSeq[pane] !== seq) return;
          set((s) => ({
            paneRuntime: {
              ...s.paneRuntime,
              [pane]: {
                entries: [],
                loading: false,
                error: String(err),
                selectedPaths: [],
                anchorPath: null,
                focusedPath: null,
              },
            },
          }));
        }
      },

      goBack: async (pane) => {
        const tab = get().getActiveTab(pane);
        if (tab.historyIndex <= 0) return;
        const nextIdx = tab.historyIndex - 1;
        const target = tab.history[nextIdx];
        set((s) => ({
          tabs: {
            ...s.tabs,
            [pane]: s.tabs[pane].map((t) =>
              t.id === tab.id ? { ...t, historyIndex: nextIdx } : t
            ),
          },
        }));
        await get().navigatePane(pane, target, false);
      },

      goForward: async (pane) => {
        const tab = get().getActiveTab(pane);
        if (tab.historyIndex >= tab.history.length - 1) return;
        const nextIdx = tab.historyIndex + 1;
        const target = tab.history[nextIdx];
        set((s) => ({
          tabs: {
            ...s.tabs,
            [pane]: s.tabs[pane].map((t) =>
              t.id === tab.id ? { ...t, historyIndex: nextIdx } : t
            ),
          },
        }));
        await get().navigatePane(pane, target, false);
      },

      openNewTab: async (pane, path, activate = true) => {
        const state = get();
        const current = state.getActiveTab(pane);
        const targetPath = path ?? current?.path ?? VIRTUAL_HOME;
        const resolved =
          state.rememberFolderSort && !isVirtualPath(targetPath)
            ? resolveFolderSort(
                targetPath,
                state.folderPrefs,
                state.defaultSortField,
                state.defaultSortDirection
              )
            : {
                sortField: state.defaultSortField,
                sortDirection: state.defaultSortDirection,
              };
        const newTab = makeTab(targetPath, resolved.sortField, resolved.sortDirection);
        set((s) => ({
          tabs: { ...s.tabs, [pane]: [...s.tabs[pane], newTab] },
          activeTabId: activate
            ? { ...s.activeTabId, [pane]: newTab.id }
            : s.activeTabId,
        }));
        if (activate) {
          await get().navigatePane(pane, targetPath, false);
        }
      },

      closeTab: (pane, tabId) => {
        const state = get();
        const list = state.tabs[pane];
        if (list.length <= 1) {
          void state.navigatePane(pane, VIRTUAL_HOME, true);
          return;
        }
        const idx = list.findIndex((t) => t.id === tabId);
        const nextList = list.filter((t) => t.id !== tabId);
        let nextActiveId = state.activeTabId[pane];
        if (nextActiveId === tabId) {
          const fallback = nextList[Math.max(0, idx - 1)] ?? nextList[0];
          nextActiveId = fallback.id;
        }
        set((s) => ({
          tabs: { ...s.tabs, [pane]: nextList },
          activeTabId: { ...s.activeTabId, [pane]: nextActiveId },
        }));
        const activeTab = nextList.find((t) => t.id === nextActiveId);
        if (activeTab) {
          void get().navigatePane(pane, activeTab.path, false);
        }
      },

      switchTab: async (pane, tabId) => {
        const tab = get().tabs[pane].find((t) => t.id === tabId);
        if (!tab) return;
        set((s) => ({
          activePane: pane,
          activeTabId: { ...s.activeTabId, [pane]: tabId },
        }));
        await get().navigatePane(pane, tab.path, false);
      },

      setTabFilter: (pane, filter) => {
        const activeId = get().activeTabId[pane];
        set((s) => ({
          tabs: {
            ...s.tabs,
            [pane]: s.tabs[pane].map((t) =>
              t.id === activeId ? { ...t, filter } : t
            ),
          },
        }));
      },

      setTabSort: (pane, field) => {
        set((s) => {
          const activeId = s.activeTabId[pane];
          const activeTab =
            s.tabs[pane].find((t) => t.id === activeId) ?? s.tabs[pane][0];
          if (!activeTab) return {};
          const direction: SortDirection =
            activeTab.sortField === field
              ? activeTab.sortDirection === "asc"
                ? "desc"
                : "asc"
              : field === "created" ||
                field === "modified" ||
                field === "accessed" ||
                field === "size"
              ? "desc"
              : "asc";

          if (!s.rememberFolderSort || isVirtualPath(activeTab.path)) {
            return {
              tabs: {
                ...s.tabs,
                [pane]: s.tabs[pane].map((t) =>
                  t.id === activeId
                    ? { ...t, sortField: field, sortDirection: direction }
                    : t
                ),
              },
            };
          }

          const targetKey = normalizeFolderKey(activeTab.path);
          const nextPrefs = upsertFolderSort(
            s.folderPrefs,
            activeTab.path,
            field,
            direction,
            s.defaultSortField,
            s.defaultSortDirection
          );
          const nextTabs = { ...s.tabs };
          for (const paneKey of Object.keys(nextTabs) as PaneId[]) {
            nextTabs[paneKey] = nextTabs[paneKey].map((t) =>
              normalizeFolderKey(t.path) === targetKey
                ? { ...t, sortField: field, sortDirection: direction }
                : t
            );
          }
          return { folderPrefs: nextPrefs, tabs: nextTabs };
        });
      },

      setSelection: (pane, selectedPaths, focusedPath, anchorPath) =>
        set((s) => ({
          paneRuntime: {
            ...s.paneRuntime,
            [pane]: {
              ...s.paneRuntime[pane],
              selectedPaths,
              focusedPath:
                focusedPath !== undefined ? focusedPath : s.paneRuntime[pane].focusedPath,
              anchorPath:
                anchorPath !== undefined ? anchorPath : s.paneRuntime[pane].anchorPath,
            },
          },
        })),

      pinFolder: (name, path) => {
        const state = get();
        const key = normalizeFolderKey(path);
        if (!key) return false;

        const known = findKnownFolderByPath(path, state.knownFolders);
        if (known) {
          if (state.hiddenKnownIds.includes(known.id)) {
            set((s) => ({
              hiddenKnownIds: s.hiddenKnownIds.filter((id) => id !== known.id),
              customPinned: s.customPinned.filter(
                (cp) => normalizeFolderKey(cp.path) !== key
              ),
            }));
            return true;
          }
          return false;
        }

        const exists = state.customPinned.some(
          (p) => normalizeFolderKey(p.path) === key
        );
        if (exists) return false;
        set((s) => ({
          customPinned: [
            ...s.customPinned,
            {
              id: `pin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name,
              path,
            },
          ],
        }));
        return true;
      },

      unpinFolder: (path) => {
        const key = normalizeFolderKey(path);
        if (!key) return;
        set((s) => {
          const known = findKnownFolderByPath(path, s.knownFolders);
          const nextHidden =
            known && !s.hiddenKnownIds.includes(known.id)
              ? [...s.hiddenKnownIds, known.id]
              : s.hiddenKnownIds;
          const nextCustom = s.customPinned.filter(
            (p) => normalizeFolderKey(p.path) !== key
          );
          return {
            hiddenKnownIds: nextHidden,
            customPinned: nextCustom,
          };
        });
      },

      setPreviewTarget: (previewTarget) => set({ previewTarget }),
      setContextMenu: (contextMenu) => set({ contextMenu }),
      setRenamingPath: (renamingPath) => set({ renamingPath }),
      setDragState: (dragState) => set({ dragState }),
      showToast: (text, kind = "info") => {
        const id = ++toastSeq;
        set({ toastMessage: { id, text, kind } });
        window.setTimeout(() => {
          if (get().toastMessage?.id === id) {
            set({ toastMessage: null });
          }
        }, 3000);
      },
      notifyFsChanged: (changedPath = null) =>
        set((s) => ({
          fsRevision: s.fsRevision + 1,
          lastFsChangedPath: changedPath
            ? normalizeFolderKey(changedPath) || null
            : null,
        })),
      shouldHandleFsEvent: (pane, path) => {
        const state = get();
        if (state.paneRuntime[pane]?.loading) return false;
        const recent = lastPaneRefresh[pane];
        const key = normalizeFolderKey(path);
        if (key && recent.pathKey === key && Date.now() - recent.at < 250) {
          return false;
        }
        return true;
      },
      pruneDeletedPaths: (deletedPaths) => {
        const delPrefixes = deletedPaths
          .map((p) => normalizeFolderKey(p))
          .filter(Boolean)
          .map((k) => ({
            exact: k,
            prefix: k.endsWith("\\") ? k : `${k}\\`,
          }));
        if (delPrefixes.length === 0) return;
        const isDeleted = (p: string): boolean => {
          const k = normalizeFolderKey(p);
          if (!k) return false;
          return delPrefixes.some(
            (d) => k === d.exact || k.startsWith(d.prefix)
          );
        };
        set((s) => ({
          recentPaths: s.recentPaths.filter((rp) => !isDeleted(rp)),
          customPinned: s.customPinned.filter((cp) => !isDeleted(cp.path)),
          folderPrefs: Object.fromEntries(
            Object.entries(s.folderPrefs).filter(([k]) => !isDeleted(k))
          ),
        }));
      },
      remapMovedPaths: (sources, destDir) => {
        const mappings = sources
          .map((src) => {
            const oldKey = normalizeFolderKey(src);
            const name = getTabTitle(src);
            if (!oldKey || !name) return null;
            return {
              oldKey,
              newPath: joinChildPath(destDir, name),
            };
          })
          .filter(
            (m): m is { oldKey: string; newPath: string } => m !== null
          );
        if (mappings.length === 0) return;
        set((s) =>
          remapPathRecords(
            s.recentPaths,
            s.customPinned,
            s.folderPrefs,
            mappings
          )
        );
      },
      remapRenamedPath: (oldPath, newName) => {
        const oldKey = normalizeFolderKey(oldPath);
        const parent = getParentPath(oldPath);
        if (!oldKey || !parent || !newName) return;
        const newPath = joinChildPath(parent, newName);
        set((s) =>
          remapPathRecords(s.recentPaths, s.customPinned, s.folderPrefs, [
            { oldKey, newPath, renamedTitle: newName },
          ])
        );
      },
    }),
    {
      name: "swiftpane-storage-v1",
      partialize: (state) => ({
        theme: state.theme,
        density: state.density,
        locale: state.locale,
        isDualPane: state.isDualPane,
        splitRatio: state.splitRatio,
        sidebarWidth: state.sidebarWidth,
        showHidden: state.showHidden,
        foldersFirst: state.foldersFirst,
        doubleClickBlankToGoUp: state.doubleClickBlankToGoUp,
        minimizeToTray: state.minimizeToTray,
        globalShortcut: state.globalShortcut,
        defaultTerminal: state.defaultTerminal,
        visibleColumns: state.visibleColumns,
        columnWidths: state.columnWidths,
        dateFormat: state.dateFormat,
        sizeFormat: state.sizeFormat,
        rememberFolderSort: state.rememberFolderSort,
        defaultSortField: state.defaultSortField,
        defaultSortDirection: state.defaultSortDirection,
        folderPrefs: state.folderPrefs,
        customPinned: state.customPinned,
        hiddenKnownIds: state.hiddenKnownIds,
        recentEnabled: state.recentEnabled,
        recentLimit: state.recentLimit,
        recentPaths: state.recentPaths,
        toolbarEnabled: state.toolbarEnabled,
        toolbarDisplayMode: state.toolbarDisplayMode,
        toolbarItems: state.toolbarItems,
        activePane: state.activePane,
        tabs: state.tabs,
        activeTabId: state.activeTabId,
      }),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState as Partial<AppState> | undefined) ?? {};
        const defaultSortField =
          persisted.defaultSortField && persisted.defaultSortField in COLUMN_MAP
            ? persisted.defaultSortField
            : currentState.defaultSortField;
        const defaultSortDirection =
          persisted.defaultSortDirection === "asc" ||
          persisted.defaultSortDirection === "desc"
            ? persisted.defaultSortDirection
            : currentState.defaultSortDirection;
        const hiddenKnownIds = Array.isArray(persisted.hiddenKnownIds)
          ? persisted.hiddenKnownIds.filter(
              (id): id is string => typeof id === "string"
            )
          : [];
        const defaultTerminal =
          typeof persisted.defaultTerminal === "string" &&
          persisted.defaultTerminal.trim()
            ? persisted.defaultTerminal
            : currentState.defaultTerminal;
        return {
          ...currentState,
          ...persisted,
          defaultTerminal,
          hiddenKnownIds,
          visibleColumns: sanitizeVisibleColumns(
            persisted.visibleColumns ?? currentState.visibleColumns
          ),
          columnWidths: mergeColumnWidths(
            persisted.columnWidths ?? currentState.columnWidths
          ),
          defaultSortField,
          defaultSortDirection,
          folderPrefs: sanitizeFolderPrefs(persisted.folderPrefs),
        };
      },
    }
  )
);
