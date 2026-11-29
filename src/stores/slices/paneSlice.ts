import {
  isVirtualPath,
  normalizeFolderKey,
  resolveFolderSort,
  touchFolderPref,
  upsertFolderSort,
} from "../../lib/folderPrefs";
import { getTabTitle } from "../../lib/format";
import { api } from "../../lib/tauri";
import { VIRTUAL_HOME, VIRTUAL_RECYCLE_BIN, type PaneId, type SortDirection } from "../../types";
import { emptyRuntime, makeTab } from "../storeHelpers";
import type { AppSlice, AppState } from "../types";

const paneScanSeq: Record<PaneId, number> = { left: 0, right: 0 };
const lastPaneRefresh: Record<PaneId, { pathKey: string; at: number }> = {
  left: { pathKey: "", at: 0 },
  right: { pathKey: "", at: 0 },
};

const initialLeftTab = makeTab(VIRTUAL_HOME);
const initialRightTab = makeTab(VIRTUAL_HOME);

export type PaneSlice = Pick<
  AppState,
  | "activePane"
  | "tabs"
  | "activeTabId"
  | "paneRuntime"
  | "setActivePane"
  | "getActiveTab"
  | "navigatePane"
  | "refreshPane"
  | "goBack"
  | "goForward"
  | "openNewTab"
  | "closeTab"
  | "switchTab"
  | "setTabFilter"
  | "setTabSort"
  | "setSelection"
  | "shouldHandleFsEvent"
>;

export const createPaneSlice: AppSlice<PaneSlice> = (set, get) => ({
  activePane: "left",
  tabs: {
    left: [initialLeftTab],
    right: [initialRightTab],
  },
  activeTabId: {
    left: initialLeftTab.id,
    right: initialRightTab.id,
  },
  paneRuntime: {
    left: emptyRuntime(),
    right: emptyRuntime(),
  },

  setActivePane: (activePane) => set({ activePane }),

  getActiveTab: (pane) => {
    const state = get();
    const list = state.tabs[pane];
    return list.find((t) => t.id === state.activeTabId[pane]) ?? list[0];
  },

  navigatePane: async (pane, rawPath, pushHistory = true) => {
    let targetPath = rawPath.trim();
    if (!targetPath) return;

    const seq = ++paneScanSeq[pane];

    if (!targetPath.startsWith("swiftpane://")) {
      if (targetPath.includes("%")) {
        try {
          targetPath = await api.resolveEnvPath(targetPath);
        } catch {
          // ignore
        }
        if (paneScanSeq[pane] !== seq) return;
      }
      targetPath = targetPath.replace(/\//g, "\\");
      if (/^[A-Za-z]:$/.test(targetPath)) {
        targetPath += "\\";
      }
    }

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

      const targetKey = normalizeFolderKey(targetPath);
      const nextRecent =
        isRealDir && s.recentEnabled
          ? [
              targetPath,
              ...s.recentPaths.filter(
                (p) => normalizeFolderKey(p) !== targetKey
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
      set((s) => {
        const prevRuntime = s.paneRuntime[pane];
        const preserved = prevRuntime.selectedPaths.filter((p) => existingSet.has(p));
        const prevFocused = prevRuntime.focusedPath;
        const nextFocused =
          preserved[0] ??
          (prevFocused && existingSet.has(prevFocused) ? prevFocused : null);
        return {
          paneRuntime: {
            ...s.paneRuntime,
            [pane]: {
              entries: listing.entries,
              loading: false,
              error: null,
              selectedPaths: preserved,
              anchorPath: preserved[0] ?? null,
              focusedPath: nextFocused,
            },
          },
        };
      });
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
    const wasActive = state.activeTabId[pane] === tabId;
    let nextActiveId = state.activeTabId[pane];
    if (wasActive) {
      const fallback = nextList[Math.max(0, idx - 1)] ?? nextList[0];
      nextActiveId = fallback.id;
    }
    set((s) => ({
      tabs: { ...s.tabs, [pane]: nextList },
      activeTabId: { ...s.activeTabId, [pane]: nextActiveId },
    }));
    if (wasActive) {
      const activeTab = nextList.find((t) => t.id === nextActiveId);
      if (activeTab) {
        void get().navigatePane(pane, activeTab.path, false);
      }
    }
  },

  switchTab: async (pane, tabId) => {
    const state = get();
    const tab = state.tabs[pane].find((t) => t.id === tabId);
    if (!tab) return;
    if (state.activeTabId[pane] === tabId) {
      if (state.activePane !== pane) {
        set({ activePane: pane });
      }
      return;
    }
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
});
