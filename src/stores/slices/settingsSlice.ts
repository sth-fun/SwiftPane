import { detectSystemLocale, hasCommunityLocale } from "../../i18n";
import {
  COLUMN_MAP,
  DEFAULT_COLUMN_WIDTHS,
  DEFAULT_VISIBLE_COLUMNS,
  mergeColumnWidths,
  sanitizeVisibleColumns,
} from "../../lib/columns";
import {
  clearFolderSortEntry,
  clearFolderViewModeEntry,
  normalizeFolderKey,
} from "../../lib/folderPrefs";
import { getVisiblePanes, isMultiPaneLayout } from "../../lib/paneLayout";
import { api } from "../../lib/tauri";
import {
  DEFAULT_CONTEXT_MENU_ITEMS,
  sanitizeContextMenuItems,
  sanitizeHiddenContextMenuPlugins,
} from "../../lib/contextMenuItems";
import { DEFAULT_TOOLBAR_ITEMS } from "../../lib/toolbarActions";
import type { PaneId, PaneLayout } from "../../types";
import { FALLBACK_TERMINALS, syncAllPaneTabsSort } from "../storeHelpers";
import type { AppSlice, AppState } from "../types";

let lastMultiPaneLayout: Exclude<PaneLayout, "single"> = "dual-horizontal";

export type SettingsSlice = Pick<
  AppState,
  | "theme"
  | "density"
  | "locale"
  | "paneLayout"
  | "isDualPane"
  | "splitRatio"
  | "verticalSplitRatio"
  | "sidebarWidth"
  | "showHidden"
  | "foldersFirst"
  | "doubleClickBlankToGoUp"
  | "minimizeToTray"
  | "autoCheckUpdates"
  | "globalShortcut"
  | "defaultTerminal"
  | "availableTerminals"
  | "visibleColumns"
  | "columnWidths"
  | "hiddenPluginColumns"
  | "pluginColumnWidths"
  | "activeIconPackKey"
  | "communityLocaleKey"
  | "dateFormat"
  | "sizeFormat"
  | "rememberFolderSort"
  | "defaultSortField"
  | "defaultSortDirection"
  | "defaultViewMode"
  | "folderPrefs"
  | "toolbarEnabled"
  | "toolbarDisplayMode"
  | "toolbarItems"
  | "contextMenuItems"
  | "hiddenContextMenuPlugins"
  | "setTheme"
  | "setDensity"
  | "setLocale"
  | "setPaneLayout"
  | "setIsDualPane"
  | "toggleDualPane"
  | "setSplitRatio"
  | "setVerticalSplitRatio"
  | "setShowHidden"
  | "setFoldersFirst"
  | "setDoubleClickBlankToGoUp"
  | "setMinimizeToTray"
  | "setAutoCheckUpdates"
  | "setGlobalShortcut"
  | "setDefaultTerminal"
  | "loadAvailableTerminals"
  | "setToolbarEnabled"
  | "setToolbarDisplayMode"
  | "setToolbarItems"
  | "resetToolbarItems"
  | "setContextMenuItems"
  | "setHiddenContextMenuPlugins"
  | "resetContextMenuItems"
  | "toggleColumn"
  | "setVisibleColumns"
  | "reorderColumn"
  | "setColumnWidth"
  | "setColumnWidths"
  | "resetColumnWidths"
  | "resetColumns"
  | "togglePluginColumn"
  | "setPluginColumnWidth"
  | "setActiveIconPackKey"
  | "setDateFormat"
  | "setSizeFormat"
  | "setRememberFolderSort"
  | "setDefaultSort"
  | "setDefaultViewMode"
  | "resetFolderSort"
  | "resetFolderViewMode"
  | "clearFolderPrefs"
>;

