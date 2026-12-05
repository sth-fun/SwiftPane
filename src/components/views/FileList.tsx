import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Folder, Loader2 } from "lucide-react";
import { getDictionary } from "../../i18n";
import { getPathCapabilities } from "../../lib/directoryProvider";
import { normalizeFolderKey } from "../../lib/folderPrefs";
import { getParentPath } from "../../lib/format";
import { openNativeMenuFromEvent } from "../../lib/nativeMenu";
import { api } from "../../lib/tauri";
import {
  getActivePluginColumns,
  makePluginColumnKey,
  resolvePluginIconUrl,
} from "../../plugins/registry";
import { pluginWorkerHost } from "../../plugins/workerHost";
import { useAppStore } from "../../stores/useAppStore";
import type { ColumnKey, FileEntry, PaneId } from "../../types";
import { FileListColumnMenu, FileListHeader } from "./fileList/FileListHeader";
import { FileListRow } from "./fileList/FileListRow";
import { FileListTile } from "./fileList/FileListTile";
import {
  computeGridLayout,
  setPaneGridColumns,
  stepViewMode,
} from "./fileList/gridMetrics";
import { useFileListColumns } from "./fileList/useFileListColumns";
import { useFileListMarquee } from "./fileList/useFileListMarquee";

interface FileListProps {
  paneId: PaneId;
  cwd: string;
  sortedEntries: FileEntry[];
  loading: boolean;
  error: string | null;
  refreshEpoch?: number;
  onStartPointerDrag: (
    e: React.PointerEvent,
    entry: FileEntry,
    selectedPaths: string[]
  ) => void;
  onCustomizeColumns: () => void;
}

