import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  COLUMN_MAP,
  mergeColumnWidths,
  sanitizeVisibleColumns,
} from "../lib/columns";
import { sanitizeFolderPrefs } from "../lib/folderPrefs";
import { getTabTitle } from "../lib/format";
import { TOOLBAR_ACTION_MAP } from "../lib/toolbarActions";
import { createOverlaySlice } from "./slices/overlaySlice";
import { createPaneSlice } from "./slices/paneSlice";
import { createSettingsSlice } from "./slices/settingsSlice";
import { createSidebarSlice } from "./slices/sidebarSlice";
import { makeTab } from "./storeHelpers";
import { VIRTUAL_HOME, type PaneId, type TabState, type ToolbarItem } from "../types";
import type { AppState } from "./types";

export type { DragOperationState } from "./types";

function sanitizePaneTabs(
  rawList: unknown,
  fallback: TabState[]
): TabState[] {
  if (!Array.isArray(rawList)) return fallback;
  const cleaned: TabState[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Partial<TabState>;
    if (typeof raw.id !== "string" || !raw.id.trim()) continue;
    if (typeof raw.path !== "string" || !raw.path.trim()) continue;
    const history = Array.isArray(raw.history)
      ? raw.history.filter((p): p is string => typeof p === "string" && p.length > 0)
      : [];
    const normalizedHistory = history.length > 0 ? history : [raw.path];
    const maxIdx = normalizedHistory.length - 1;
    const historyIndex =
      typeof raw.historyIndex === "number" && Number.isFinite(raw.historyIndex)
        ? Math.max(0, Math.min(maxIdx, Math.round(raw.historyIndex)))
        : maxIdx;
    const sortField =
      raw.sortField && raw.sortField in COLUMN_MAP ? raw.sortField : "name";
    const sortDirection = raw.sortDirection === "desc" ? "desc" : "asc";
    cleaned.push({
      id: raw.id,
      path: raw.path,
      title: typeof raw.title === "string" && raw.title ? raw.title : getTabTitle(raw.path),
      history: normalizedHistory,
      historyIndex,
      filter: typeof raw.filter === "string" ? raw.filter : "",
      sortField,
      sortDirection,
    });
  }
  return cleaned.length > 0 ? cleaned : [makeTab(VIRTUAL_HOME)];
}

export const useAppStore = create<AppState>()(
  persist(
    (...a) => ({
      ...createSettingsSlice(...a),
      ...createSidebarSlice(...a),
      ...createPaneSlice(...a),
      ...createOverlaySlice(...a),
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
        const isDualPane =
          typeof persisted.isDualPane === "boolean"
            ? persisted.isDualPane
            : currentState.isDualPane;
        const activePane: PaneId = isDualPane
          ? persisted.activePane === "right"
            ? "right"
            : "left"
          : "left";
        const splitRatio =
          typeof persisted.splitRatio === "number" && Number.isFinite(persisted.splitRatio)
            ? Math.max(0.22, Math.min(0.78, persisted.splitRatio))
            : currentState.splitRatio;
        const recentLimit =
          typeof persisted.recentLimit === "number" && Number.isFinite(persisted.recentLimit)
            ? Math.max(1, Math.min(50, Math.round(persisted.recentLimit)))
            : currentState.recentLimit;
        const toolbarItems = Array.isArray(persisted.toolbarItems)
          ? persisted.toolbarItems.filter(
              (item): item is ToolbarItem =>
                item === "separator" || Boolean(TOOLBAR_ACTION_MAP[item])
            )
          : currentState.toolbarItems;
        const leftTabs = sanitizePaneTabs(persisted.tabs?.left, currentState.tabs.left);
        const rightTabs = sanitizePaneTabs(persisted.tabs?.right, currentState.tabs.right);
        const rawActiveTabIds = persisted.activeTabId as Partial<Record<PaneId, string>> | undefined;
        const leftActiveId = leftTabs.some((t) => t.id === rawActiveTabIds?.left)
          ? rawActiveTabIds!.left!
          : leftTabs[0].id;
        const rightActiveId = rightTabs.some((t) => t.id === rawActiveTabIds?.right)
          ? rawActiveTabIds!.right!
          : rightTabs[0].id;
        return {
          ...currentState,
          ...persisted,
          isDualPane,
          activePane,
          splitRatio,
          recentLimit,
          toolbarItems,
          tabs: { left: leftTabs, right: rightTabs },
          activeTabId: { left: leftActiveId, right: rightActiveId },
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