export const createSettingsSlice: AppSlice<SettingsSlice> = (set, get) => ({
  theme: "system",
  density: "comfortable",
  locale: detectSystemLocale(),
  paneLayout: "dual-horizontal",
  isDualPane: true,
  splitRatio: 0.5,
  verticalSplitRatio: 0.5,
  sidebarWidth: 224,
  showHidden: false,
  foldersFirst: true,
  doubleClickBlankToGoUp: true,
  minimizeToTray: true,
  autoCheckUpdates: true,
  globalShortcut: "Alt+E",
  defaultTerminal: "powershell",
  availableTerminals: FALLBACK_TERMINALS,
  visibleColumns: DEFAULT_VISIBLE_COLUMNS,
  columnWidths: { ...DEFAULT_COLUMN_WIDTHS },
  hiddenPluginColumns: [],
  pluginColumnWidths: {},
  activeIconPackKey: null,
  communityLocaleKey: null,
  dateFormat: "standard",
  sizeFormat: "auto",
  rememberFolderSort: true,
  defaultSortField: "name",
  defaultSortDirection: "asc",
  defaultViewMode: "details",
  folderPrefs: {},
  toolbarEnabled: true,
  toolbarDisplayMode: "icons",
  toolbarItems: DEFAULT_TOOLBAR_ITEMS,
  contextMenuItems: DEFAULT_CONTEXT_MENU_ITEMS,
  hiddenContextMenuPlugins: [],

  setTheme: (theme) => set({ theme }),
  setDensity: (density) => set({ density }),
  setLocale: (locale) =>
    set({
      locale,
      communityLocaleKey: hasCommunityLocale(locale) ? locale : null,
    }),
  setPaneLayout: (paneLayout) => {
    const prevLayout = get().paneLayout;
    if (prevLayout === paneLayout) return;
    const prevVisible = getVisiblePanes(prevLayout);
    const nextVisible = getVisiblePanes(paneLayout);
    if (paneLayout !== "single") {
      lastMultiPaneLayout = paneLayout;
    }
    set((s) => ({
      paneLayout,
      isDualPane: isMultiPaneLayout(paneLayout),
      activePane: nextVisible.includes(s.activePane) ? s.activePane : "left",
    }));
    for (const paneId of nextVisible) {
      if (!prevVisible.includes(paneId)) {
        void get().refreshPane(paneId);
      }
    }
    for (const paneId of prevVisible) {
      if (!nextVisible.includes(paneId)) {
        void api.watchDirectory(paneId, "").catch(() => {});
      }
    }
  },
  setIsDualPane: (isDualPane) => {
    const cur = get().paneLayout;
    const target = isDualPane
      ? cur === "single"
        ? lastMultiPaneLayout
        : cur
      : "single";
    get().setPaneLayout(target);
  },
  toggleDualPane: () => {
    const cur = get().paneLayout;
    get().setPaneLayout(cur === "single" ? lastMultiPaneLayout : "single");
  },
  setSplitRatio: (splitRatio) =>
    set({ splitRatio: Math.max(0.22, Math.min(0.78, splitRatio)) }),
  setVerticalSplitRatio: (verticalSplitRatio) =>
    set({
      verticalSplitRatio: Math.max(0.22, Math.min(0.78, verticalSplitRatio)),
    }),
  setShowHidden: (showHidden) => {
    set({ showHidden });
    for (const paneId of getVisiblePanes(get().paneLayout)) {
      void get().refreshPane(paneId);
    }
  },
  setFoldersFirst: (foldersFirst) => set({ foldersFirst }),
  setDoubleClickBlankToGoUp: (doubleClickBlankToGoUp) =>
    set({ doubleClickBlankToGoUp }),
  setMinimizeToTray: (minimizeToTray) => {
    set({ minimizeToTray });
    void api.setMinimizeToTray(minimizeToTray).catch(() => {});
  },
  setAutoCheckUpdates: (autoCheckUpdates) => set({ autoCheckUpdates }),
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
  setContextMenuItems: (items) =>
    set({ contextMenuItems: sanitizeContextMenuItems(items) }),
  setHiddenContextMenuPlugins: (ids) =>
    set({ hiddenContextMenuPlugins: sanitizeHiddenContextMenuPlugins(ids) }),
  resetContextMenuItems: () =>
    set({
      contextMenuItems: [...DEFAULT_CONTEXT_MENU_ITEMS],
      hiddenContextMenuPlugins: [],
    }),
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
    set({ columnWidths: { ...DEFAULT_COLUMN_WIDTHS }, pluginColumnWidths: {} }),
  resetColumns: () =>
    set({
      visibleColumns: [...DEFAULT_VISIBLE_COLUMNS],
      columnWidths: { ...DEFAULT_COLUMN_WIDTHS },
      hiddenPluginColumns: [],
      pluginColumnWidths: {},
    }),
  togglePluginColumn: (fullKey) =>
    set((s) => {
      const exists = s.hiddenPluginColumns.includes(fullKey);
      return {
        hiddenPluginColumns: exists
          ? s.hiddenPluginColumns.filter((k) => k !== fullKey)
          : [...s.hiddenPluginColumns, fullKey],
      };
    }),
  setPluginColumnWidth: (fullKey, width) =>
    set((s) => {
      const clamped = Math.max(60, Math.min(600, Math.round(width)));
      return {
        pluginColumnWidths: {
          ...s.pluginColumnWidths,
          [fullKey]: clamped,
        },
      };
    }),
  setActiveIconPackKey: (activeIconPackKey) => set({ activeIconPackKey }),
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
            s.defaultSortDirection,
            s.defaultViewMode
          )
        : s.tabs,
    })),
  setDefaultSort: (field, direction) =>
    set((s) => {
      let nextPrefs = { ...s.folderPrefs };
      for (const [key, pref] of Object.entries(s.folderPrefs)) {
        if (pref.sortField === field && pref.sortDirection === direction) {
          nextPrefs = clearFolderSortEntry(nextPrefs, key);
        }
      }
      return {
        defaultSortField: field,
        defaultSortDirection: direction,
        folderPrefs: nextPrefs,
        tabs: s.rememberFolderSort
          ? syncAllPaneTabsSort(
              s.tabs,
              true,
              nextPrefs,
              field,
              direction,
              s.defaultViewMode
            )
          : s.tabs,
      };
    }),
  setDefaultViewMode: (defaultViewMode) =>
    set((s) => {
      let nextPrefs = { ...s.folderPrefs };
      for (const [key, pref] of Object.entries(s.folderPrefs)) {
        if (pref.viewMode === defaultViewMode) {
          nextPrefs = clearFolderViewModeEntry(nextPrefs, key);
        }
      }
      return {
        defaultViewMode,
        folderPrefs: nextPrefs,
        tabs: s.rememberFolderSort
          ? syncAllPaneTabsSort(
              s.tabs,
              true,
              nextPrefs,
              s.defaultSortField,
              s.defaultSortDirection,
              defaultViewMode
            )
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
  resetFolderViewMode: (path) =>
    set((s) => {
      const targetKey = normalizeFolderKey(path);
      if (!targetKey) return {};
      const nextPrefs = clearFolderViewModeEntry(s.folderPrefs, path);
      const nextTabs = { ...s.tabs };
      for (const paneKey of Object.keys(nextTabs) as PaneId[]) {
        nextTabs[paneKey] = nextTabs[paneKey].map((tab) =>
          normalizeFolderKey(tab.path) === targetKey
            ? { ...tab, viewMode: s.defaultViewMode }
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
            s.defaultSortDirection,
            s.defaultViewMode
          )
        : s.tabs,
    })),
});
