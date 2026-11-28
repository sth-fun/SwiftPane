import { create } from "zustand";
import { persist } from "zustand/middleware";
import { getTabTitle } from "../lib/format";
import { DEFAULT_TOOLBAR_ITEMS } from "../lib/toolbarActions";
import { api } from "../lib/tauri";
import {
  VIRTUAL_HOME,
  VIRTUAL_RECYCLE_BIN,
  type ColumnKey,
  type ContextMenuTarget,
  type DensityMode,
  type DriveInfo,
  type FileEntry,
  type KnownFolderInfo,
  type LocaleCode,
  type NetworkEntry,
  type PaneId,
  type PaneRuntime,
  type PinnedCustomItem,
  type SortDirection,
  type SortField,
  type TabState,
  type ThemeMode,
  type ToolbarDisplayMode,
  type ToolbarItem,
  type WslDistro,
} from "../types";

function makeTab(path: string): TabState {
  return {
    id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
    path,
    title: getTabTitle(path),
    history: [path],
    historyIndex: 0,
    filter: "",
    sortField: "name",
    sortDirection: "asc",
  };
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
  visibleColumns: ColumnKey[];
  columnWidths: Record<ColumnKey, number>;
  customPinned: PinnedCustomItem[];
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
  paneRuntime: Record<PaneId, PaneRuntime>;
  previewTarget: { paneId: PaneId; entry: FileEntry } | null;
  contextMenu: ContextMenuTarget | null;
  renamingPath: { paneId: PaneId; path: string } | null;
  dragState: DragOperationState | null;
  toastMessage: { id: number; text: string; kind: "info" | "error" } | null;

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
  setToolbarEnabled: (enabled: boolean) => void;
  setToolbarDisplayMode: (mode: ToolbarDisplayMode) => void;
  setToolbarItems: (items: ToolbarItem[]) => void;
  resetToolbarItems: () => void;
  toggleColumn: (col: ColumnKey) => void;
  setColumnWidth: (col: ColumnKey, width: number) => void;
  setActivePane: (pane: PaneId) => void;

  loadSystemSidebar: () => Promise<void>;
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
  pinFolder: (name: string, path: string) => void;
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
      visibleColumns: ["name", "created", "modified", "file_type", "size"],
      columnWidths: {
        name: 260,
        created: 148,
        modified: 148,
        file_type: 118,
        size: 92,
      },
      customPinned: [],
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
      paneRuntime: {
        left: emptyRuntime(),
        right: emptyRuntime(),
      },
      previewTarget: null,
      contextMenu: null,
      renamingPath: null,
      dragState: null,
      toastMessage: null,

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
      setToolbarEnabled: (toolbarEnabled) => set({ toolbarEnabled }),
      setToolbarDisplayMode: (toolbarDisplayMode) => set({ toolbarDisplayMode }),
      setToolbarItems: (toolbarItems) => set({ toolbarItems }),
      resetToolbarItems: () => set({ toolbarItems: [...DEFAULT_TOOLBAR_ITEMS] }),
      toggleColumn: (col) => {
        if (col === "name") return;
        set((s) => {
          const exists = s.visibleColumns.includes(col);
          const next = exists
            ? s.visibleColumns.filter((c) => c !== col)
            : [...s.visibleColumns, col];
          const order: ColumnKey[] = ["name", "created", "modified", "file_type", "size"];
          next.sort((a, b) => order.indexOf(a) - order.indexOf(b));
          return { visibleColumns: next };
        });
      },
      setColumnWidth: (col, width) =>
        set((s) => ({
          columnWidths: {
            ...s.columnWidths,
            [col]: Math.max(72, Math.min(600, width)),
          },
        })),
      setActivePane: (activePane) => set({ activePane }),

      loadSystemSidebar: async () => {
        // Load fast registry/known folders independently from drive & network probing so slow disks never block sidebar rendering
        void api.getKnownFolders().then((knownFolders) => set({ knownFolders })).catch(() => {});
        void api.getWslDistros().then((wslDistros) => set({ wslDistros })).catch(() => {});
        void api.getDrives().then((drives) => set({ drives })).catch(() => {});
        void api.getNetworkLocations().then((networkEntries) => set({ networkEntries })).catch(() => {});

        void get().refreshPane("left");
        void get().refreshPane("right");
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
          const updatedTabs = s.tabs[pane].map((tab) => {
            if (tab.id !== currentTab.id) return tab;
            let nextHistory = tab.history;
            let nextIndex = tab.historyIndex;
            if (pushHistory && tab.path !== targetPath) {
              nextHistory = [...tab.history.slice(0, tab.historyIndex + 1), targetPath].slice(-40);
              nextIndex = nextHistory.length - 1;
            }
            return {
              ...tab,
              path: targetPath,
              title: getTabTitle(targetPath),
              history: nextHistory,
              historyIndex: nextIndex,
              filter: "",
            };
          });

          const isRealDir =
            targetPath !== VIRTUAL_HOME && targetPath !== VIRTUAL_RECYCLE_BIN;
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
          void api.getDrives().then((drives) => set({ drives })).catch(() => {});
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
                ...s.paneRuntime[pane],
                loading: false,
                error: String(err),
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
        const current = get().getActiveTab(pane);
        const targetPath = path ?? current?.path ?? VIRTUAL_HOME;
        const newTab = makeTab(targetPath);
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
        const activeId = get().activeTabId[pane];
        set((s) => ({
          tabs: {
            ...s.tabs,
            [pane]: s.tabs[pane].map((t) => {
              if (t.id !== activeId) return t;
              const direction: SortDirection =
                t.sortField === field
                  ? t.sortDirection === "asc"
                    ? "desc"
                    : "asc"
                  : field === "created" || field === "modified" || field === "size"
                  ? "desc"
                  : "asc";
              return { ...t, sortField: field, sortDirection: direction };
            }),
          },
        }));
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

      pinFolder: (name, path) =>
        set((s) => {
          const exists = s.customPinned.some(
            (p) => p.path.toLowerCase() === path.toLowerCase()
          );
          if (exists) return s;
          return {
            customPinned: [
              ...s.customPinned,
              { id: `pin-${Date.now()}`, name, path },
            ],
          };
        }),

      unpinFolder: (path) =>
        set((s) => ({
          customPinned: s.customPinned.filter(
            (p) => p.path.toLowerCase() !== path.toLowerCase()
          ),
        })),

      setPreviewTarget: (previewTarget) => set({ previewTarget }),
      setContextMenu: (contextMenu) => set({ contextMenu }),
      setRenamingPath: (renamingPath) => set({ renamingPath }),
      setDragState: (dragState) => set({ dragState }),
      showToast: (text, kind = "info") => {
        const id = Date.now();
        set({ toastMessage: { id, text, kind } });
        window.setTimeout(() => {
          if (get().toastMessage?.id === id) {
            set({ toastMessage: null });
          }
        }, 3000);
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
        visibleColumns: state.visibleColumns,
        columnWidths: state.columnWidths,
        customPinned: state.customPinned,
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
    }
  )
);
