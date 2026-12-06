import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  COLUMN_MAP,
  mergeColumnWidths,
  sanitizeVisibleColumns,
} from "../lib/columns";
import { VIEW_MODES, isViewMode, sanitizeFolderPrefs } from "../lib/folderPrefs";
import { getTabTitle } from "../lib/format";
import {
  PANE_LAYOUTS,
  getVisiblePanes,
  isMultiPaneLayout,
} from "../lib/paneLayout";
import {
  sanitizeContextMenuItems,
  sanitizeHiddenContextMenuPlugins,
} from "../lib/contextMenuItems";
import { TOOLBAR_ACTION_MAP } from "../lib/toolbarActions";
import { hasCommunityLocale, isValidLocaleCode, SUPPORTED_LOCALES } from "../i18n";
import { createOverlaySlice } from "./slices/overlaySlice";
import { createPaneSlice } from "./slices/paneSlice";
import { createSettingsSlice } from "./slices/settingsSlice";
import { createSidebarSlice } from "./slices/sidebarSlice";
import { createUpdateSlice } from "./slices/updateSlice";
import { makeTab } from "./storeHelpers";
import {
  ALL_PANE_IDS,
  VIRTUAL_HOME,
  type DateFormatMode,
  type DensityMode,
  type PaneId,
  type PaneLayout,
  type PinnedCustomItem,
  type SizeFormatMode,
  type TabState,
  type ThemeMode,
  type ToolbarDisplayMode,
  type ToolbarItem,
} from "../types";
import type { AppState } from "./types";

export type { DragOperationState } from "./types";

export function sanitizePaneTabs(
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
    const viewMode = isViewMode(raw.viewMode) ? raw.viewMode : "details";
    cleaned.push({
      id: raw.id,
      path: raw.path,
      title: typeof raw.title === "string" && raw.title ? raw.title : getTabTitle(raw.path),
      history: normalizedHistory,
      historyIndex,
      filter: typeof raw.filter === "string" ? raw.filter : "",
      sortField,
      sortDirection,
      viewMode,
    });
  }
  return cleaned.length > 0 ? cleaned : [makeTab(VIRTUAL_HOME)];
}

const THEME_MODES: readonly ThemeMode[] = ["system", "light", "dark"];
const DENSITY_MODES: readonly DensityMode[] = ["comfortable", "compact"];
const DATE_FORMAT_MODES: readonly DateFormatMode[] = ["standard", "seconds", "relative"];
const SIZE_FORMAT_MODES: readonly SizeFormatMode[] = ["auto", "kb", "bytes"];
const TOOLBAR_DISPLAY_MODES: readonly ToolbarDisplayMode[] = ["icons", "icons-labels"];

function pickEnum<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  return typeof raw === "string" && (allowed as readonly string[]).includes(raw)
    ? (raw as T)
    : fallback;
}

function pickBoolean(raw: unknown, fallback: boolean): boolean {
  return typeof raw === "boolean" ? raw : fallback;
}

function pickClampedNumber(
  raw: unknown,
  min: number,
  max: number,
  fallback: number,
  round = false
): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
  const val = round ? Math.round(raw) : raw;
  return Math.max(min, Math.min(max, val));
}

function sanitizeCustomPinned(raw: unknown): PinnedCustomItem[] {
  if (!Array.isArray(raw)) return [];
  const items: PinnedCustomItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const candidate = item as Partial<PinnedCustomItem>;
    if (
      typeof candidate.id === "string" &&
      candidate.id.trim() &&
      typeof candidate.name === "string" &&
      candidate.name.trim() &&
      typeof candidate.path === "string" &&
      candidate.path.trim()
    ) {
      items.push({
        id: candidate.id,
        name: candidate.name,
        path: candidate.path,
      });
    }
  }
  return items;
}

