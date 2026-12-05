import { useCallback, useEffect, useRef, useState } from "react";
import type { Translations } from "../../../i18n/en";
import { COLUMN_MAP } from "../../../lib/columns";
import type { ResolvedPluginColumn } from "../../../plugins/types";
import type {
  ColumnKey,
  DateFormatMode,
  FileEntry,
  LocaleCode,
  SizeFormatMode,
} from "../../../types";
import { getCellDisplayText } from "./cellText";

export interface ActiveResizeState {
  col: ColumnKey;
  width: number;
  lockNameWidth: number;
}

export interface ActivePluginResizeState {
  fullKey: string;
  width: number;
  lockNameWidth: number;
}

export interface FileListColumnLayout {
  gridTemplate: string;
  containerMinWidth: number;
}

/**
 * Computes the header/row CSS grid template and minimum scroll container width.
 * Locks all tracks to fixed pixel widths while actively dragging (preserving
 * right-aligned columns at their current positions and shrinking/growing the
 * horizontal scrollbar live), and returns Name to `minmax(<width>px, 1fr)` on
 * release so remaining pane width is filled seamlessly.
 */
export function computeFileListColumnLayout(
  visibleColumns: ColumnKey[],
  columnWidths: Record<ColumnKey, number>,
  activeResize: ActiveResizeState | null,
  pluginColumns: readonly ResolvedPluginColumn[] = [],
  pluginColumnWidths: Record<string, number> = {},
  activePluginResize: ActivePluginResizeState | null = null
): FileListColumnLayout {
  const widthFor = (col: ColumnKey): number =>
    columnWidths[col] ?? COLUMN_MAP[col].defaultWidth;

  const isAnyResizing = activeResize !== null || activePluginResize !== null;

  const effectiveColWidth = (col: ColumnKey): number => {
    if (activeResize) {
      if (col === activeResize.col) return activeResize.width;
      if (col === "name") return activeResize.lockNameWidth;
    } else if (activePluginResize && col === "name") {
      return activePluginResize.lockNameWidth;
    }
    return col === "name" ? Math.max(160, widthFor("name")) : widthFor(col);
  };

  const builtinTracks = isAnyResizing
    ? visibleColumns.map((col) => `${effectiveColWidth(col)}px`)
    : visibleColumns.map((col) => {
        const colW = effectiveColWidth(col);
        return col === "name" ? `minmax(${colW}px, 1fr)` : `${colW}px`;
      });

  const effectivePluginWidth = (pCol: ResolvedPluginColumn): number => {
    if (activePluginResize && activePluginResize.fullKey === pCol.fullKey) {
      return activePluginResize.width;
    }
    return pluginColumnWidths[pCol.fullKey] ?? pCol.column.defaultWidth;
  };

  const pluginTracks = pluginColumns.map(
    (pCol) => `${effectivePluginWidth(pCol)}px`
  );
  const gridTemplate = [...builtinTracks, ...pluginTracks].join(" ");

  const containerMinWidth =
    visibleColumns.reduce((sum, col) => sum + effectiveColWidth(col), 0) +
    pluginColumns.reduce((sum, pCol) => sum + effectivePluginWidth(pCol), 0) +
    20;

  return { gridTemplate, containerMinWidth };
}

/**
 * Resolves the persisted column widths after a column drag finishes.
 * When dragging a non-Name column past the pane width, also persists Name's
 * locked width so columns never snap back on release; when total live width
 * fits within the pane, leaves stored Name untouched so `1fr` expands Name to
 * fill the pane cleanly.
 */
export function resolveResizeCommit(
  visibleColumns: ColumnKey[],
  columnWidths: Record<ColumnKey, number>,
  col: ColumnKey,
  finalWidth: number,
  lockNameWidth: number,
  paneWidth: number
): Record<ColumnKey, number> {
  const widthFor = (c: ColumnKey): number =>
    columnWidths[c] ?? COLUMN_MAP[c].defaultWidth;

  const totalLiveWidth =
    visibleColumns.reduce(
      (sum, c) =>
        sum +
        (c === col ? finalWidth : c === "name" ? lockNameWidth : widthFor(c)),
      0
    ) + 20;

  const next: Record<ColumnKey, number> = {
    ...columnWidths,
    [col]: finalWidth,
  };

  if (col !== "name" && paneWidth > 0 && totalLiveWidth > paneWidth) {
    next.name = lockNameWidth;
  }

  return next;
}