export const FileList: React.FC<FileListProps> = ({
  paneId,
  cwd,
  sortedEntries,
  loading,
  error,
  refreshEpoch = 0,
  onStartPointerDrag,
  onCustomizeColumns,
}) => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const density = useAppStore((s) => s.density);
  const doubleClickBlankToGoUp = useAppStore((s) => s.doubleClickBlankToGoUp);
  const visibleColumns = useAppStore((s) => s.visibleColumns);
  const columnWidths = useAppStore((s) => s.columnWidths);
  const hiddenPluginColumns = useAppStore((s) => s.hiddenPluginColumns);
  const pluginColumnWidths = useAppStore((s) => s.pluginColumnWidths);
  const dateFormat = useAppStore((s) => s.dateFormat);
  const sizeFormat = useAppStore((s) => s.sizeFormat);
  const setColumnWidth = useAppStore((s) => s.setColumnWidth);
  const setColumnWidths = useAppStore((s) => s.setColumnWidths);
  const setPluginColumnWidth = useAppStore((s) => s.setPluginColumnWidth);
  const togglePluginColumn = useAppStore((s) => s.togglePluginColumn);
  const resetColumnWidths = useAppStore((s) => s.resetColumnWidths);
  const reorderColumn = useAppStore((s) => s.reorderColumn);
  const toggleColumn = useAppStore((s) => s.toggleColumn);
  const knownFolders = useAppStore((s) => s.knownFolders);
  const rememberFolderSort = useAppStore((s) => s.rememberFolderSort);
  const resetFolderSort = useAppStore((s) => s.resetFolderSort);
  const setDefaultSort = useAppStore((s) => s.setDefaultSort);

  const knownFolderMap = useMemo(
    () =>
      new Map(
        knownFolders.map((kf) => [normalizeFolderKey(kf.path), kf.id])
      ),
    [knownFolders]
  );

  const activePane = useAppStore((s) => s.activePane);
  const currentTab = useAppStore((s) => {
    const list = s.tabs[paneId];
    const id = s.activeTabId[paneId];
    return list.find((tb) => tb.id === id) ?? list[0];
  });
  const runtime = useAppStore((s) => s.paneRuntime[paneId]);
  const renamingItemPath = useAppStore((s) =>
    s.renamingPath?.paneId === paneId ? s.renamingPath.path : null
  );
  const dragHoverPath = useAppStore((s) =>
    s.dragState?.active && s.dragState.hoverPane === paneId
      ? s.dragState.hoverTargetPath
      : null
  );

  const remapRenamedPath = useAppStore((s) => s.remapRenamedPath);
  const notifyFsChanged = useAppStore((s) => s.notifyFsChanged);
  const setActivePane = useAppStore((s) => s.setActivePane);
  const navigatePane = useAppStore((s) => s.navigatePane);
  const goBack = useAppStore((s) => s.goBack);
  const openNewTab = useAppStore((s) => s.openNewTab);
  const setTabSort = useAppStore((s) => s.setTabSort);
  const setTabFilter = useAppStore((s) => s.setTabFilter);
  const setSelection = useAppStore((s) => s.setSelection);
  const setContextMenu = useAppStore((s) => s.setContextMenu);
  const setPreviewTarget = useAppStore((s) => s.setPreviewTarget);
  const setRenamingPath = useAppStore((s) => s.setRenamingPath);
  const setTabViewMode = useAppStore((s) => s.setTabViewMode);
  const refreshPane = useAppStore((s) => s.refreshPane);
  const showToast = useAppStore((s) => s.showToast);
  const pluginsOverview = useAppStore((s) => s.pluginsOverview);
  const activeIconPack = useAppStore((s) => s.activeIconPack);

  const workerStats = useSyncExternalStore(
    (cb) => pluginWorkerHost.subscribe(cb),
    () => pluginWorkerHost.getSnapshot()
  );
  const trippedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const [id, st] of Object.entries(workerStats)) {
      if (st.status === "tripped") ids.add(id);
    }
    return ids;
  }, [workerStats]);
  const allPluginColumns = useMemo(
    () => getActivePluginColumns(pluginsOverview, trippedIds),
    [pluginsOverview, trippedIds]
  );
  const pluginColumns = useMemo(
    () =>
      allPluginColumns.filter((c) => !hiddenPluginColumns.includes(c.fullKey)),
    [allPluginColumns, hiddenPluginColumns]
  );

  const pluginCellCacheRef = useRef<Map<string, string>>(new Map());
  const [pluginCellValuesByPath, setPluginCellValuesByPath] = useState<
    Record<string, Record<string, string>>
  >({});

  useEffect(() => {
    setPluginCellValuesByPath({});
  }, [cwd]);

  const viewMode = currentTab.viewMode ?? "details";
  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;
  const lastWheelStepAtRef = useRef(0);

  const rowHeight = density === "compact" ? 26 : 32;
  const scrollParentRef = useRef<HTMLDivElement>(null);
  const headerRowRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);

  useEffect(() => {
    const el = scrollParentRef.current;
    if (!el) return;
    const syncWidth = () => {
      setContainerWidth(el.clientWidth);
    };
    syncWidth();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", syncWidth);
      return () => window.removeEventListener("resize", syncWidth);
    }
    const ro = new ResizeObserver(syncWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [error]);

  const gridLayout = useMemo(
    () => (viewMode === "details" ? null : computeGridLayout(containerWidth, viewMode)),
    [containerWidth, viewMode]
  );
  const gridColumns = gridLayout?.columns ?? 1;
  const gridColumnsRef = useRef(gridColumns);
  gridColumnsRef.current = gridColumns;

  useEffect(() => {
    setPaneGridColumns(paneId, gridColumns);
  }, [paneId, gridColumns]);

  const virtualRowCount = gridLayout
    ? Math.ceil(sortedEntries.length / gridLayout.columns)
    : sortedEntries.length;

  const virtualizer = useVirtualizer({
    count: virtualRowCount,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => (gridLayout ? gridLayout.rowStride : rowHeight),
    paddingStart: gridLayout ? gridLayout.paddingY : 0,
    paddingEnd: gridLayout ? Math.max(0, gridLayout.paddingY - gridLayout.gapY) : 0,
    overscan: 12,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [rowHeight, viewMode, gridColumns, virtualizer]);

  useEffect(() => {
    const el = scrollParentRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || e.altKey || e.metaKey || e.deltaY === 0) return;
      e.preventDefault();
      const now = Date.now();
      if (now - lastWheelStepAtRef.current < 180) return;
      lastWheelStepAtRef.current = now;
      const delta: -1 | 1 = e.deltaY < 0 ? 1 : -1;
      const next = stepViewMode(viewModeRef.current, delta);
      if (next !== viewModeRef.current) {
        setTabViewMode(paneId, next);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [paneId, setTabViewMode, error]);

  // Reset scroll to top when entering a different folder or switching tabs
  useEffect(() => {
    if (scrollParentRef.current) {
      scrollParentRef.current.scrollTop = 0;
      scrollParentRef.current.scrollLeft = 0;
    }
    virtualizer.scrollToOffset(0);
  }, [cwd, currentTab.id, virtualizer]);

  // Scroll focused item into view only when focusedPath changes
  const lastFocusedPathRef = useRef<string | null>(null);
  useEffect(() => {
    if (runtime.focusedPath === lastFocusedPathRef.current) return;
    lastFocusedPathRef.current = runtime.focusedPath;
    if (!runtime.focusedPath) return;
    const idx = sortedEntriesRef.current.findIndex(
      (e) => e.path === runtime.focusedPath
    );
    if (idx >= 0) {
      const targetRow =
        gridColumnsRef.current > 1 ? Math.floor(idx / gridColumnsRef.current) : idx;
      virtualizer.scrollToIndex(targetRow, { align: "auto" });
    }
  }, [runtime.focusedPath, virtualizer]);

  // Header column menu
  const [colMenu, setColMenu] = useState<{
    x: number;
    y: number;
    targetCol: ColumnKey;
  } | null>(null);
  useEffect(() => {
    if (!colMenu) return;
    const close = () => setColMenu(null);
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
  }, [colMenu]);

  const [showSlowRefreshOverlay, setShowSlowRefreshOverlay] = useState(false);

  useEffect(() => {
    if (!loading || sortedEntries.length === 0) {
      setShowSlowRefreshOverlay(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setShowSlowRefreshOverlay(true);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [loading, sortedEntries.length]);

  const {
    activeResize,
    activePluginResize,
    dragCol,
    gridTemplate,
    containerMinWidth,
    suppressNextSortClickRef,
    startResize,
    startPluginResize,
    startColumnReorder,
    autoFitColumn,
    autoFitAllColumns,
  } = useFileListColumns({
    visibleColumns,
    pluginColumns,
    columnWidths,
    pluginColumnWidths,
    dateFormat,
    sizeFormat,
    locale,
    sortedEntries,
    t,
    headerRowRef,
    scrollParentRef,
    setColumnWidth,
    setColumnWidths,
    setPluginColumnWidth,
    reorderColumn,
  });

  // Inline rename state
  const [renameDraft, setRenameDraft] = useState("");
  const renameDraftRef = useRef(renameDraft);
  renameDraftRef.current = renameDraft;
  const renameInputRef = useRef<HTMLInputElement>(null);
  const sortedEntriesRef = useRef(sortedEntries);
  sortedEntriesRef.current = sortedEntries;
  const isRenamingThisPane = renamingItemPath !== null;

  useEffect(() => {
    if (!renamingItemPath) return;
    const idx = sortedEntriesRef.current.findIndex(
      (e) => e.path === renamingItemPath
    );
    const target = idx >= 0 ? sortedEntriesRef.current[idx] : undefined;
    if (!target || idx < 0) {
      setRenamingPath(null);
      return;
    }
    const targetRow =
      gridColumnsRef.current > 1 ? Math.floor(idx / gridColumnsRef.current) : idx;
    virtualizer.scrollToIndex(targetRow, { align: "auto" });
    setRenameDraft(target.name);
    const timer = window.setTimeout(() => {
      const input = renameInputRef.current;
      if (!input) return;
      input.focus();
      if (!target.isDir) {
        const dot = target.name.lastIndexOf(".");
        if (dot > 0) {
          input.setSelectionRange(0, dot);
          return;
        }
      }
      input.select();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [renamingItemPath, virtualizer, setRenamingPath]);

  useEffect(() => {
    if (!renamingItemPath) return;
    if (!sortedEntries.some((e) => e.path === renamingItemPath)) {
      setRenamingPath(null);
    }
  }, [renamingItemPath, sortedEntries, setRenamingPath]);

  const commitRename = useCallback(
    async (entry: FileEntry) => {
      const next = renameDraftRef.current.trim();
      setRenamingPath(null);
      if (!next || next === entry.name) return;
      try {
        await api.renameItem(entry.path, next);
        if (entry.isDir) {
          remapRenamedPath(entry.path, next);
        }
        notifyFsChanged(cwd);
        await refreshPane(paneId);
      } catch (err) {
        showToast(String(err), "error");
      }
    },
    [
      cwd,
      notifyFsChanged,
      paneId,
      refreshPane,
      remapRenamedPath,
      setRenamingPath,
      showToast,
    ]
  );

  const selectedSet = useMemo(
    () => new Set(runtime.selectedPaths),
    [runtime.selectedPaths]
  );

  const { marqueeRef, suppressNextClickRef, startMarquee } = useFileListMarquee({
    paneId,
    scrollParentRef,
    headerRowRef,
    sortedEntries,
    rowHeight,
    viewMode,
    gridLayout,
    isRenamingThisPane,
    selectedPaths: runtime.selectedPaths,
    setActivePane,
    setSelection,
  });

  const handleRowClick = useCallback(
    (e: React.MouseEvent, entry: FileEntry) => {
      e.stopPropagation();
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        return;
      }
      setActivePane(paneId);

      const currRuntime = useAppStore.getState().paneRuntime[paneId];
      const list = sortedEntriesRef.current;

      if (e.shiftKey && currRuntime.anchorPath) {
        const aIdx = list.findIndex((x) => x.path === currRuntime.anchorPath);
        const bIdx = list.findIndex((x) => x.path === entry.path);
        if (aIdx >= 0 && bIdx >= 0) {
          const [lo, hi] = aIdx < bIdx ? [aIdx, bIdx] : [bIdx, aIdx];
          const range = list.slice(lo, hi + 1).map((x) => x.path);
          setSelection(paneId, range, entry.path, currRuntime.anchorPath);
          return;
        }
      }

      if (e.ctrlKey || e.metaKey) {
        const currSet = new Set(currRuntime.selectedPaths);
        const next = currSet.has(entry.path)
          ? currRuntime.selectedPaths.filter((p) => p !== entry.path)
          : [...currRuntime.selectedPaths, entry.path];
        setSelection(paneId, next, entry.path, entry.path);
        return;
      }

      setSelection(paneId, [entry.path], entry.path, entry.path);
    },
    [paneId, setActivePane, setSelection, suppressNextClickRef]
  );

  const handleRowDoubleClick = useCallback(
    (entry: FileEntry) => {
      if (entry.isDir) {
        void navigatePane(paneId, entry.path, true);
      } else if (!getPathCapabilities(entry.path).openExternal) {
        setPreviewTarget({ paneId, entry });
      } else {
        void api.openItem(entry.path).catch((err) => showToast(String(err), "error"));
      }
    },
    [navigatePane, paneId, setPreviewTarget, showToast]
  );

  const handleMiddleOpenFolder = useCallback(
    (path: string) => {
      void openNewTab(paneId, path, true);
    },
    [openNewTab, paneId]
  );

  const handleRowPointerDragStart = useCallback(
    (e: React.PointerEvent, entry: FileEntry, isSelected: boolean) => {
      setActivePane(paneId);
      const dragTargets = isSelected
        ? useAppStore.getState().paneRuntime[paneId].selectedPaths
        : [entry.path];
      onStartPointerDrag(e, entry, dragTargets);
    },
    [onStartPointerDrag, paneId, setActivePane]
  );

  const handleRowContextMenu = useCallback(
    (e: React.MouseEvent, entry: FileEntry) => {
      e.preventDefault();
      e.stopPropagation();
      setActivePane(paneId);

      const currSet = new Set(useAppStore.getState().paneRuntime[paneId].selectedPaths);
      const activeSel = currSet.has(entry.path)
        ? sortedEntriesRef.current.filter((it) => currSet.has(it.path))
        : [entry];

      if (!currSet.has(entry.path)) {
        setSelection(paneId, [entry.path], entry.path, entry.path);
      }

      if (e.shiftKey) {
        if (!getPathCapabilities(cwd).nativeContextMenu) return;
        openNativeMenuFromEvent(
          activeSel.map((x) => x.path),
          e,
          () => refreshPane(paneId)
        );
        return;
      }

      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        paneId,
        cwd,
        entries: activeSel,
        isBlankArea: false,
      });
    },
    [cwd, paneId, refreshPane, setActivePane, setContextMenu, setSelection]
  );

  const handleBlankContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setActivePane(paneId);
    if (e.shiftKey) {
      if (!getPathCapabilities(cwd).nativeContextMenu) return;
      openNativeMenuFromEvent([cwd], e, () => refreshPane(paneId));
      return;
    }
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      paneId,
      cwd,
      entries: [],
      isBlankArea: true,
    });
  };

  const handleCancelRename = useCallback(() => {
    setRenamingPath(null);
  }, [setRenamingPath]);

  const handleCommitRenameSync = useCallback(
    (entry: FileEntry) => {
      void commitRename(entry);
    },
    [commitRename]
  );

  const handleColumnContextMenu = useCallback(
    (e: React.MouseEvent, col: ColumnKey) => {
      e.preventDefault();
      e.stopPropagation();
      setColMenu({ x: e.clientX, y: e.clientY, targetCol: col });
    },
    []
  );

  useEffect(() => {
    pluginCellCacheRef.current.clear();
    setPluginCellValuesByPath({});
  }, [pluginsOverview, refreshEpoch]);

  const virtualItems = virtualizer.getVirtualItems();
  const visibleRangeKey =
    !gridLayout && pluginColumns.length > 0 && virtualItems.length > 0
      ? `${virtualItems[0].index}-${virtualItems[virtualItems.length - 1].index}:${virtualItems.length}`
      : "";

  useEffect(() => {
    if (!visibleRangeKey || pluginColumns.length === 0 || !pluginsOverview) {
      return;
    }
    const [rangePart] = visibleRangeKey.split(":");
    const [startStr, endStr] = rangePart.split("-");
    const startIdx = Number(startStr);
    const endIdx = Number(endStr);
    if (!Number.isFinite(startIdx) || !Number.isFinite(endIdx)) return;

    const ac = new AbortController();
    const timer = window.setTimeout(() => {
      if (ac.signal.aborted) return;
      const visibleSlice = sortedEntries.slice(startIdx, endIdx + 1);
      if (visibleSlice.length === 0) return;

      const byPlugin = new Map<
        string,
        { colIds: Set<string>; entries: FileEntry[] }
      >();

      const hydratedFromCache: Record<string, Record<string, string>> = {};

      for (const entry of visibleSlice) {
        for (const pCol of pluginColumns) {
          const cacheKey = `${pCol.fullKey}::${entry.path}::${entry.modifiedMs}`;
          const cached = pluginCellCacheRef.current.get(cacheKey);
          if (cached !== undefined) {
            if (cached.length > 0) {
              hydratedFromCache[entry.path] = hydratedFromCache[entry.path] ?? {};
              hydratedFromCache[entry.path][pCol.fullKey] = cached;
            }
            continue;
          }
          let group = byPlugin.get(pCol.pluginId);
          if (!group) {
            group = { colIds: new Set(), entries: [] };
            byPlugin.set(pCol.pluginId, group);
          }
          group.colIds.add(pCol.column.id);
          if (!group.entries.includes(entry)) {
            group.entries.push(entry);
          }
        }
      }

      if (Object.keys(hydratedFromCache).length > 0) {
        setPluginCellValuesByPath((prev) => {
          const next = { ...prev };
          for (const [path, vals] of Object.entries(hydratedFromCache)) {
            next[path] = { ...(next[path] ?? {}), ...vals };
          }
          return next;
        });
      }

      for (const [pluginId, group] of byPlugin.entries()) {
        const plugin = pluginsOverview.plugins.find((p) => p.id === pluginId);
        if (!plugin) continue;
        const colIds = Array.from(group.colIds);
        for (let i = 0; i < group.entries.length; i += 30) {
          const batch = group.entries.slice(i, i + 30);
          void pluginWorkerHost
            .resolveColumns(plugin, colIds, batch, ac.signal)
            .then((resolved) => {
              if (ac.signal.aborted) return;
              const patch: Record<string, Record<string, string>> = {};
              for (const entry of batch) {
                for (const colId of colIds) {
                  const fullKey = makePluginColumnKey(pluginId, colId);
                  const val = resolved?.[colId]?.[entry.path];
                  const normalized = val === undefined || val === null ? "" : String(val);
                  const cache = pluginCellCacheRef.current;
                  const cacheKey = `${fullKey}::${entry.path}::${entry.modifiedMs}`;
                  if (cache.has(cacheKey)) {
                    cache.delete(cacheKey);
                  } else if (cache.size >= 5000) {
                    const oldestKey = cache.keys().next().value;
                    if (oldestKey !== undefined) {
                      cache.delete(oldestKey);
                    }
                  }
                  cache.set(cacheKey, normalized);
                  if (normalized.length > 0) {
                    patch[entry.path] = patch[entry.path] ?? {};
                    patch[entry.path][fullKey] = normalized;
                  }
                }
              }
              if (Object.keys(patch).length > 0) {
                setPluginCellValuesByPath((prev) => {
                  const next = { ...prev };
                  for (const [path, vals] of Object.entries(patch)) {
                    next[path] = { ...(next[path] ?? {}), ...vals };
                  }
                  return next;
                });
              }
            })
            .catch(() => {
              // Handled by workerHost circuit breaker & runtime status
            });
        }
      }
    }, 50);

    return () => {
      window.clearTimeout(timer);
      ac.abort();
    };
  }, [visibleRangeKey, pluginColumns, pluginsOverview, sortedEntries, cwd]);

  const renderConnectingFallback = () => (
    <>
      <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
      <div className="text-[12.5px] text-[var(--text-secondary)]">
        {t.empty.connecting}
      </div>
      {currentTab.historyIndex > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void goBack(paneId);
          }}
          className="mt-1 h-7 px-3 rounded-md text-[12px] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] text-[var(--text-primary)]"
        >
          {t.empty.goBack}
        </button>
      )}
    </>
  );

  if (error) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-2.5 bg-[var(--bg-surface)]">
        <div className="text-[13.5px] font-medium text-[var(--danger)]">
          {t.empty.cannotOpen}
        </div>
        <div className="text-[12px] text-[var(--text-secondary)] max-w-md break-all">
          {error}
        </div>
        <div className="flex items-center gap-2 mt-1">
          <button
            type="button"
            onClick={() => void refreshPane(paneId)}
            className="h-7 px-3 rounded-md text-[12px] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] text-[var(--text-primary)]"
          >
            {t.empty.retry}
          </button>
          {currentTab.historyIndex > 0 && (
            <button
              type="button"
              onClick={() => void goBack(paneId)}
              className="h-7 px-3 rounded-md text-[12px] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] text-[var(--text-primary)]"
            >
              {t.empty.goBack}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 relative flex flex-col bg-[var(--bg-surface)]">
      <div
        ref={scrollParentRef}
        onPointerDown={startMarquee}
        onClick={() => {
          if (suppressNextClickRef.current) {
            suppressNextClickRef.current = false;
            return;
          }
          setActivePane(paneId);
          setSelection(paneId, [], null, null);
        }}
        onDoubleClick={(e) => {
          if (!doubleClickBlankToGoUp || isRenamingThisPane) return;
          const target = e.target as HTMLElement | null;
          if (target?.closest("input, button")) return;
          const parent = getParentPath(cwd);
          if (parent) {
            void navigatePane(paneId, parent, true);
          }
        }}
        onContextMenu={handleBlankContextMenu}
        className="flex-1 min-h-0 overflow-auto relative outline-none"
      >
        <div
          style={
            gridLayout
              ? { width: "100%" }
              : { minWidth: `${containerMinWidth}px`, width: "100%" }
          }
          className={sortedEntries.length > 0 ? "relative min-h-full" : "relative"}
        >
          {!gridLayout && (
            <FileListHeader
              headerRowRef={headerRowRef}
              paneId={paneId}
              visibleColumns={visibleColumns}
              pluginColumns={pluginColumns}
              sortField={currentTab.sortField}
              sortDirection={currentTab.sortDirection}
              gridTemplate={gridTemplate}
              activeResizeCol={activeResize?.col ?? null}
              activePluginResizeKey={activePluginResize?.fullKey ?? null}
              dragCol={dragCol}
              suppressNextSortClickRef={suppressNextSortClickRef}
              t={t}
              onSort={setTabSort}
              onAutoFitColumn={autoFitColumn}
              onStartResize={startResize}
              onStartPluginResize={startPluginResize}
              onStartColumnReorder={startColumnReorder}
              onColumnContextMenu={handleColumnContextMenu}
            />
          )}

          {sortedEntries.length > 0 && (
            <div
              style={{
                height: `${virtualizer.getTotalSize()}px`,
                width: "100%",
                position: "relative",
              }}
            >
              {gridLayout
                ? virtualizer.getVirtualItems().map((vRow) => {
                    const startIdx = vRow.index * gridLayout.columns;
                    const rowItems = sortedEntries.slice(
                      startIdx,
                      startIdx + gridLayout.columns
                    );
                    return (
                      <div
                        key={vRow.index}
                        style={{
                          position: "absolute",
                          top: 0,
                          left: 0,
                          width: "100%",
                          height: `${gridLayout.tileHeight}px`,
                          transform: `translateY(${vRow.start}px)`,
                          paddingLeft: `${gridLayout.paddingX}px`,
                          paddingRight: `${gridLayout.paddingX}px`,
                          display: "grid",
                          gridTemplateColumns: `repeat(${gridLayout.columns}, minmax(0, 1fr))`,
                          columnGap: `${gridLayout.gapX}px`,
                        }}
                      >
                        {rowItems.map((entry) => {
                          const isRenaming = renamingItemPath === entry.path;
                          const knownFolderId = entry.isDir
                            ? knownFolderMap.get(normalizeFolderKey(entry.path))
                            : undefined;

                          return (
                            <FileListTile
                              key={entry.path}
                              entry={entry}
                              viewMode={viewMode as Exclude<typeof viewMode, "details">}
                              tileHeight={gridLayout.tileHeight}
                              thumbBoxSize={gridLayout.thumbBoxSize}
                              thumbRequestSize={gridLayout.thumbRequestSize}
                              isSelected={selectedSet.has(entry.path)}
                              isFocused={
                                activePane === paneId && runtime.focusedPath === entry.path
                              }
                              isDropTarget={Boolean(
                                dragHoverPath &&
                                  entry.isDir &&
                                  dragHoverPath.toLowerCase() === entry.path.toLowerCase()
                              )}
                              isRenaming={isRenaming}
                              knownFolderId={knownFolderId}
                              customIconUrl={
                                resolvePluginIconUrl(activeIconPack, entry) ?? undefined
                              }
                              refreshEpoch={refreshEpoch}
                              renameDraft={isRenaming ? renameDraft : ""}
                              renameInputRef={renameInputRef}
                              t={t}
                              onRowClick={handleRowClick}
                              onRowDoubleClick={handleRowDoubleClick}
                              onMiddleOpenFolder={handleMiddleOpenFolder}
                              onRowPointerDragStart={handleRowPointerDragStart}
                              onRowContextMenu={handleRowContextMenu}
                              onRenameDraftChange={setRenameDraft}
                              onCommitRename={handleCommitRenameSync}
                              onCancelRename={handleCancelRename}
                            />
                          );
                        })}
                      </div>
                    );
                  })
                : virtualizer.getVirtualItems().map((vRow) => {
                    const entry = sortedEntries[vRow.index];
                    if (!entry) return null;
                    const isRenaming = renamingItemPath === entry.path;
                    const knownFolderId = entry.isDir
                      ? knownFolderMap.get(normalizeFolderKey(entry.path))
                      : undefined;

                    return (
                      <FileListRow
                        key={entry.path}
                        entry={entry}
                        translateY={vRow.start}
                        rowHeight={rowHeight}
                        gridTemplate={gridTemplate}
                        visibleColumns={visibleColumns}
                        pluginColumns={pluginColumns.length > 0 ? pluginColumns : undefined}
                        pluginCellValues={
                          pluginColumns.length > 0
                            ? pluginCellValuesByPath[entry.path]
                            : undefined
                        }
                        dateFormat={dateFormat}
                        sizeFormat={sizeFormat}
                        locale={locale}
                        isSelected={selectedSet.has(entry.path)}
                        isFocused={
                          activePane === paneId && runtime.focusedPath === entry.path
                        }
                        isDropTarget={Boolean(
                          dragHoverPath &&
                            entry.isDir &&
                            dragHoverPath.toLowerCase() === entry.path.toLowerCase()
                        )}
                        isRenaming={isRenaming}
                        knownFolderId={knownFolderId}
                        customIconUrl={
                          resolvePluginIconUrl(activeIconPack, entry) ?? undefined
                        }
                        refreshEpoch={refreshEpoch}
                        renameDraft={isRenaming ? renameDraft : ""}
                        renameInputRef={renameInputRef}
                        t={t}
                        onRowClick={handleRowClick}
                        onRowDoubleClick={handleRowDoubleClick}
                        onMiddleOpenFolder={handleMiddleOpenFolder}
                        onRowPointerDragStart={handleRowPointerDragStart}
                        onRowContextMenu={handleRowContextMenu}
                        onRenameDraftChange={setRenameDraft}
                        onCommitRename={handleCommitRenameSync}
                        onCancelRename={handleCancelRename}
                      />
                    );
                  })}
            </div>
          )}

          <div
            ref={marqueeRef}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              display: "none",
            }}
            className="pointer-events-none z-[15] border border-[var(--accent)] bg-[var(--accent)]/15 rounded-[2px]"
          />
        </div>

        {/* Empty / Loading States */}
        {sortedEntries.length === 0 && (
          <div
            className={`sticky left-0 ${
              gridLayout ? "min-h-full" : "min-h-[calc(100%-30px)]"
            } flex flex-col items-center justify-center py-8 text-[var(--text-muted)] gap-2.5`}
          >
            {loading ? (
              renderConnectingFallback()
            ) : currentTab.filter ? (
              <>
                <div className="text-[13px]">{t.empty.noMatches}</div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setTabFilter(paneId, "");
                  }}
                  className="h-7 px-3 rounded-md text-[12px] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] text-[var(--text-primary)]"
                >
                  {t.empty.clearFilter}
                </button>
              </>
            ) : (
              <>
                <Folder className="w-9 h-9 opacity-30" />
                <div className="text-[13px]">{t.empty.folderEmpty}</div>
              </>
            )}
          </div>
        )}
      </div>

      {showSlowRefreshOverlay && (
        <div
          className={`absolute inset-x-0 ${
            gridLayout ? "top-0" : "top-[30px]"
          } bottom-0 z-30 flex flex-col items-center justify-center gap-2.5 bg-[var(--bg-surface)]/80 backdrop-blur-[1.5px]`}
        >
          {renderConnectingFallback()}
        </div>
      )}

      {colMenu && (
        <FileListColumnMenu
          x={colMenu.x}
          y={colMenu.y}
          targetCol={colMenu.targetCol}
          cwd={cwd}
          visibleColumns={visibleColumns}
          allPluginColumns={allPluginColumns}
          hiddenPluginColumns={hiddenPluginColumns}
          rememberFolderSort={rememberFolderSort}
          sortField={currentTab.sortField}
          sortDirection={currentTab.sortDirection}
          t={t}
          onToggleColumn={toggleColumn}
          onTogglePluginColumn={togglePluginColumn}
          onAutoFitColumn={autoFitColumn}
          onAutoFitAllColumns={autoFitAllColumns}
          onResetColumnWidths={resetColumnWidths}
          onResetFolderSort={resetFolderSort}
          onSetDefaultSort={setDefaultSort}
          onShowToast={showToast}
          onCustomizeColumns={onCustomizeColumns}
          onClose={() => setColMenu(null)}
        />
      )}
    </div>
  );
};