export function mergePersistedState(
  persistedState: unknown,
  currentState: AppState
): AppState {
  const persisted = (
    persistedState && typeof persistedState === "object" ? persistedState : {}
  ) as Partial<AppState>;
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
    ? persisted.hiddenKnownIds.filter((id): id is string => typeof id === "string")
    : [];
  const defaultTerminal =
    typeof persisted.defaultTerminal === "string" &&
    persisted.defaultTerminal.trim()
      ? persisted.defaultTerminal
      : currentState.defaultTerminal;
  const paneLayout: PaneLayout =
    typeof persisted.paneLayout === "string" &&
    (PANE_LAYOUTS as readonly string[]).includes(persisted.paneLayout)
      ? (persisted.paneLayout as PaneLayout)
      : typeof persisted.isDualPane === "boolean"
        ? persisted.isDualPane
          ? "dual-horizontal"
          : "single"
        : currentState.paneLayout;
  const isDualPane = isMultiPaneLayout(paneLayout);
  const visiblePanes = getVisiblePanes(paneLayout);
  const activePane: PaneId =
    typeof persisted.activePane === "string" &&
    visiblePanes.includes(persisted.activePane as PaneId)
      ? (persisted.activePane as PaneId)
      : "left";
  const splitRatio = pickClampedNumber(persisted.splitRatio, 0.22, 0.78, currentState.splitRatio);
  const verticalSplitRatio = pickClampedNumber(
    persisted.verticalSplitRatio,
    0.22,
    0.78,
    currentState.verticalSplitRatio
  );
  const sidebarWidth = pickClampedNumber(
    persisted.sidebarWidth,
    160,
    420,
    currentState.sidebarWidth,
    true
  );
  const recentLimit = pickClampedNumber(
    persisted.recentLimit,
    1,
    50,
    currentState.recentLimit,
    true
  );
  const recentPaths = Array.isArray(persisted.recentPaths)
    ? persisted.recentPaths
        .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
        .slice(0, recentLimit)
    : currentState.recentPaths;
  const toolbarItems = Array.isArray(persisted.toolbarItems)
    ? persisted.toolbarItems.filter(
        (item): item is ToolbarItem =>
          item === "separator" || Boolean(TOOLBAR_ACTION_MAP[item])
      )
    : currentState.toolbarItems;
  const rawActiveTabIds = persisted.activeTabId as Partial<Record<PaneId, string>> | undefined;
  const tabs = {} as Record<PaneId, TabState[]>;
  const activeTabId = {} as Record<PaneId, string>;
  for (const paneId of ALL_PANE_IDS) {
    const cleanedTabs = sanitizePaneTabs(
      persisted.tabs?.[paneId],
      currentState.tabs[paneId]
    );
    tabs[paneId] = cleanedTabs;
    const rawId = rawActiveTabIds?.[paneId];
    activeTabId[paneId] = cleanedTabs.some((t) => t.id === rawId)
      ? rawId!
      : cleanedTabs[0].id;
  }
  return {
    ...currentState,
    theme: pickEnum(persisted.theme, THEME_MODES, currentState.theme),
    density: pickEnum(persisted.density, DENSITY_MODES, currentState.density),
    locale:
      typeof persisted.locale === "string" &&
      (SUPPORTED_LOCALES.includes(
        persisted.locale as (typeof SUPPORTED_LOCALES)[number]
      ) ||
        hasCommunityLocale(persisted.locale))
        ? persisted.locale
        : currentState.locale,
    paneLayout,
    isDualPane,
    activePane,
    splitRatio,
    verticalSplitRatio,
    sidebarWidth,
    showHidden: pickBoolean(persisted.showHidden, currentState.showHidden),
    foldersFirst: pickBoolean(persisted.foldersFirst, currentState.foldersFirst),
    doubleClickBlankToGoUp: pickBoolean(
      persisted.doubleClickBlankToGoUp,
      currentState.doubleClickBlankToGoUp
    ),
    minimizeToTray: pickBoolean(persisted.minimizeToTray, currentState.minimizeToTray),
    autoCheckUpdates: pickBoolean(
      persisted.autoCheckUpdates,
      currentState.autoCheckUpdates
    ),
    globalShortcut:
      typeof persisted.globalShortcut === "string"
        ? persisted.globalShortcut
        : currentState.globalShortcut,
    defaultTerminal,
    visibleColumns: sanitizeVisibleColumns(
      persisted.visibleColumns ?? currentState.visibleColumns
    ),
    columnWidths: mergeColumnWidths(
      persisted.columnWidths ?? currentState.columnWidths
    ),
    dateFormat: pickEnum(persisted.dateFormat, DATE_FORMAT_MODES, currentState.dateFormat),
    sizeFormat: pickEnum(persisted.sizeFormat, SIZE_FORMAT_MODES, currentState.sizeFormat),
    rememberFolderSort: pickBoolean(
      persisted.rememberFolderSort,
      currentState.rememberFolderSort
    ),
    defaultSortField,
    defaultSortDirection,
    defaultViewMode: pickEnum(
      persisted.defaultViewMode,
      VIEW_MODES,
      currentState.defaultViewMode
    ),
    folderPrefs: sanitizeFolderPrefs(persisted.folderPrefs),
    customPinned: sanitizeCustomPinned(persisted.customPinned),
    hiddenKnownIds,
    recentEnabled: pickBoolean(persisted.recentEnabled, currentState.recentEnabled),
    recentLimit,
    recentPaths,
    toolbarEnabled: pickBoolean(persisted.toolbarEnabled, currentState.toolbarEnabled),
    toolbarDisplayMode: pickEnum(
      persisted.toolbarDisplayMode,
      TOOLBAR_DISPLAY_MODES,
      currentState.toolbarDisplayMode
    ),
    toolbarItems,
    contextMenuItems: sanitizeContextMenuItems(persisted.contextMenuItems),
    hiddenContextMenuPlugins: sanitizeHiddenContextMenuPlugins(
      persisted.hiddenContextMenuPlugins
    ),
    hiddenPluginColumns: Array.isArray(persisted.hiddenPluginColumns)
      ? persisted.hiddenPluginColumns.filter(
          (k): k is string => typeof k === "string" && k.startsWith("plugin:")
        )
      : currentState.hiddenPluginColumns,
    pluginColumnWidths:
      persisted.pluginColumnWidths && typeof persisted.pluginColumnWidths === "object"
        ? Object.fromEntries(
            Object.entries(persisted.pluginColumnWidths)
              .filter(
                ([k, v]) =>
                  k.startsWith("plugin:") && typeof v === "number" && Number.isFinite(v)
              )
              .map(([k, v]) => [k, Math.max(60, Math.min(600, Math.round(v as number)))])
          )
        : currentState.pluginColumnWidths,
    activeIconPackKey:
      typeof persisted.activeIconPackKey === "string" &&
      persisted.activeIconPackKey.includes(":")
        ? persisted.activeIconPackKey
        : null,
    communityLocaleKey:
      typeof persisted.communityLocaleKey === "string" &&
      isValidLocaleCode(persisted.communityLocaleKey)
        ? persisted.communityLocaleKey
        : null,
    tabs,
    activeTabId,
  };
}

