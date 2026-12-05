import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronRight,
  FolderPlus,
  Grid3x3,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { formatMessage, getDictionary, getLocalizedTabTitle } from "../../i18n";
import { ALL_COLUMNS } from "../../lib/columns";
import {
  findKnownFolderByPath,
  hasCustomFolderSort,
  isVirtualPath,
} from "../../lib/folderPrefs";
import { api } from "../../lib/tauri";
import { formatBytes, getBreadcrumbSegments, getParentPath } from "../../lib/format";
import { sortAndFilterEntries } from "../../lib/fileActions";
import { useAppStore } from "../../stores/useAppStore";
import {
  VIRTUAL_HOME,
  VIRTUAL_RECYCLE_BIN,
  type FileEntry,
  type PaneId,
  type PaneLayout,
  type ViewMode,
} from "../../types";
import { PopupMenuContainer, PopupMenuDivider, PopupMenuItem } from "../common/PopupMenu";
import { FileList } from "../views/FileList";
import {
  FolderFluentIcon,
  HomeFluentIcon,
  KnownFolderFluentIcon,
  RecycleBinFluentIcon,
} from "../icons/FluentIcons";
import { PaneToolbar } from "./PaneToolbar";
import { HomeView } from "../views/HomeView";

const RecycleBinView = lazy(() =>
  import("../views/RecycleBinView").then((m) => ({
    default: m.RecycleBinView,
  }))
);

interface PaneProps {
  paneId: PaneId;
  onStartPointerDrag: (
    e: React.PointerEvent,
    entry: FileEntry,
    selectedPaths: string[]
  ) => void;
  onRequestNewFolder: () => void;
  onRequestNewFile: () => void;
  onRequestPermanentDelete: (paths: string[]) => void;
  onCustomizeToolbar: () => void;
  onCustomizeColumns: () => void;
  focusAddressSignal: number;
  focusFilterSignal: number;
  refreshSignal: number;
}

function getPaneStatusLabel(
  paneLayout: PaneLayout,
  paneId: PaneId,
  status: {
    leftPane: string;
    rightPane: string;
    topPane: string;
    bottomPane: string;
    topLeftPane: string;
    topRightPane: string;
    bottomLeftPane: string;
    bottomRightPane: string;
  }
): string {
  if (paneLayout === "dual-vertical") {
    return paneId === "left" ? status.topPane : status.bottomPane;
  }
  if (paneLayout === "grid") {
    switch (paneId) {
      case "left":
        return status.topLeftPane;
      case "right":
        return status.topRightPane;
      case "bottomLeft":
        return status.bottomLeftPane;
      case "bottomRight":
        return status.bottomRightPane;
    }
  }
  return paneId === "left" ? status.leftPane : status.rightPane;
}

