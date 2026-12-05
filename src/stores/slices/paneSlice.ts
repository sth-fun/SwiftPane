import { extractUriScheme } from "../../lib/directoryProvider";
import {
  isVirtualPath,
  normalizeFolderKey,
  resolveFolderSort,
  resolveFolderViewMode,
  touchFolderPref,
  upsertFolderSort,
  upsertFolderViewMode,
} from "../../lib/folderPrefs";
import { getTabTitle } from "../../lib/format";
import { api } from "../../lib/tauri";
import {
  VIRTUAL_HOME,
  type ClosedTabRecord,
  type PaneId,
  type SortDirection,
  type TabState,
} from "../../types";

const MAX_CLOSED_TABS = 20;
import { emptyRuntime, makeTab } from "../storeHelpers";
import type { AppSlice, AppState } from "../types";

const paneScanSeq: Record<PaneId, number> = {
  left: 0,
  right: 0,
  bottomLeft: 0,
  bottomRight: 0,
};
const lastPaneRefresh: Record<PaneId, { pathKey: string; at: number }> = {
  left: { pathKey: "", at: 0 },
  right: { pathKey: "", at: 0 },
  bottomLeft: { pathKey: "", at: 0 },
  bottomRight: { pathKey: "", at: 0 },
};
const pendingFsRefresh: Record<PaneId, string | null> = {
  left: null,
  right: null,
  bottomLeft: null,
  bottomRight: null,
};
const pendingFsTimer: Record<PaneId, ReturnType<typeof setTimeout> | null> = {
  left: null,
  right: null,
  bottomLeft: null,
  bottomRight: null,
};

function clearPendingFsTimer(pane: PaneId): void {
  const timer = pendingFsTimer[pane];
  if (timer !== null) {
    clearTimeout(timer);
    pendingFsTimer[pane] = null;
  }
}

function scheduleTrailingFsRefresh(
  pane: PaneId,
  pathKey: string,
  delayMs: number,
  getState: () => AppState
): void {
  pendingFsRefresh[pane] = pathKey;
  if (pendingFsTimer[pane] !== null) return;
  pendingFsTimer[pane] = setTimeout(() => {
    pendingFsTimer[pane] = null;
    const expectedKey = pendingFsRefresh[pane];
    pendingFsRefresh[pane] = null;
    if (!expectedKey) return;
    const cur = getState();
    const tab = cur.getActiveTab(pane);
    if (tab && normalizeFolderKey(tab.path) === expectedKey) {
      void cur.refreshPane(pane);
    }
  }, delayMs);
}