export const useAppStore = create<AppState>()(
  persist(
    (...a) => ({
      ...createSettingsSlice(...a),
      ...createSidebarSlice(...a),
      ...createPaneSlice(...a),
      ...createOverlaySlice(...a),
      ...createUpdateSlice(...a),
    }),
    {
      name: "swiftpane-storage-v1",
      partialize: (state) => ({
        theme: state.theme,
        density: state.density,
        locale: state.locale,
        paneLayout: state.paneLayout,
        isDualPane: state.isDualPane,
        splitRatio: state.splitRatio,
        verticalSplitRatio: state.verticalSplitRatio,
        sidebarWidth: state.sidebarWidth,
        showHidden: state.showHidden,
        foldersFirst: state.foldersFirst,
        doubleClickBlankToGoUp: state.doubleClickBlankToGoUp,
        minimizeToTray: state.minimizeToTray,
        autoCheckUpdates: state.autoCheckUpdates,
        globalShortcut: state.globalShortcut,
        defaultTerminal: state.defaultTerminal,
        visibleColumns: state.visibleColumns,
        columnWidths: state.columnWidths,
        hiddenPluginColumns: state.hiddenPluginColumns,
        pluginColumnWidths: state.pluginColumnWidths,
        activeIconPackKey: state.activeIconPackKey,
        communityLocaleKey: state.communityLocaleKey,
        dateFormat: state.dateFormat,
        sizeFormat: state.sizeFormat,
        rememberFolderSort: state.rememberFolderSort,
        defaultSortField: state.defaultSortField,
        defaultSortDirection: state.defaultSortDirection,
        defaultViewMode: state.defaultViewMode,
        folderPrefs: state.folderPrefs,
        customPinned: state.customPinned,
        hiddenKnownIds: state.hiddenKnownIds,
        recentEnabled: state.recentEnabled,
        recentLimit: state.recentLimit,
        recentPaths: state.recentPaths,
        toolbarEnabled: state.toolbarEnabled,
        toolbarDisplayMode: state.toolbarDisplayMode,
        toolbarItems: state.toolbarItems,
        contextMenuItems: state.contextMenuItems,
        hiddenContextMenuPlugins: state.hiddenContextMenuPlugins,
        activePane: state.activePane,
        tabs: {
          left: (state.tabs.left ?? []).map((tab) => ({ ...tab, filter: "" })),
          right: (state.tabs.right ?? []).map((tab) => ({ ...tab, filter: "" })),
          bottomLeft: (state.tabs.bottomLeft ?? []).map((tab) => ({
            ...tab,
            filter: "",
          })),
          bottomRight: (state.tabs.bottomRight ?? []).map((tab) => ({
            ...tab,
            filter: "",
          })),
        },
        activeTabId: state.activeTabId,
      }),
      merge: mergePersistedState,
    }
  )
);