export const Pane: React.FC<PaneProps> = ({
  paneId,
  onStartPointerDrag,
  onRequestNewFolder,
  onRequestNewFile,
  onRequestPermanentDelete,
  onCustomizeToolbar,
  onCustomizeColumns,
  focusAddressSignal,
  focusFilterSignal,
  refreshSignal,
}) => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const activePane = useAppStore((s) => s.activePane);
  const paneLayout = useAppStore((s) => s.paneLayout);
  const foldersFirst = useAppStore((s) => s.foldersFirst);
  const toolbarEnabled = useAppStore((s) => s.toolbarEnabled);
  const knownFolders = useAppStore((s) => s.knownFolders);
  const rememberFolderSort = useAppStore((s) => s.rememberFolderSort);
  const folderPrefs = useAppStore((s) => s.folderPrefs);
  const tabs = useAppStore((s) => s.tabs[paneId]);
  const activeTabId = useAppStore((s) => s.activeTabId[paneId]);
  const runtime = useAppStore((s) => s.paneRuntime[paneId]);
  const typeAhead = useAppStore((s) =>
    s.typeAhead?.paneId === paneId ? s.typeAhead : null
  );
  const isHoverDropPane = useAppStore((s) =>
    Boolean(
      s.dragState?.active &&
        s.dragState.hoverPane === paneId &&
        !s.dragState.hoverTargetPath
    )
  );

  const setActivePane = useAppStore((s) => s.setActivePane);
  const navigatePane = useAppStore((s) => s.navigatePane);
  const refreshPane = useAppStore((s) => s.refreshPane);
  const notifyFsChanged = useAppStore((s) => s.notifyFsChanged);
  const goBack = useAppStore((s) => s.goBack);
  const goForward = useAppStore((s) => s.goForward);
  const openNewTab = useAppStore((s) => s.openNewTab);
  const closeTab = useAppStore((s) => s.closeTab);
  const switchTab = useAppStore((s) => s.switchTab);
  const setTabFilter = useAppStore((s) => s.setTabFilter);
  const setTabSort = useAppStore((s) => s.setTabSort);
  const setTabViewMode = useAppStore((s) => s.setTabViewMode);
  const resetFolderSort = useAppStore((s) => s.resetFolderSort);
  const showToast = useAppStore((s) => s.showToast);

  const currentTab = tabs.find((tb) => tb.id === activeTabId) ?? tabs[0];
  const isFocused = activePane === paneId;
  const isVirtual = isVirtualPath(currentTab.path);
  const currentViewMode = currentTab.viewMode ?? "details";

  const [editingPath, setEditingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState(currentTab.path);
  const [refreshPulse, setRefreshPulse] = useState(false);
  const [refreshSpinKey, setRefreshSpinKey] = useState(0);
  const [paneRefreshSeq, setPaneRefreshSeq] = useState(0);
  const [sortMenuPos, setSortMenuPos] = useState<{ x: number; y: number } | null>(null);
  const refreshPulseTimerRef = useRef<number | null>(null);
  const lastRefreshSignalRef = useRef(refreshSignal);
  const lastFocusAddressSignalRef = useRef(focusAddressSignal);
  const lastFocusFilterSignalRef = useRef(focusFilterSignal);
  const addressInputRef = useRef<HTMLInputElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (refreshPulseTimerRef.current !== null) {
        window.clearTimeout(refreshPulseTimerRef.current);
      }
    };
  }, []);

  const triggerRefreshFeedback = useCallback(() => {
    setRefreshSpinKey((k) => k + 1);
    setRefreshPulse(true);
    if (refreshPulseTimerRef.current !== null) {
      window.clearTimeout(refreshPulseTimerRef.current);
    }
    refreshPulseTimerRef.current = window.setTimeout(() => {
      refreshPulseTimerRef.current = null;
      setRefreshPulse(false);
    }, 450);
  }, []);

  const handleRefresh = useCallback(() => {
    triggerRefreshFeedback();
    setPaneRefreshSeq((n) => n + 1);
    if (!isVirtual) {
      void api.invalidateDirIcons(currentTab.path).catch(() => {});
    }
    if (currentTab.path !== VIRTUAL_RECYCLE_BIN) {
      notifyFsChanged(currentTab.path);
    }
    void refreshPane(paneId);
  }, [currentTab.path, isVirtual, notifyFsChanged, paneId, refreshPane, triggerRefreshFeedback]);

  useEffect(() => {
    if (refreshSignal > lastRefreshSignalRef.current) {
      lastRefreshSignalRef.current = refreshSignal;
      if (isFocused) {
        handleRefresh();
      }
    }
  }, [refreshSignal, isFocused, handleRefresh]);

  useEffect(() => {
    setPathDraft(currentTab.path);
    setEditingPath(false);
    setSortMenuPos(null);
  }, [currentTab.path]);

  useEffect(() => {
    if (!sortMenuPos) return;
    const close = () => setSortMenuPos(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", close);
    };
  }, [sortMenuPos]);

  useEffect(() => {
    if (!editingPath) return;
    addressInputRef.current?.focus();
    addressInputRef.current?.select();
  }, [editingPath]);

  useEffect(() => {
    if (focusAddressSignal > lastFocusAddressSignalRef.current) {
      lastFocusAddressSignalRef.current = focusAddressSignal;
      if (isFocused) {
        setPathDraft(currentTab.path);
        setEditingPath(true);
      }
    }
  }, [focusAddressSignal, isFocused, currentTab.path]);

  useEffect(() => {
    if (focusFilterSignal > lastFocusFilterSignalRef.current) {
      lastFocusFilterSignalRef.current = focusFilterSignal;
      if (isFocused && !isVirtual) {
        filterInputRef.current?.focus();
        filterInputRef.current?.select();
      }
    }
  }, [focusFilterSignal, isFocused, isVirtual]);

  const filteredEntries = useMemo(
    () =>
      sortAndFilterEntries(
        runtime.entries,
        currentTab.filter,
        currentTab.sortField,
        currentTab.sortDirection,
        foldersFirst,
        t,
        locale
      ),
    [
      runtime.entries,
      currentTab.filter,
      currentTab.sortField,
      currentTab.sortDirection,
      foldersFirst,
      t,
      locale,
    ]
  );

  const selectedBytes = useMemo(() => {
    if (runtime.selectedPaths.length === 0) return 0;
    const set = new Set(runtime.selectedPaths);
    return runtime.entries.reduce(
      (acc, e) => (set.has(e.path) && !e.isDir ? acc + e.size : acc),
      0
    );
  }, [runtime.entries, runtime.selectedPaths]);

  const segments = useMemo(
    () => getBreadcrumbSegments(currentTab.path, t),
    [currentTab.path, t]
  );

  const parentPath = getParentPath(currentTab.path);
  const canBack = currentTab.historyIndex > 0;
  const canForward = currentTab.historyIndex < currentTab.history.length - 1;

  const isPaneDropTarget = isHoverDropPane && !isVirtual;

  const tabIcon = (path: string) => {
    if (path === VIRTUAL_HOME) return <HomeFluentIcon className="w-3.5 h-3.5 shrink-0" />;
    if (path === VIRTUAL_RECYCLE_BIN)
      return <RecycleBinFluentIcon className="w-3.5 h-3.5 shrink-0" />;
    const kf = findKnownFolderByPath(path, knownFolders);
    if (kf) return <KnownFolderFluentIcon id={kf.id} className="w-3.5 h-3.5 shrink-0" />;
    return <FolderFluentIcon className="w-3.5 h-3.5 shrink-0" />;
  };

  return (
    <section
      data-drop-pane={paneId}
      onMouseDown={() => setActivePane(paneId)}
      className={`flex-1 flex flex-col min-w-0 min-h-0 bg-[var(--bg-surface)] relative ${
        isPaneDropTarget ? "ring-2 ring-inset ring-[var(--accent)]" : ""
      }`}
    >
      {/* Active Pane Indicator Line */}
      <div
        className={`h-[2px] w-full shrink-0 transition-colors ${
          isFocused ? "bg-[var(--accent)]" : "bg-transparent"
        }`}
      />

      {/* Tab Strip */}
      <div
        role="tablist"
        className="h-[34px] px-2 flex items-center gap-1 bg-[var(--bg-app)] border-b border-[var(--border-subtle)] overflow-x-auto shrink-0"
      >
        {tabs.map((tab) => {
          const active = tab.id === currentTab.id;
          return (
            <div
              key={tab.id}
              role="tab"
              tabIndex={active ? 0 : -1}
              aria-selected={active}
              onClick={() => void switchTab(paneId, tab.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  void switchTab(paneId, tab.id);
                }
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  closeTab(paneId, tab.id);
                }
              }}
              className={`group flex items-center gap-1.5 h-[26px] max-w-[175px] min-w-[90px] px-2.5 rounded-t-[6px] rounded-b-[4px] text-[12px] cursor-pointer transition-colors shrink-0 ${
                active
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] font-medium shadow-[var(--shadow-card)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              {tabIcon(tab.path)}
              <span className="truncate flex-1">{getLocalizedTabTitle(tab, t)}</span>
              <button
                type="button"
                title={t.toolbar.closeTab}
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(paneId, tab.id);
                }}
                className="w-4 h-4 rounded flex items-center justify-center opacity-0 group-hover:opacity-100 hover:bg-[var(--bg-active)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-opacity"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          title={t.toolbar.newTab}
          onClick={() => void openNewTab(paneId)}
          className="w-6 h-6 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Navigation & Address Bar */}
      <div className="h-[38px] px-2 flex items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            disabled={!canBack}
            title={t.toolbar.back}
            onClick={() => void goBack(paneId)}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-35"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canForward}
            title={t.toolbar.forward}
            onClick={() => void goForward(paneId)}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-35"
          >
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!parentPath}
            title={t.toolbar.up}
            onClick={() => parentPath && void navigatePane(paneId, parentPath, true)}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-35"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title={t.toolbar.refresh}
            onClick={handleRefresh}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] active:scale-90 transition-transform"
          >
            <RefreshCw
              key={runtime.loading ? "loading" : `pulse-${refreshSpinKey}`}
              className={`w-3.5 h-3.5 ${
                runtime.loading
                  ? "animate-spin text-[var(--accent)]"
                  : refreshPulse
                  ? "animate-spin-once text-[var(--accent)]"
                  : ""
              }`}
            />
          </button>
        </div>

        {/* Breadcrumb / Editable Path Box */}
        <div
          onClick={() => {
            if (!editingPath) {
              setPathDraft(currentTab.path);
              setEditingPath(true);
            }
          }}
          className="flex-1 min-w-0 h-[28px] px-2 rounded-md bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] focus-within:border-[var(--accent)] flex items-center overflow-hidden cursor-text"
        >
          {editingPath ? (
            <input
              ref={addressInputRef}
              type="text"
              value={pathDraft}
              onChange={(e) => setPathDraft(e.target.value)}
              onBlur={() => setEditingPath(false)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") {
                  setEditingPath(false);
                  void navigatePane(paneId, pathDraft, true, true);
                } else if (e.key === "Escape") {
                  setEditingPath(false);
                  setPathDraft(currentTab.path);
                }
              }}
              className="w-full bg-transparent outline-none text-[12.5px] text-[var(--text-primary)]"
            />
          ) : (
            <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar w-full">
              {segments.map((seg, i) => (
                <React.Fragment key={seg.path}>
                  {i > 0 && (
                    <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void navigatePane(paneId, seg.path, true);
                    }}
                    className="px-1.5 py-0.5 rounded hover:bg-[var(--bg-hover)] text-[12.5px] text-[var(--text-primary)] whitespace-nowrap shrink-0"
                  >
                    {seg.label}
                  </button>
                </React.Fragment>
              ))}
            </div>
          )}
        </div>

        {/* New Folder (when toolbar hidden) + Filter */}
        {!isVirtual && (
          <>
            {!toolbarEnabled && (
              <button
                type="button"
                title={t.toolbar.newFolder}
                onClick={() => {
                  setActivePane(paneId);
                  onRequestNewFolder();
                }}
                className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] shrink-0"
              >
                <FolderPlus className="w-3.5 h-3.5" />
              </button>
            )}

            <div className="relative w-[150px] shrink-0">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={filterInputRef}
                type="text"
                value={currentTab.filter}
                onChange={(e) => setTabFilter(paneId, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && currentTab.filter) {
                    e.stopPropagation();
                    setTabFilter(paneId, "");
                  }
                }}
                placeholder={t.toolbar.filterPlaceholder}
                className="w-full h-[28px] pl-7 pr-6 rounded-md bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] focus:border-[var(--accent)] outline-none text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              {currentTab.filter && (
                <button
                  type="button"
                  title={t.toolbar.clearFilter}
                  onClick={() => setTabFilter(paneId, "")}
                  className="w-4 h-4 rounded flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </>
        )}
      </div>

      {/* Customizable Action Toolbar */}
      {toolbarEnabled && !isVirtual && (
        <PaneToolbar
          paneId={paneId}
          cwd={currentTab.path}
          onRequestNewFolder={onRequestNewFolder}
          onRequestNewFile={onRequestNewFile}
          onRequestPermanentDelete={onRequestPermanentDelete}
          onCustomizeToolbar={onCustomizeToolbar}
        />
      )}

      {/* Main Content */}
      {currentTab.path === VIRTUAL_HOME ? (
        <HomeView paneId={paneId} />
      ) : currentTab.path === VIRTUAL_RECYCLE_BIN ? (
        <Suspense fallback={null}>
          <RecycleBinView refreshSignal={paneRefreshSeq} />
        </Suspense>
      ) : (
        <FileList
          paneId={paneId}
          cwd={currentTab.path}
          sortedEntries={filteredEntries}
          loading={runtime.loading}
          error={runtime.error}
          refreshEpoch={paneRefreshSeq}
          onStartPointerDrag={onStartPointerDrag}
          onCustomizeColumns={onCustomizeColumns}
        />
      )}

      {/* Type-Ahead Jump Indicator */}
      {!isVirtual && typeAhead && (
        <div
          role="status"
          aria-live="polite"
          aria-label={t.status.typeAheadLabel}
          className={`absolute right-3 bottom-[33px] z-30 pointer-events-none select-none flex items-center gap-1.5 max-w-[240px] px-2.5 py-1 rounded-md border bg-[var(--bg-menu)] shadow-[var(--shadow-menu)] backdrop-blur-md text-[12px] font-medium ${
            typeAhead.matched
              ? "border-[var(--accent)]/60 text-[var(--text-primary)]"
              : "border-[var(--danger)]/60 text-[var(--danger)]"
          }`}
        >
          <Search
            className={`w-3 h-3 shrink-0 ${
              typeAhead.matched ? "text-[var(--accent)]" : "text-[var(--danger)]"
            }`}
          />
          <span className="truncate font-mono whitespace-pre">{typeAhead.query}</span>
        </div>
      )}

      {/* Status Bar */}
      <footer className="h-[25px] px-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] flex items-center justify-between text-[11.5px] text-[var(--text-secondary)] shrink-0 tabular-nums">
        <div className="flex items-center gap-2 truncate">
          {isVirtual ? (
            <span>{getLocalizedTabTitle(currentTab, t)}</span>
          ) : (
            <>
              <span>
                {formatMessage(
                  filteredEntries.length === 1
                    ? t.status.itemCountSingle
                    : t.status.itemCountPlural,
                  { count: filteredEntries.length }
                )}
                {currentTab.filter &&
                  formatMessage(t.status.filteredSuffix, {
                    total: runtime.entries.length,
                  })}
              </span>
              {runtime.selectedPaths.length > 0 && (
                <>
                  <span>·</span>
                  <span className="text-[var(--text-primary)] font-medium">
                    {formatMessage(t.status.selectedCount, {
                      count: runtime.selectedPaths.length,
                    })}
                    {selectedBytes > 0
                      ? ` (${formatBytes(selectedBytes, "auto", locale)})`
                      : ""}
                  </span>
                </>
              )}
            </>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {!isVirtual && currentViewMode !== "details" && (
            <button
              type="button"
              aria-label={t.status.sortByLabel}
              title={t.status.sortByLabel}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                if (sortMenuPos) {
                  setSortMenuPos(null);
                  return;
                }
                const rect = e.currentTarget.getBoundingClientRect();
                setSortMenuPos({
                  x: Math.max(8, rect.right - 208),
                  y: Math.max(8, rect.top - 320),
                });
              }}
              className="h-[19px] px-1.5 rounded flex items-center gap-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <ArrowUpDown className="w-3 h-3" />
              <span>{t.columns[currentTab.sortField]}</span>
              {currentTab.sortDirection === "asc" ? (
                <ArrowUp className="w-2.5 h-2.5" />
              ) : (
                <ArrowDown className="w-2.5 h-2.5" />
              )}
            </button>
          )}

          {!isVirtual && (
            <div
              role="group"
              aria-label={t.status.viewModeLabel}
              className="flex items-center gap-0.5 p-0.5 rounded bg-[var(--bg-app)] border border-[var(--border-subtle)]"
            >
              {(
                [
                  ["details", List, t.status.viewDetails],
                  ["grid-medium", Grid3x3, t.status.viewGridMedium],
                  ["grid-large", LayoutGrid, t.status.viewGridLarge],
                ] as ReadonlyArray<readonly [ViewMode, typeof List, string]>
              ).map(([mode, Icon, label]) => {
                const active = currentViewMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    aria-label={label}
                    aria-pressed={active}
                    title={label}
                    onClick={() => setTabViewMode(paneId, mode)}
                    className={`w-5 h-[17px] rounded-[3px] flex items-center justify-center transition-colors ${
                      active
                        ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <Icon className="w-3 h-3" />
                  </button>
                );
              })}
            </div>
          )}

          <span className="text-[11px] text-[var(--text-muted)] uppercase">
            {getPaneStatusLabel(paneLayout, paneId, t.status)}
          </span>
        </div>
      </footer>

      {sortMenuPos && (
        <PopupMenuContainer x={sortMenuPos.x} y={sortMenuPos.y} widthClass="w-52">
          {ALL_COLUMNS.map((col) => {
            const active = currentTab.sortField === col.id;
            return (
              <PopupMenuItem
                key={col.id}
                icon={
                  active ? (
                    <Check className="w-3.5 h-3.5 text-[var(--accent)]" />
                  ) : (
                    <span className="w-3.5 h-3.5" />
                  )
                }
                label={t.columns[col.id]}
                shortcut={active ? (currentTab.sortDirection === "asc" ? "↑" : "↓") : undefined}
                onClick={() => {
                  setTabSort(paneId, col.id);
                  setSortMenuPos(null);
                }}
              />
            );
          })}
          {rememberFolderSort && hasCustomFolderSort(currentTab.path, folderPrefs) && (
            <>
              <PopupMenuDivider />
              <PopupMenuItem
                icon={<RotateCcw className="w-3.5 h-3.5" />}
                label={t.columns.resetSort}
                onClick={() => {
                  resetFolderSort(currentTab.path);
                  showToast(t.columns.sortResetToast);
                  setSortMenuPos(null);
                }}
              />
            </>
          )}
        </PopupMenuContainer>
      )}
    </section>
  );
};