function stripTrailingSlashes(path: string): string {
  let s = path.replace(/\//g, "\\");
  if (/^[A-Za-z]:$/.test(s)) {
    return `${s}\\`;
  }
  if (s.startsWith("\\\\")) {
    while (s.endsWith("\\") && s.length > 2) {
      s = s.slice(0, -1);
    }
    return s;
  }
  while (s.endsWith("\\") && s.length > 3) {
    s = s.slice(0, -1);
  }
  return s;
}

const initialLeftTab = makeTab(VIRTUAL_HOME);
const initialRightTab = makeTab(VIRTUAL_HOME);
const initialBottomLeftTab = makeTab(VIRTUAL_HOME);
const initialBottomRightTab = makeTab(VIRTUAL_HOME);

function buildClosedTabRecord(tab: TabState, insertIndex: number): ClosedTabRecord {
  const normalizedHistory = tab.history.length > 0 ? [...tab.history] : [tab.path];
  const historyIndex = Math.max(
    0,
    Math.min(normalizedHistory.length - 1, tab.historyIndex)
  );
  return {
    path: tab.path,
    history: normalizedHistory,
    historyIndex,
    sortField: tab.sortField,
    sortDirection: tab.sortDirection,
    viewMode: tab.viewMode,
    insertIndex,
  };
}

export type PaneSlice = Pick<
  AppState,
  | "activePane"
  | "tabs"
  | "activeTabId"
  | "paneRuntime"
  | "closedTabs"
  | "setActivePane"
  | "getActiveTab"
  | "navigatePane"
  | "refreshPane"
  | "goBack"
  | "goForward"
  | "openNewTab"
  | "closeTab"
  | "reopenClosedTab"
  | "switchTab"
  | "setTabFilter"
  | "setTabSort"
  | "setTabViewMode"
  | "setSelection"
  | "shouldHandleFsEvent"
>;

export const createPaneSlice: AppSlice<PaneSlice> = (set, get) => ({
  activePane: "left",
  tabs: {
    left: [initialLeftTab],
    right: [initialRightTab],
    bottomLeft: [initialBottomLeftTab],
    bottomRight: [initialBottomRightTab],
  },
  activeTabId: {
    left: initialLeftTab.id,
    right: initialRightTab.id,
    bottomLeft: initialBottomLeftTab.id,
    bottomRight: initialBottomRightTab.id,
  },
  paneRuntime: {
    left: emptyRuntime(),
    right: emptyRuntime(),
    bottomLeft: emptyRuntime(),
    bottomRight: emptyRuntime(),
  },
  closedTabs: {
    left: [],
    right: [],
    bottomLeft: [],
    bottomRight: [],
  },

  setActivePane: (activePane) => set({ activePane }),

  getActiveTab: (pane) => {
    const state = get();
    const list = state.tabs[pane];
    return list.find((t) => t.id === state.activeTabId[pane]) ?? list[0];
  },

  navigatePane: async (pane, rawPath, pushHistory = true, expandEnv = false) => {
    let targetPath = rawPath.trim();
    if (!targetPath) return;

    const seq = ++paneScanSeq[pane];
    pendingFsRefresh[pane] = null;
    clearPendingFsTimer(pane);

    const scheme = extractUriScheme(targetPath);
    if (scheme === null) {
      if (expandEnv && targetPath.includes("%")) {
        try {
          targetPath = await api.resolveEnvPath(targetPath);
        } catch {
          // ignore
        }
        if (paneScanSeq[pane] !== seq) return;
      }
      targetPath = stripTrailingSlashes(targetPath);
    } else if (scheme !== "swiftpane") {
      while (
        targetPath.endsWith("/") &&
        !targetPath.endsWith("://") &&
        !targetPath.endsWith("!/")
      ) {
        targetPath = targetPath.slice(0, -1);
      }
    }

    const state = get();
    const currentTab = state.getActiveTab(pane);

    set((s) => {
      const isRealDir = !isVirtualPath(targetPath);

      const updatedTabs = s.tabs[pane].map((tab) => {
        if (tab.id !== currentTab.id) return tab;
        let nextHistory = tab.history;
        let nextIndex = tab.historyIndex;
        const sameLocation =
          isVirtualPath(tab.path) || isVirtualPath(targetPath)
            ? tab.path === targetPath
            : normalizeFolderKey(tab.path) === normalizeFolderKey(targetPath);
        if (pushHistory && !sameLocation) {
          nextHistory = [...tab.history.slice(0, tab.historyIndex + 1), targetPath].slice(-40);
          nextIndex = nextHistory.length - 1;
        }
        const resolvedSort =
          s.rememberFolderSort && isRealDir
            ? resolveFolderSort(
                targetPath,
                s.folderPrefs,
                s.defaultSortField,
                s.defaultSortDirection
              )
            : { sortField: tab.sortField, sortDirection: tab.sortDirection };
        const resolvedView =
          s.rememberFolderSort && isRealDir
            ? resolveFolderViewMode(targetPath, s.folderPrefs, s.defaultViewMode)
            : { viewMode: tab.viewMode };
        return {
          ...tab,
          path: targetPath,
          title: getTabTitle(targetPath),
          history: nextHistory,
          historyIndex: nextIndex,
          filter: "",
          sortField: resolvedSort.sortField,
          sortDirection: resolvedSort.sortDirection,
          viewMode: resolvedView.viewMode,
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

    void api.watchDirectory(pane, targetPath).catch(() => {});

    if (isVirtualPath(targetPath)) {
      return;
    }

    try {
      const listing = await api.scanDirectory(targetPath, get().showHidden);
      if (paneScanSeq[pane] !== seq || get().getActiveTab(pane).path !== targetPath) {
        return;
      }
      const pathKey = normalizeFolderKey(targetPath);
      lastPaneRefresh[pane] = {
        pathKey,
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
      if (pendingFsRefresh[pane] === pathKey) {
        pendingFsRefresh[pane] = null;
        scheduleTrailingFsRefresh(pane, pathKey, 260, get);
      }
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
      const pathKey = normalizeFolderKey(targetPath);
      if (pendingFsRefresh[pane] === pathKey) {
        pendingFsRefresh[pane] = null;
        scheduleTrailingFsRefresh(pane, pathKey, 260, get);
      }
    }
  },

  refreshPane: async (pane) => {
    const tab = get().getActiveTab(pane);
    if (!tab) return;
    if (isVirtualPath(tab.path)) {
      void get().refreshDrives();
      return;
    }

    void api.watchDirectory(pane, tab.path).catch(() => {});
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
      const pathKey = normalizeFolderKey(tab.path);
      lastPaneRefresh[pane] = {
        pathKey,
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
      if (pendingFsRefresh[pane] === pathKey) {
        pendingFsRefresh[pane] = null;
        scheduleTrailingFsRefresh(pane, pathKey, 260, get);
      }
    } catch (err) {
      if (paneScanSeq[pane] !== seq || get().getActiveTab(pane).path !== tab.path) {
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
      const pathKey = normalizeFolderKey(tab.path);
      if (pendingFsRefresh[pane] === pathKey) {
        pendingFsRefresh[pane] = null;
        scheduleTrailingFsRefresh(pane, pathKey, 260, get);
      }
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
    const resolvedSort =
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
    const resolvedView =
      state.rememberFolderSort && !isVirtualPath(targetPath)
        ? resolveFolderViewMode(targetPath, state.folderPrefs, state.defaultViewMode)
        : { viewMode: state.defaultViewMode };
    const newTab = makeTab(
      targetPath,
      resolvedSort.sortField,
      resolvedSort.sortDirection,
      resolvedView.viewMode
    );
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
    const idx = list.findIndex((t) => t.id === tabId);
    if (idx < 0) return;
    const closingTab = list[idx];
    const nextClosed =
      closingTab.path !== VIRTUAL_HOME
        ? [...state.closedTabs[pane], buildClosedTabRecord(closingTab, idx)].slice(
            -MAX_CLOSED_TABS
          )
        : state.closedTabs[pane];

    if (list.length <= 1) {
      if (nextClosed !== state.closedTabs[pane]) {
        set((s) => ({
          closedTabs: { ...s.closedTabs, [pane]: nextClosed },
        }));
      }
      void state.navigatePane(pane, VIRTUAL_HOME, true);
      return;
    }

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
      closedTabs:
        nextClosed !== state.closedTabs[pane]
          ? { ...s.closedTabs, [pane]: nextClosed }
          : s.closedTabs,
    }));
    if (wasActive) {
      const activeTab = nextList.find((t) => t.id === nextActiveId);
      if (activeTab) {
        void get().navigatePane(pane, activeTab.path, false);
      }
    }
  },

  reopenClosedTab: async (pane) => {
    const state = get();
    const stack = state.closedTabs[pane];
    if (stack.length === 0) return false;

    const record = stack[stack.length - 1];
    const remaining = stack.slice(0, -1);
    const isRealDir = !isVirtualPath(record.path);
    const resolvedSort =
      state.rememberFolderSort && isRealDir
        ? resolveFolderSort(
            record.path,
            state.folderPrefs,
            state.defaultSortField,
            state.defaultSortDirection
          )
        : { sortField: record.sortField, sortDirection: record.sortDirection };
    const resolvedView =
      state.rememberFolderSort && isRealDir
        ? resolveFolderViewMode(record.path, state.folderPrefs, state.defaultViewMode)
        : { viewMode: record.viewMode };

    const reopened = makeTab(
      record.path,
      resolvedSort.sortField,
      resolvedSort.sortDirection,
      resolvedView.viewMode
    );
    const normalizedHistory =
      record.history.length > 0 ? [...record.history] : [record.path];
    reopened.history = normalizedHistory;
    reopened.historyIndex = Math.max(
      0,
      Math.min(normalizedHistory.length - 1, record.historyIndex)
    );

    set((s) => {
      const list = s.tabs[pane];
      const insertAt = Math.max(0, Math.min(record.insertIndex, list.length));
      const nextList = [...list];
      nextList.splice(insertAt, 0, reopened);
      return {
        activePane: pane,
        tabs: { ...s.tabs, [pane]: nextList },
        activeTabId: { ...s.activeTabId, [pane]: reopened.id },
        closedTabs: { ...s.closedTabs, [pane]: remaining },
      };
    });

    await get().navigatePane(pane, record.path, false);
    return true;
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
    set((s) => {
      const activeId = s.activeTabId[pane];
      const activeTab =
        s.tabs[pane].find((t) => t.id === activeId) ?? s.tabs[pane][0];
      if (!activeTab) return {};
      const q = filter.trim().toLowerCase();
      const prevRuntime = s.paneRuntime[pane];
      let nextRuntime = prevRuntime;
      if (q) {
        const visibleSet = new Set(
          prevRuntime.entries
            .filter(
              (e) =>
                e.name.toLowerCase().includes(q) ||
                e.fileType.toLowerCase().includes(q)
            )
            .map((e) => e.path)
        );
        const nextSelected = prevRuntime.selectedPaths.filter((p) =>
          visibleSet.has(p)
        );
        const nextFocused =
          prevRuntime.focusedPath && visibleSet.has(prevRuntime.focusedPath)
            ? prevRuntime.focusedPath
            : nextSelected[0] ?? null;
        const nextAnchor =
          prevRuntime.anchorPath && visibleSet.has(prevRuntime.anchorPath)
            ? prevRuntime.anchorPath
            : nextSelected[0] ?? null;
        if (
          nextSelected.length !== prevRuntime.selectedPaths.length ||
          nextFocused !== prevRuntime.focusedPath ||
          nextAnchor !== prevRuntime.anchorPath
        ) {
          nextRuntime = {
            ...prevRuntime,
            selectedPaths: nextSelected,
            focusedPath: nextFocused,
            anchorPath: nextAnchor,
          };
        }
      }
      return {
        tabs: {
          ...s.tabs,
          [pane]: s.tabs[pane].map((t) =>
            t.id === activeTab.id ? { ...t, filter } : t
          ),
        },
        paneRuntime:
          nextRuntime === prevRuntime
            ? s.paneRuntime
            : { ...s.paneRuntime, [pane]: nextRuntime },
      };
    });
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
              t.id === activeTab.id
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

  setTabViewMode: (pane, viewMode) => {
    set((s) => {
      const activeId = s.activeTabId[pane];
      const activeTab =
        s.tabs[pane].find((t) => t.id === activeId) ?? s.tabs[pane][0];
      if (!activeTab) return {};

      if (!s.rememberFolderSort || isVirtualPath(activeTab.path)) {
        return {
          tabs: {
            ...s.tabs,
            [pane]: s.tabs[pane].map((t) =>
              t.id === activeTab.id ? { ...t, viewMode } : t
            ),
          },
        };
      }

      const targetKey = normalizeFolderKey(activeTab.path);
      const nextPrefs = upsertFolderViewMode(
        s.folderPrefs,
        activeTab.path,
        viewMode,
        s.defaultViewMode
      );
      const nextTabs = { ...s.tabs };
      for (const paneKey of Object.keys(nextTabs) as PaneId[]) {
        nextTabs[paneKey] = nextTabs[paneKey].map((t) =>
          normalizeFolderKey(t.path) === targetKey ? { ...t, viewMode } : t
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
    const key = normalizeFolderKey(path);
    if (!key) return false;
    if (state.paneRuntime[pane]?.loading) {
      pendingFsRefresh[pane] = key;
      return false;
    }
    const recent = lastPaneRefresh[pane];
    const elapsed = Date.now() - recent.at;
    if (recent.pathKey === key && elapsed < 250) {
      scheduleTrailingFsRefresh(pane, key, Math.max(10, 260 - elapsed), get);
      return false;
    }
    return true;
  },
});
