import React, { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Cloud,
  Folder,
  HardDrive,
  Loader2,
} from "lucide-react";
import { getDictionary } from "../../i18n";
import { ALL_COLUMNS, COLUMN_MAP } from "../../lib/columns";
import { hasCustomFolderSort, normalizeFolderKey } from "../../lib/folderPrefs";
import {
  formatAttributes,
  formatBytes,
  formatDateTime,
  getParentPath,
  iconUrl,
} from "../../lib/format";
import { sortAndFilterEntries } from "../../lib/fileActions";
import { api } from "../../lib/tauri";
import { useAppStore } from "../../stores/useAppStore";
import type { ColumnKey, FileEntry, PaneId, SortField } from "../../types";
import { KnownFolderFluentIcon } from "../icons/FluentIcons";

interface FileListProps {
  paneId: PaneId;
  cwd: string;
  entries: FileEntry[];
  loading: boolean;
  error: string | null;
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
  entries,
  loading,
  error,
  onStartPointerDrag,
  onCustomizeColumns,
}) => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const density = useAppStore((s) => s.density);
  const foldersFirst = useAppStore((s) => s.foldersFirst);
  const doubleClickBlankToGoUp = useAppStore((s) => s.doubleClickBlankToGoUp);
  const visibleColumns = useAppStore((s) => s.visibleColumns);
  const columnWidths = useAppStore((s) => s.columnWidths);
  const dateFormat = useAppStore((s) => s.dateFormat);
  const sizeFormat = useAppStore((s) => s.sizeFormat);
  const setColumnWidth = useAppStore((s) => s.setColumnWidth);
  const setColumnWidths = useAppStore((s) => s.setColumnWidths);
  const resetColumnWidths = useAppStore((s) => s.resetColumnWidths);
  const reorderColumn = useAppStore((s) => s.reorderColumn);
  const toggleColumn = useAppStore((s) => s.toggleColumn);
  const knownFolders = useAppStore((s) => s.knownFolders);
  const rememberFolderSort = useAppStore((s) => s.rememberFolderSort);
  const folderPrefs = useAppStore((s) => s.folderPrefs);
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
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const runtime = useAppStore((s) => s.paneRuntime[paneId]);
  const renamingPath = useAppStore((s) => s.renamingPath);
  const dragState = useAppStore((s) => s.dragState);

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
  const setRenamingPath = useAppStore((s) => s.setRenamingPath);
  const refreshPane = useAppStore((s) => s.refreshPane);
  const showToast = useAppStore((s) => s.showToast);

  const currentTab =
    tabs[paneId].find((tb) => tb.id === activeTabId[paneId]) ?? tabs[paneId][0];

  const sortedEntries = useMemo(
    () =>
      sortAndFilterEntries(
        entries,
        currentTab.filter,
        currentTab.sortField,
        currentTab.sortDirection,
        foldersFirst
      ),
    [entries, currentTab.filter, currentTab.sortField, currentTab.sortDirection, foldersFirst]
  );

  const rowHeight = density === "compact" ? 26 : 32;
  const scrollParentRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: sortedEntries.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => rowHeight,
    overscan: 12,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [rowHeight, virtualizer]);

  // Reset scroll to top when entering a different folder or switching tabs
  useEffect(() => {
    if (scrollParentRef.current) {
      scrollParentRef.current.scrollTop = 0;
      scrollParentRef.current.scrollLeft = 0;
    }
    virtualizer.scrollToOffset(0);
  }, [cwd, currentTab.id, virtualizer]);

  // Scroll focused item into view when using keyboard navigation
  useEffect(() => {
    if (!runtime.focusedPath) return;
    const idx = sortedEntries.findIndex((e) => e.path === runtime.focusedPath);
    if (idx >= 0) {
      virtualizer.scrollToIndex(idx, { align: "auto" });
    }
  }, [runtime.focusedPath, sortedEntries, virtualizer]);

  // Header column menu
  const [colMenu, setColMenu] = useState<{
    x: number;
    y: number;
    targetCol: ColumnKey;
  } | null>(null);
  useEffect(() => {
    if (!colMenu) return;
    const close = () => setColMenu(null);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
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

  // Column resize, header reorder, & marquee drag-selection handling
  const headerRowRef = useRef<HTMLDivElement>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const colDragCleanupRef = useRef<(() => void) | null>(null);
  const marqueeCleanupRef = useRef<(() => void) | null>(null);
  const suppressNextSortClickRef = useRef(false);
  const suppressNextClickRef = useRef(false);
  const measureCtxRef = useRef<CanvasRenderingContext2D | null>(null);

  const [activeResize, setActiveResize] = useState<{
    col: ColumnKey;
    width: number;
    lockNameWidth: number;
    lockScrollWidth: number;
  } | null>(null);
  const [dragCol, setDragCol] = useState<{
    col: ColumnKey;
    fromIdx: number;
    targetIdx: number | null;
  } | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
      colDragCleanupRef.current?.();
      marqueeCleanupRef.current?.();
    };
  }, []);

  const colWidth = (col: ColumnKey): number =>
    columnWidths[col] ?? COLUMN_MAP[col].defaultWidth;

  const startResize = (
    col: ColumnKey,
    startX: number,
    cellEl: HTMLElement | null
  ) => {
    resizeCleanupRef.current?.();

    const meta = COLUMN_MAP[col];
    const initW = cellEl
      ? Math.round(cellEl.getBoundingClientRect().width)
      : colWidth(col);
    const nameCellEl =
      headerRowRef.current?.querySelector<HTMLElement>('[data-col="name"]') ?? null;
    const lockNameWidth = nameCellEl
      ? Math.round(nameCellEl.getBoundingClientRect().width)
      : Math.max(160, colWidth("name"));
    const fallbackMinWidth =
      visibleColumns.reduce(
        (sum, c, idx) => sum + (idx === 0 ? Math.max(160, colWidth("name")) : colWidth(c)),
        0
      ) + 20;
    const lockScrollWidth = scrollParentRef.current
      ? scrollParentRef.current.scrollWidth
      : fallbackMinWidth;

    const minW = meta.minWidth;
    const maxW = meta.maxWidth;
    let latestWidth = Math.max(minW, Math.min(maxW, initW));
    let rafId: number | null = null;

    setActiveResize({
      col,
      width: latestWidth,
      lockNameWidth,
      lockScrollWidth,
    });

    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMove = (ev: MouseEvent) => {
      latestWidth = Math.max(
        minW,
        Math.min(maxW, Math.round(initW + (ev.clientX - startX)))
      );
      if (rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          setActiveResize((prev) =>
            prev ? { ...prev, width: latestWidth } : prev
          );
        });
      }
    };

    const cleanup = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onFinish);
      window.removeEventListener("blur", onFinish);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      if (resizeCleanupRef.current === cleanup) {
        resizeCleanupRef.current = null;
      }
      setActiveResize(null);
    };

    const onFinish = () => {
      cleanup();
      setColumnWidth(col, latestWidth);
    };

    resizeCleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onFinish);
    window.addEventListener("blur", onFinish);
  };

  const startColumnReorder = (
    col: ColumnKey,
    fromIdx: number,
    startX: number
  ) => {
    if (COLUMN_MAP[col].locked || fromIdx <= 0) return;
    colDragCleanupRef.current?.();

    let dragging = false;
    let targetIdx: number | null = null;
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;

    const findTargetIdx = (clientX: number): number | null => {
      const header = headerRowRef.current;
      if (!header || visibleColumns.length <= 2) return null;
      const cells = Array.from(
        header.querySelectorAll<HTMLElement>("[data-col]")
      );
      let firstNonLockedLeft = Number.POSITIVE_INFINITY;
      let lastNonLockedRight = Number.NEGATIVE_INFINITY;

      for (let i = 1; i < cells.length; i++) {
        const rect = cells[i].getBoundingClientRect();
        if (i === 1) firstNonLockedLeft = rect.left;
        lastNonLockedRight = rect.right;
        if (clientX >= rect.left && clientX <= rect.right) {
          return i;
        }
      }
      if (clientX < firstNonLockedLeft) return 1;
      if (clientX > lastNonLockedRight) return cells.length - 1;
      return null;
    };

    const onMove = (ev: PointerEvent) => {
      if (!dragging) {
        if (Math.abs(ev.clientX - startX) < 6) return;
        dragging = true;
        suppressNextSortClickRef.current = true;
        document.body.style.cursor = "grabbing";
        document.body.style.userSelect = "none";
      }
      const nextTarget = findTargetIdx(ev.clientX);
      targetIdx = nextTarget;
      setDragCol({ col, fromIdx, targetIdx: nextTarget });
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("blur", onEnd);
      if (dragging) {
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        window.setTimeout(() => {
          suppressNextSortClickRef.current = false;
        }, 0);
      }
      if (colDragCleanupRef.current === cleanup) {
        colDragCleanupRef.current = null;
      }
      setDragCol(null);
    };

    const onEnd = () => {
      const dropTarget = targetIdx;
      const didDrag = dragging;
      cleanup();
      if (didDrag && dropTarget !== null && dropTarget !== fromIdx) {
        reorderColumn(fromIdx, dropTarget);
      }
    };

    colDragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("blur", onEnd);
  };

  // Inline rename state
  const [renameDraft, setRenameDraft] = useState("");
  const renameInputRef = useRef<HTMLInputElement>(null);
  const isRenamingThisPane = renamingPath?.paneId === paneId;

  useEffect(() => {
    if (!isRenamingThisPane || !renamingPath) return;
    const target = entries.find((e) => e.path === renamingPath.path);
    if (!target) return;
    setRenameDraft(target.name);
    window.setTimeout(() => {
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
    }, 10);
  }, [isRenamingThisPane, renamingPath, entries]);

  const commitRename = async (entry: FileEntry) => {
    const next = renameDraft.trim();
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
  };

  const selectedSet = useMemo(
    () => new Set(runtime.selectedPaths),
    [runtime.selectedPaths]
  );

  const startMarquee = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || isRenamingThisPane || sortedEntries.length === 0) {
      return;
    }
    const el = scrollParentRef.current;
    if (!el) return;
    const target = e.target as HTMLElement | null;
    if (
      (headerRowRef.current && target && headerRowRef.current.contains(target)) ||
      target?.closest("input, button")
    ) {
      return;
    }

    const rect = el.getBoundingClientRect();
    // Ignore pointer downs on native scrollbars
    if (
      e.clientX >= rect.left + el.clientWidth ||
      e.clientY >= rect.top + el.clientHeight
    ) {
      return;
    }

    marqueeCleanupRef.current?.();

    const HEADER_HEIGHT = 30;
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startContentX = e.clientX - rect.left + el.scrollLeft;
    const startContentY = Math.max(
      HEADER_HEIGHT,
      e.clientY - rect.top + el.scrollTop
    );
    const initialSelection = [...runtime.selectedPaths];
    const isCtrl = e.ctrlKey || e.metaKey;
    const isShift = e.shiftKey;

    let currClientX = e.clientX;
    let currClientY = e.clientY;
    let dragging = false;
    let rafId: number | null = null;
    let lastRangeKey = "";

    const prevUserSelect = document.body.style.userSelect;

    const updateMarquee = (): boolean => {
      const boxRect = el.getBoundingClientRect();
      let didAutoScroll = false;

      const topEdge = boxRect.top + HEADER_HEIGHT + 28;
      const bottomEdge = boxRect.bottom - 28;
      if (currClientY < topEdge && el.scrollTop > 0) {
        const speed = Math.min(18, Math.max(4, Math.ceil((topEdge - currClientY) / 4)));
        el.scrollTop = Math.max(0, el.scrollTop - speed);
        didAutoScroll = true;
      } else if (currClientY > bottomEdge) {
        const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
        if (el.scrollTop < maxScrollTop) {
          const speed = Math.min(18, Math.max(4, Math.ceil((currClientY - bottomEdge) / 4)));
          el.scrollTop = Math.min(maxScrollTop, el.scrollTop + speed);
          didAutoScroll = true;
        }
      }

      const currContentX = Math.max(
        0,
        Math.min(el.scrollWidth, currClientX - boxRect.left + el.scrollLeft)
      );
      const currContentY = Math.max(
        HEADER_HEIGHT,
        Math.min(el.scrollHeight, currClientY - boxRect.top + el.scrollTop)
      );

      const left = Math.min(startContentX, currContentX);
      const top = Math.max(HEADER_HEIGHT, Math.min(startContentY, currContentY));
      const right = Math.max(startContentX, currContentX);
      const bottom = Math.max(startContentY, currContentY);

      setMarqueeBox({
        left,
        top,
        width: right - left,
        height: bottom - top,
      });

      const rowTop = top - HEADER_HEIGHT;
      const rowBottom = bottom - HEADER_HEIGHT;
      let firstIdx = -1;
      let lastIdx = -2;
      if (rowBottom > rowTop && rowBottom > 0) {
        firstIdx = Math.max(0, Math.floor(rowTop / rowHeight));
        lastIdx = Math.min(
          sortedEntries.length - 1,
          Math.floor((rowBottom - 0.5) / rowHeight)
        );
      }

      const rangeKey = firstIdx <= lastIdx ? `${firstIdx}:${lastIdx}` : "empty";
      if (rangeKey !== lastRangeKey) {
        lastRangeKey = rangeKey;
        const intersected =
          firstIdx <= lastIdx
            ? sortedEntries.slice(firstIdx, lastIdx + 1).map((x) => x.path)
            : [];

        let nextPaths: string[];
        if (isCtrl) {
          const nextSet = new Set(initialSelection);
          for (const p of intersected) {
            if (nextSet.has(p)) {
              nextSet.delete(p);
            } else {
              nextSet.add(p);
            }
          }
          nextPaths = Array.from(nextSet);
        } else if (isShift) {
          const nextSet = new Set(initialSelection);
          for (const p of intersected) {
            nextSet.add(p);
          }
          nextPaths = Array.from(nextSet);
        } else {
          nextPaths = intersected;
        }

        const focusPath =
          intersected.length > 0
            ? currContentY >= startContentY
              ? intersected[intersected.length - 1]
              : intersected[0]
            : null;
        const anchorPath = intersected.length > 0 ? intersected[0] : null;
        setSelection(paneId, nextPaths, focusPath, anchorPath);
      }

      return didAutoScroll;
    };

    const scheduleFrame = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (!dragging) return;
        const keepScrolling = updateMarquee();
        if (keepScrolling) {
          scheduleFrame();
        }
      });
    };

    const onMove = (ev: PointerEvent) => {
      currClientX = ev.clientX;
      currClientY = ev.clientY;
      if (!dragging) {
        if (Math.hypot(ev.clientX - startClientX, ev.clientY - startClientY) < 5) {
          return;
        }
        dragging = true;
        setActivePane(paneId);
        document.body.style.userSelect = "none";
      }
      scheduleFrame();
    };

    const cleanup = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      window.removeEventListener("blur", onEnd);
      if (dragging) {
        document.body.style.userSelect = prevUserSelect;
        suppressNextClickRef.current = true;
        window.setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 0);
      }
      if (marqueeCleanupRef.current === cleanup) {
        marqueeCleanupRef.current = null;
      }
      setMarqueeBox(null);
    };

    const onEnd = () => {
      cleanup();
    };

    marqueeCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    window.addEventListener("blur", onEnd);
  };

  const handleRowClick = (e: React.MouseEvent, entry: FileEntry) => {
    e.stopPropagation();
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    setActivePane(paneId);

    if (e.shiftKey && runtime.anchorPath) {
      const aIdx = sortedEntries.findIndex((x) => x.path === runtime.anchorPath);
      const bIdx = sortedEntries.findIndex((x) => x.path === entry.path);
      if (aIdx >= 0 && bIdx >= 0) {
        const [lo, hi] = aIdx < bIdx ? [aIdx, bIdx] : [bIdx, aIdx];
        const range = sortedEntries.slice(lo, hi + 1).map((x) => x.path);
        setSelection(paneId, range, entry.path, runtime.anchorPath);
        return;
      }
    }

    if (e.ctrlKey || e.metaKey) {
      const next = selectedSet.has(entry.path)
        ? runtime.selectedPaths.filter((p) => p !== entry.path)
        : [...runtime.selectedPaths, entry.path];
      setSelection(paneId, next, entry.path, entry.path);
      return;
    }

    setSelection(paneId, [entry.path], entry.path, entry.path);
  };

  const handleRowDoubleClick = (entry: FileEntry) => {
    if (entry.isDir) {
      void navigatePane(paneId, entry.path, true);
    } else {
      void api.openItem(entry.path).catch((err) => showToast(String(err), "error"));
    }
  };

  const handleRowContextMenu = (e: React.MouseEvent, entry: FileEntry) => {
    e.preventDefault();
    e.stopPropagation();
    setActivePane(paneId);

    const activeSel = selectedSet.has(entry.path)
      ? sortedEntries.filter((it) => selectedSet.has(it.path))
      : [entry];

    if (!selectedSet.has(entry.path)) {
      setSelection(paneId, [entry.path], entry.path, entry.path);
    }

    if (e.shiftKey) {
      const sx = Math.round(e.screenX * window.devicePixelRatio);
      const sy = Math.round(e.screenY * window.devicePixelRatio);
      void api
        .showNativeContextMenu(
          activeSel.map((x) => x.path),
          sx,
          sy
        )
        .then(() => refreshPane(paneId))
        .catch((err) => showToast(String(err), "error"));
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
  };

  const handleBlankContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setActivePane(paneId);
    if (e.shiftKey) {
      const sx = Math.round(e.screenX * window.devicePixelRatio);
      const sy = Math.round(e.screenY * window.devicePixelRatio);
      void api
        .showNativeContextMenu([cwd], sx, sy)
        .then(() => refreshPane(paneId))
        .catch((err) => showToast(String(err), "error"));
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

  const renderSortIcon = (field: SortField) => {
    if (currentTab.sortField !== field) return null;
    return currentTab.sortDirection === "asc" ? (
      <ArrowUp className="w-3 h-3 text-[var(--accent)] shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[var(--accent)] shrink-0" />
    );
  };

  const getCellDisplayText = (entry: FileEntry, col: ColumnKey): string => {
    switch (col) {
      case "name":
        return entry.name;
      case "created":
        return formatDateTime(entry.createdMs, dateFormat);
      case "modified":
        return formatDateTime(entry.modifiedMs, dateFormat);
      case "accessed":
        return formatDateTime(entry.accessedMs ?? 0, dateFormat);
      case "extension":
        return entry.isDir ? "—" : entry.extension ? `.${entry.extension}` : "—";
      case "file_type":
        return entry.fileType;
      case "size":
        return entry.isDir ? "—" : formatBytes(entry.size, sizeFormat);
      case "attributes":
        return formatAttributes(entry.attributes ?? 0).short;
      case "sync_status":
        return entry.syncStatus === "cloud"
          ? t.columns.syncCloud
          : entry.syncStatus === "pinned"
          ? t.columns.syncPinned
          : entry.syncStatus === "available"
          ? t.columns.syncAvailable
          : "—";
    }
  };

  const measureAutoFitWidth = (col: ColumnKey): number => {
    const meta = COLUMN_MAP[col];
    if (!measureCtxRef.current) {
      const canvas = document.createElement("canvas");
      measureCtxRef.current = canvas.getContext("2d");
    }
    const ctx = measureCtxRef.current;
    if (!ctx) return meta.defaultWidth;

    const fontFamily = meta.mono
      ? 'ui-monospace, "Cascadia Mono", Consolas, monospace'
      : '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';

    ctx.font = '500 11.5px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
    let maxW = ctx.measureText(t.columns[col]).width + 36;

    ctx.font = `400 12.5px ${fontFamily}`;
    const sampleLimit = Math.min(sortedEntries.length, 300);
    const extraPad = col === "name" ? 42 : col === "sync_status" ? 38 : 22;
    for (let i = 0; i < sampleLimit; i++) {
      const text = getCellDisplayText(sortedEntries[i], col);
      const w = ctx.measureText(text).width + extraPad;
      if (w > maxW) maxW = w;
    }

    return Math.max(meta.minWidth, Math.min(meta.maxWidth, Math.ceil(maxW)));
  };

  const autoFitColumn = (col: ColumnKey) => {
    setColumnWidth(col, measureAutoFitWidth(col));
  };

  const autoFitAllColumns = () => {
    const next = { ...columnWidths };
    for (const col of visibleColumns) {
      next[col] = measureAutoFitWidth(col);
    }
    setColumnWidths(next);
  };

  const effectiveColWidth = (col: ColumnKey): number => {
    if (activeResize) {
      if (col === activeResize.col) return activeResize.width;
      return col === "name" ? activeResize.lockNameWidth : colWidth(col);
    }
    return col === "name" ? Math.max(160, colWidth("name")) : colWidth(col);
  };

  const gridTemplate = activeResize
    ? visibleColumns.map((col) => `${effectiveColWidth(col)}px`).join(" ")
    : visibleColumns
        .map((col, idx) =>
          idx === 0
            ? `minmax(${Math.max(160, colWidth("name"))}px, 1fr)`
            : `${colWidth(col)}px`
        )
        .join(" ");

  const baseMinWidth =
    visibleColumns.reduce((sum, col) => sum + effectiveColWidth(col), 0) + 20;

  const containerMinWidth = activeResize
    ? Math.max(baseMinWidth, activeResize.lockScrollWidth)
    : baseMinWidth;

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
          style={{ minWidth: `${containerMinWidth}px`, width: "100%" }}
          className={sortedEntries.length > 0 ? "relative min-h-full" : "relative"}
        >
        {/* Sticky Column Header */}
        <div
          ref={headerRowRef}
          style={{ gridTemplateColumns: gridTemplate }}
          onDoubleClick={(e) => e.stopPropagation()}
          className="sticky top-0 z-20 w-full grid items-center h-[30px] px-2.5 bg-[var(--bg-surface-subtle)] border-b border-[var(--border-subtle)] text-[11.5px] font-medium text-[var(--text-secondary)] select-none"
        >
          {visibleColumns.map((col, colIdx) => {
            const meta = COLUMN_MAP[col];
            const isRight = meta.align === "right";
            const isBeingDragged = dragCol?.col === col;
            const showLeftDrop =
              dragCol !== null &&
              dragCol.targetIdx === colIdx &&
              colIdx < dragCol.fromIdx;
            const showRightDrop =
              dragCol !== null &&
              dragCol.targetIdx === colIdx &&
              colIdx > dragCol.fromIdx;

            return (
              <div
                key={col}
                data-col={col}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setColMenu({ x: e.clientX, y: e.clientY, targetCol: col });
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0 || meta.locked) return;
                  startColumnReorder(col, colIdx, e.clientX);
                }}
                className={`relative flex items-center h-full pr-2 min-w-0 group ${
                  isBeingDragged ? "opacity-55" : ""
                }`}
              >
                {showLeftDrop && (
                  <span className="absolute left-0 top-1 bottom-1 w-[2px] rounded-full bg-[var(--accent)] pointer-events-none z-20" />
                )}
                {showRightDrop && (
                  <span className="absolute right-0.5 top-1 bottom-1 w-[2px] rounded-full bg-[var(--accent)] pointer-events-none z-20" />
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (suppressNextSortClickRef.current) {
                      suppressNextSortClickRef.current = false;
                      return;
                    }
                    setTabSort(paneId, col);
                  }}
                  className={`flex items-center gap-1.5 w-full h-full hover:text-[var(--text-primary)] truncate ${
                    isRight ? "justify-end pr-1" : "justify-start"
                  }`}
                >
                  <span className="truncate">{t.columns[col]}</span>
                  {renderSortIcon(col)}
                </button>
                <div
                  onClick={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    autoFitColumn(col);
                  }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.detail >= 2) return;
                    startResize(col, e.clientX, e.currentTarget.parentElement);
                  }}
                  className="group/resizer absolute right-0 top-0 bottom-0 w-2.5 cursor-col-resize flex items-center justify-end pr-[1px] z-10"
                >
                  <span
                    className={`w-[3px] h-4 rounded-full transition-colors ${
                      activeResize?.col === col
                        ? "bg-[var(--accent)]"
                        : "bg-transparent group-hover/resizer:bg-[var(--accent)]/65"
                    }`}
                  />
                </div>
              </div>
            );
          })}
        </div>

        {sortedEntries.length > 0 && (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: "100%",
              position: "relative",
            }}
          >
            {virtualizer.getVirtualItems().map((vRow) => {
              const entry = sortedEntries[vRow.index];
              const isSelected = selectedSet.has(entry.path);
              const isFocused =
                activePane === paneId && runtime.focusedPath === entry.path;
              const isDropTarget =
                dragState?.active &&
                entry.isDir &&
                dragState.hoverTargetPath?.toLowerCase() === entry.path.toLowerCase();
              const isRenaming =
                isRenamingThisPane && renamingPath?.path === entry.path;

              return (
                <div
                  key={entry.path}
                  data-drop-folder={entry.isDir ? entry.path : undefined}
                  onClick={(e) => handleRowClick(e, entry)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    handleRowDoubleClick(entry);
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1 && entry.isDir) {
                      e.preventDefault();
                      e.stopPropagation();
                      void openNewTab(paneId, entry.path, true);
                    }
                  }}
                  onPointerDown={(e) => {
                    if (e.button !== 0 || isRenaming) return;
                    const hitFileLabel = Boolean(
                      (e.target as HTMLElement | null)?.closest('[data-file-hit="true"]')
                    );
                    if (isSelected || hitFileLabel) {
                      e.stopPropagation();
                      setActivePane(paneId);
                      const dragTargets = isSelected
                        ? runtime.selectedPaths
                        : [entry.path];
                      onStartPointerDrag(e, entry, dragTargets);
                    }
                  }}
                  onContextMenu={(e) => handleRowContextMenu(e, entry)}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: `${rowHeight}px`,
                    transform: `translateY(${vRow.start}px)`,
                    gridTemplateColumns: gridTemplate,
                  }}
                  className={`grid items-center px-2.5 text-[12.5px] cursor-default transition-colors ${
                    isDropTarget
                      ? "bg-[var(--accent-soft)] ring-1 ring-inset ring-[var(--accent)]"
                      : isSelected
                      ? "bg-[var(--bg-selected)] hover:bg-[var(--bg-selected-hover)]"
                      : "hover:bg-[var(--bg-hover)]"
                  } ${isFocused ? "ring-1 ring-inset ring-[var(--accent)]/40" : ""} ${
                    entry.isHidden ? "opacity-65" : ""
                  }`}
                >
                  {visibleColumns.map((col) => {
                    switch (col) {
                      case "name": {
                        const knownId = entry.isDir
                          ? knownFolderMap.get(normalizeFolderKey(entry.path))
                          : undefined;
                        const entryIcon = knownId ? (
                          <KnownFolderFluentIcon
                            id={knownId}
                            className="w-4 h-4 shrink-0 pointer-events-none"
                          />
                        ) : (
                          <img
                            src={iconUrl(entry.path, 20, entry.isDir)}
                            alt=""
                            loading="lazy"
                            draggable={false}
                            style={{ filter: "var(--file-icon-filter)" }}
                            className="w-4 h-4 shrink-0 pointer-events-none"
                          />
                        );
                        return (
                          <div key={col} className="flex items-center gap-2 min-w-0 pr-2">
                            {isRenaming ? (
                              <>
                                {entryIcon}
                                <input
                                  ref={renameInputRef}
                                  type="text"
                                  value={renameDraft}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) => setRenameDraft(e.target.value)}
                                  onBlur={() => void commitRename(entry)}
                                  onKeyDown={(e) => {
                                    e.stopPropagation();
                                    if (e.key === "Enter") {
                                      void commitRename(entry);
                                    } else if (e.key === "Escape") {
                                      setRenamingPath(null);
                                    }
                                  }}
                                  className="flex-1 min-w-0 h-6 px-1.5 rounded bg-[var(--bg-surface)] border border-[var(--accent)] outline-none text-[12.5px]"
                                />
                              </>
                            ) : (
                              <div
                                data-file-hit="true"
                                className="inline-flex items-center gap-2 min-w-0 max-w-full"
                              >
                                {entryIcon}
                                <span className="truncate text-[var(--text-primary)]">
                                  {entry.name}
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      }
                      case "created":
                        return (
                          <div
                            key={col}
                            title={formatDateTime(entry.createdMs, "seconds")}
                            className="truncate text-[var(--text-secondary)] tabular-nums pr-2"
                          >
                            {formatDateTime(entry.createdMs, dateFormat)}
                          </div>
                        );
                      case "modified":
                        return (
                          <div
                            key={col}
                            title={formatDateTime(entry.modifiedMs, "seconds")}
                            className="truncate text-[var(--text-secondary)] tabular-nums pr-2"
                          >
                            {formatDateTime(entry.modifiedMs, dateFormat)}
                          </div>
                        );
                      case "accessed":
                        return (
                          <div
                            key={col}
                            title={formatDateTime(entry.accessedMs ?? 0, "seconds")}
                            className="truncate text-[var(--text-secondary)] tabular-nums pr-2"
                          >
                            {formatDateTime(entry.accessedMs ?? 0, dateFormat)}
                          </div>
                        );
                      case "extension":
                        return (
                          <div
                            key={col}
                            className="truncate text-[var(--text-secondary)] mono-font text-[11.5px] pr-2"
                          >
                            {entry.isDir
                              ? "—"
                              : entry.extension
                              ? `.${entry.extension}`
                              : "—"}
                          </div>
                        );
                      case "file_type":
                        return (
                          <div
                            key={col}
                            className="truncate text-[var(--text-secondary)] pr-2"
                          >
                            {entry.fileType}
                          </div>
                        );
                      case "size":
                        return (
                          <div
                            key={col}
                            title={entry.isDir ? undefined : formatBytes(entry.size, "bytes")}
                            className="truncate text-right text-[var(--text-secondary)] tabular-nums pr-2"
                          >
                            {entry.isDir ? "—" : formatBytes(entry.size, sizeFormat)}
                          </div>
                        );
                      case "attributes": {
                        const attr = formatAttributes(entry.attributes ?? 0);
                        return (
                          <div
                            key={col}
                            title={attr.detail}
                            className="truncate text-[var(--text-secondary)] mono-font text-[11.5px] pr-2"
                          >
                            {attr.short}
                          </div>
                        );
                      }
                      case "sync_status": {
                        const sync = entry.syncStatus;
                        if (sync === "cloud") {
                          return (
                            <div
                              key={col}
                              className="flex items-center gap-1.5 truncate text-sky-500 text-[12px] pr-2"
                            >
                              <Cloud className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{t.columns.syncCloud}</span>
                            </div>
                          );
                        }
                        if (sync === "pinned") {
                          return (
                            <div
                              key={col}
                              className="flex items-center gap-1.5 truncate text-emerald-500 text-[12px] pr-2"
                            >
                              <HardDrive className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{t.columns.syncPinned}</span>
                            </div>
                          );
                        }
                        if (sync === "available") {
                          return (
                            <div
                              key={col}
                              className="flex items-center gap-1.5 truncate text-emerald-500 text-[12px] pr-2"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{t.columns.syncAvailable}</span>
                            </div>
                          );
                        }
                        return (
                          <div key={col} className="truncate text-[var(--text-muted)] pr-2">
                            —
                          </div>
                        );
                      }
                    }
                  })}
                </div>
              );
            })}
          </div>
        )}

        {marqueeBox && (
          <div
            style={{
              position: "absolute",
              left: marqueeBox.left,
              top: marqueeBox.top,
              width: marqueeBox.width,
              height: marqueeBox.height,
            }}
            className="pointer-events-none z-[15] border border-[var(--accent)] bg-[var(--accent)]/15 rounded-[2px]"
          />
        )}
      </div>

      {/* Empty / Loading States */}
      {sortedEntries.length === 0 && (
        <div className="sticky left-0 min-h-[calc(100%-30px)] flex flex-col items-center justify-center py-8 text-[var(--text-muted)] gap-2.5">
          {loading ? (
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
        <div className="absolute inset-x-0 top-[30px] bottom-0 z-30 flex flex-col items-center justify-center gap-2.5 bg-[var(--bg-surface)]/80 backdrop-blur-[1.5px]">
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
        </div>
      )}

      {/* Column Visibility Popup */}
      {colMenu && (() => {
        const isCustomSort =
          rememberFolderSort && hasCustomFolderSort(cwd, folderPrefs);
        return (
          <div
            style={{
              left: Math.min(colMenu.x, window.innerWidth - 220),
              top: Math.min(colMenu.y, window.innerHeight - 420),
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="fixed z-50 w-52 p-1 rounded-lg bg-[var(--bg-menu)] backdrop-blur-md border border-[var(--border-strong)] shadow-[var(--shadow-menu)] text-[12.5px] select-none"
          >
            {ALL_COLUMNS.filter((c) => !c.locked).map((c) => {
              const checked = visibleColumns.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => toggleColumn(c.id)}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-left"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    readOnly
                    className="accent-[var(--accent)] pointer-events-none"
                  />
                  <span>{t.columns[c.id]}</span>
                </button>
              );
            })}
            <div className="my-1 border-t border-[var(--border-subtle)]" />
            <button
              type="button"
              onClick={() => {
                autoFitColumn(colMenu.targetCol);
                setColMenu(null);
              }}
              className="w-full px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-left"
            >
              {t.columns.autoFitColumn}
            </button>
            <button
              type="button"
              onClick={() => {
                autoFitAllColumns();
                setColMenu(null);
              }}
              className="w-full px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-left"
            >
              {t.columns.autoFitAll}
            </button>
            <button
              type="button"
              onClick={() => {
                resetColumnWidths();
                setColMenu(null);
              }}
              className="w-full px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-left"
            >
              {t.columns.resetWidths}
            </button>
            <div className="my-1 border-t border-[var(--border-subtle)]" />
            <button
              type="button"
              disabled={!isCustomSort}
              onClick={() => {
                resetFolderSort(cwd);
                showToast(t.columns.sortResetToast);
                setColMenu(null);
              }}
              className="w-full px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-left disabled:opacity-40 disabled:pointer-events-none"
            >
              {t.columns.resetSort}
            </button>
            <button
              type="button"
              onClick={() => {
                setDefaultSort(currentTab.sortField, currentTab.sortDirection);
                showToast(t.columns.defaultSortUpdatedToast);
                setColMenu(null);
              }}
              className="w-full px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-left"
            >
              {t.columns.setDefaultSort}
            </button>
            <div className="my-1 border-t border-[var(--border-subtle)]" />
            <button
              type="button"
              onClick={() => {
                setColMenu(null);
                onCustomizeColumns();
              }}
              className="w-full px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-left text-[var(--accent)] font-medium"
            >
              {t.columns.moreColumns}
            </button>
          </div>
        );
      })()}
    </div>
  );
};
