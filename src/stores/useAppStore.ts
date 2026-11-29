import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  COLUMN_MAP,
  mergeColumnWidths,
  sanitizeVisibleColumns,
} from "../lib/columns";
import { sanitizeFolderPrefs } from "../lib/folderPrefs";
import { createOverlaySlice } from "./slices/overlaySlice";
import { createPaneSlice } from "./slices/paneSlice";
import { createSettingsSlice } from "./slices/settingsSlice";
import { createSidebarSlice } from "./slices/sidebarSlice";
import type { AppState } from "./types";

export type { DragOperationState } from "./types";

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
        const activePane = isDualPane
          ? persisted.activePane === "right"
            ? "right"
            : "left"
          : "left";
        return {
          ...currentState,
          ...persisted,
          isDualPane,
          activePane,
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
