import {
  COLUMN_MAP,
  DEFAULT_COLUMN_WIDTHS,
  DEFAULT_VISIBLE_COLUMNS,
  mergeColumnWidths,
  sanitizeVisibleColumns,
} from "../../lib/columns";
import { clearFolderSortEntry, normalizeFolderKey } from "../../lib/folderPrefs";
import { api } from "../../lib/tauri";
import { DEFAULT_TOOLBAR_ITEMS } from "../../lib/toolbarActions";
import type { FolderViewPrefs, PaneId } from "../../types";
import { FALLBACK_TERMINALS, syncAllPaneTabsSort } from "../storeHelpers";
import type { AppSlice, AppState } from "../types";

export type SettingsSlice = Pick<
  AppState,
  | "theme"
  | "density"
  | "locale"
  | "isDualPane"
  | "splitRatio"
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
  | "dateFormat"
  | "sizeFormat"
  | "rememberFolderSort"
  | "defaultSortField"
  | "defaultSortDirection"
  | "folderPrefs"
  | "toolbarEnabled"
  | "toolbarDisplayMode"
  | "toolbarItems"
  | "setTheme"
  | "setDensity"
  | "setIsDualPane"
  | "toggleDualPane"
  | "setSplitRatio"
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
  | "toggleColumn"
  | "setVisibleColumns"
  | "reorderColumn"
  | "setColumnWidth"
  | "setColumnWidths"
  | "resetColumnWidths"
  | "resetColumns"
  | "setDateFormat"
  | "setSizeFormat"
  | "setRememberFolderSort"
  | "setDefaultSort"
  | "resetFolderSort"
  | "clearFolderPrefs"
>;

export const createSettingsSlice: AppSlice<SettingsSlice> = (set, get) => ({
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
  autoCheckUpdates: true,
  globalShortcut: "Alt+E",
  defaultTerminal: "powershell",
  availableTerminals: FALLBACK_TERMINALS,
  visibleColumns: DEFAULT_VISIBLE_COLUMNS,
  columnWidths: { ...DEFAULT_COLUMN_WIDTHS },
  dateFormat: "standard",
  sizeFormat: "auto",
  rememberFolderSort: true,
  defaultSortField: "name",
  defaultSortDirection: "asc",
  folderPrefs: {},
  toolbarEnabled: true,
  toolbarDisplayMode: "icons",
  toolbarItems: DEFAULT_TOOLBAR_ITEMS,

  setTheme: (theme) => set({ theme }),
  setDensity: (density) => set({ density }),
  setIsDualPane: (isDualPane) => {
    const wasDual = get().isDualPane;
    set((s) => ({
      isDualPane,
      activePane: isDualPane ? s.activePane : "left",
    }));
    if (!wasDual && isDualPane) {
      void get().refreshPane("right");
    }
  },
  toggleDualPane: () => {
    const nextDual = !get().isDualPane;
    set((s) => ({
      isDualPane: nextDual,
      activePane: nextDual ? s.activePane : "left",
    }));
    if (nextDual) {
      void get().refreshPane("right");
    }
  },
  setSplitRatio: (splitRatio) =>
    set({ splitRatio: Math.max(0.22, Math.min(0.78, splitRatio)) }),
  setShowHidden: (showHidden) => {
    set({ showHidden });
    void get().refreshPane("left");
    if (get().isDualPane) {
      void get().refreshPane("right");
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
});