export interface DragColumnState {
  col: ColumnKey;
  fromIdx: number;
  targetIdx: number | null;
}

interface UseFileListColumnsOptions {
  visibleColumns: ColumnKey[];
  pluginColumns?: readonly ResolvedPluginColumn[];
  columnWidths: Record<ColumnKey, number>;
  pluginColumnWidths?: Record<string, number>;
  dateFormat: DateFormatMode;
  sizeFormat: SizeFormatMode;
  locale?: LocaleCode;
  sortedEntries: FileEntry[];
  t: Translations;
  headerRowRef: React.RefObject<HTMLDivElement | null>;
  scrollParentRef: React.RefObject<HTMLDivElement | null>;
  setColumnWidth: (col: ColumnKey, width: number) => void;
  setColumnWidths: (widths: Record<ColumnKey, number>) => void;
  setPluginColumnWidth?: (fullKey: string, width: number) => void;
  reorderColumn: (fromIdx: number, toIdx: number) => void;
}

export function useFileListColumns({
  visibleColumns,
  pluginColumns = [],
  columnWidths,
  pluginColumnWidths = {},
  dateFormat,
  sizeFormat,
  locale = "en",
  sortedEntries,
  t,
  headerRowRef,
  scrollParentRef,
  setColumnWidth,
  setColumnWidths,
  setPluginColumnWidth,
  reorderColumn,
}: UseFileListColumnsOptions) {
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const colDragCleanupRef = useRef<(() => void) | null>(null);
  const suppressNextSortClickRef = useRef(false);
  const measureCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const latestRef = useRef({
    visibleColumns,
    columnWidths,
    dateFormat,
    sizeFormat,
    locale,
    sortedEntries,
    t,
  });
  latestRef.current = {
    visibleColumns,
    columnWidths,
    dateFormat,
    sizeFormat,
    locale,
    sortedEntries,
    t,
  };

  const [activeResize, setActiveResize] = useState<ActiveResizeState | null>(null);
  const [activePluginResize, setActivePluginResize] =
    useState<ActivePluginResizeState | null>(null);
  const [dragCol, setDragCol] = useState<DragColumnState | null>(null);

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
      colDragCleanupRef.current?.();
    };
  }, []);

  const startResize = useCallback((
    col: ColumnKey,
    startX: number,
    cellEl: HTMLElement | null
  ) => {
    resizeCleanupRef.current?.();
    const { columnWidths: widths } = latestRef.current;
    const widthFor = (c: ColumnKey) => widths[c] ?? COLUMN_MAP[c].defaultWidth;

    const meta = COLUMN_MAP[col];
    const initW = cellEl
      ? Math.floor(cellEl.getBoundingClientRect().width)
      : widthFor(col);
    const nameCellEl =
      headerRowRef.current?.querySelector<HTMLElement>('[data-col="name"]') ?? null;
    const lockNameWidth = nameCellEl
      ? Math.floor(nameCellEl.getBoundingClientRect().width)
      : Math.max(160, widthFor("name"));

    const minW = meta.minWidth;
    const maxW = Math.max(meta.maxWidth, initW + 1000);
    let latestWidth = Math.max(minW, Math.min(maxW, initW));
    let didMove = false;
    let rafId: number | null = null;

    setActiveResize({
      col,
      width: latestWidth,
      lockNameWidth,
    });

    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMove = (ev: MouseEvent) => {
      didMove = true;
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
      if (!didMove) return;
      const paneWidth = scrollParentRef.current?.clientWidth ?? 0;
      const { visibleColumns: cols, columnWidths: latestWidths } =
        latestRef.current;
      setColumnWidths(
        resolveResizeCommit(
          cols,
          latestWidths,
          col,
          latestWidth,
          lockNameWidth,
          paneWidth
        )
      );
    };

    resizeCleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onFinish);
    window.addEventListener("blur", onFinish);
  }, [headerRowRef, scrollParentRef, setColumnWidths]);

  const startPluginResize = useCallback(
    (
      fullKey: string,
      defaultWidth: number,
      startX: number,
      cellEl: HTMLElement | null
    ) => {
      resizeCleanupRef.current?.();
      const { columnWidths: widths } = latestRef.current;
      const initW = cellEl
        ? Math.floor(cellEl.getBoundingClientRect().width)
        : pluginColumnWidths[fullKey] ?? defaultWidth;
      const nameCellEl =
        headerRowRef.current?.querySelector<HTMLElement>('[data-col="name"]') ??
        null;
      const lockNameWidth = nameCellEl
        ? Math.floor(nameCellEl.getBoundingClientRect().width)
        : Math.max(160, widths.name ?? COLUMN_MAP.name.defaultWidth);

      const minW = 60;
      const maxW = 600;
      let latestWidth = Math.max(minW, Math.min(maxW, initW));
      let didMove = false;
      let rafId: number | null = null;

      setActivePluginResize({ fullKey, width: latestWidth, lockNameWidth });
      const prevCursor = document.body.style.cursor;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      const onMove = (ev: MouseEvent) => {
        didMove = true;
        latestWidth = Math.max(
          minW,
          Math.min(maxW, Math.round(initW + (ev.clientX - startX)))
        );
        if (rafId === null) {
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            setActivePluginResize((prev) =>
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
        setActivePluginResize(null);
      };

      const onFinish = () => {
        cleanup();
        if (!didMove) return;
        setPluginColumnWidth?.(fullKey, latestWidth);
      };

      resizeCleanupRef.current = cleanup;
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onFinish);
      window.addEventListener("blur", onFinish);
    },
    [headerRowRef, pluginColumnWidths, setPluginColumnWidth]
  );

  const startColumnReorder = useCallback((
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
      if (!header || latestRef.current.visibleColumns.length <= 2) return null;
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
      window.removeEventListener("pointercancel", onEnd);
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
    window.addEventListener("pointercancel", onEnd);
    window.addEventListener("blur", onEnd);
  }, [headerRowRef, reorderColumn]);

  const measureAutoFitWidth = useCallback((col: ColumnKey): number => {
    const {
      dateFormat: df,
      sizeFormat: sf,
      locale: loc,
      sortedEntries: entries,
      t: dict,
    } = latestRef.current;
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
    let maxW = ctx.measureText(dict.columns[col]).width + 36;

    ctx.font = `400 12.5px ${fontFamily}`;
    const sampleLimit = Math.min(entries.length, 300);
    const extraPad = col === "name" ? 42 : col === "sync_status" ? 38 : 22;
    for (let i = 0; i < sampleLimit; i++) {
      const text = getCellDisplayText(entries[i], col, df, sf, dict, loc);
      const w = ctx.measureText(text).width + extraPad;
      if (w > maxW) maxW = w;
    }

    return Math.max(meta.minWidth, Math.min(meta.maxWidth, Math.ceil(maxW)));
  }, []);

  const autoFitColumn = useCallback((col: ColumnKey) => {
    setColumnWidth(col, measureAutoFitWidth(col));
  }, [measureAutoFitWidth, setColumnWidth]);

  const autoFitAllColumns = useCallback(() => {
    const { visibleColumns: cols, columnWidths: widths } = latestRef.current;
    const next = { ...widths };
    for (const col of cols) {
      next[col] = measureAutoFitWidth(col);
    }
    setColumnWidths(next);
  }, [measureAutoFitWidth, setColumnWidths]);

  const { gridTemplate, containerMinWidth } = computeFileListColumnLayout(
    visibleColumns,
    columnWidths,
    activeResize,
    pluginColumns,
    pluginColumnWidths,
    activePluginResize
  );

  return {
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
  };
}
