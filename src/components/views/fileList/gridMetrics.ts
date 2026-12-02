import { VIEW_MODES } from "../../../lib/folderPrefs";
import type { PaneId, ViewMode } from "../../../types";

export interface GridLayoutMetrics {
  columns: number;
  tileWidth: number;
  tileHeight: number;
  thumbBoxSize: number;
  thumbRequestSize: number;
  paddingX: number;
  paddingY: number;
  gapX: number;
  gapY: number;
  rowStride: number;
}

const GRID_MODE_PRESETS: Record<
  Exclude<ViewMode, "details">,
  {
    paddingX: number;
    paddingY: number;
    gapX: number;
    gapY: number;
    minTileWidth: number;
    tileHeight: number;
    thumbBoxSize: number;
    thumbRequestSize: number;
  }
> = {
  "grid-medium": {
    paddingX: 12,
    paddingY: 10,
    gapX: 8,
    gapY: 8,
    minTileWidth: 112,
    tileHeight: 132,
    thumbBoxSize: 76,
    thumbRequestSize: 128,
  },
  "grid-large": {
    paddingX: 12,
    paddingY: 10,
    gapX: 10,
    gapY: 10,
    minTileWidth: 168,
    tileHeight: 188,
    thumbBoxSize: 132,
    thumbRequestSize: 256,
  },
};

export function computeGridLayout(
  containerWidth: number,
  viewMode: Exclude<ViewMode, "details">
): GridLayoutMetrics {
  const preset = GRID_MODE_PRESETS[viewMode];
  const usableWidth = Math.max(
    preset.minTileWidth,
    containerWidth - preset.paddingX * 2
  );
  const columns = Math.max(
    1,
    Math.floor((usableWidth + preset.gapX) / (preset.minTileWidth + preset.gapX))
  );
  const tileWidth = Math.max(
    preset.minTileWidth,
    (usableWidth - preset.gapX * (columns - 1)) / columns
  );

  return {
    columns,
    tileWidth,
    tileHeight: preset.tileHeight,
    thumbBoxSize: preset.thumbBoxSize,
    thumbRequestSize: preset.thumbRequestSize,
    paddingX: preset.paddingX,
    paddingY: preset.paddingY,
    gapX: preset.gapX,
    gapY: preset.gapY,
    rowStride: preset.tileHeight + preset.gapY,
  };
}

export function getMarqueeGridIndices(
  rect: { left: number; top: number; right: number; bottom: number },
  itemCount: number,
  layout: GridLayoutMetrics
): number[] {
  if (
    itemCount <= 0 ||
    rect.right <= rect.left ||
    rect.bottom <= rect.top
  ) {
    return [];
  }

  const maxRow = Math.ceil(itemCount / layout.columns) - 1;
  const colStride = layout.tileWidth + layout.gapX;

  const firstRow = Math.max(
    0,
    Math.floor((rect.top - layout.paddingY) / layout.rowStride)
  );
  const lastRow = Math.min(
    maxRow,
    Math.floor((rect.bottom - layout.paddingY) / layout.rowStride)
  );
  if (firstRow > lastRow) return [];

  const firstCol = Math.max(
    0,
    Math.floor((rect.left - layout.paddingX) / colStride)
  );
  const lastCol = Math.min(
    layout.columns - 1,
    Math.floor((rect.right - layout.paddingX) / colStride)
  );
  if (firstCol > lastCol) return [];

  const hit: number[] = [];
  for (let r = firstRow; r <= lastRow; r++) {
    const tileTop = layout.paddingY + r * layout.rowStride;
    const tileBottom = tileTop + layout.tileHeight;
    if (rect.bottom <= tileTop || rect.top >= tileBottom) {
      continue;
    }
    for (let c = firstCol; c <= lastCol; c++) {
      const idx = r * layout.columns + c;
      if (idx >= itemCount) break;
      const tileLeft = layout.paddingX + c * colStride;
      const tileRight = tileLeft + layout.tileWidth;
      if (rect.right > tileLeft && rect.left < tileRight) {
        hit.push(idx);
      }
    }
  }
  return hit;
}

export type GridNavKey =
  | "ArrowUp"
  | "ArrowDown"
  | "ArrowLeft"
  | "ArrowRight"
  | "Home"
  | "End";

export function stepGridIndex(
  curIdx: number,
  key: GridNavKey,
  itemCount: number,
  columns: number
): number {
  if (itemCount <= 0) return -1;
  const cols = Math.max(1, columns);
  if (curIdx < 0 || curIdx >= itemCount) {
    return key === "End" ? itemCount - 1 : 0;
  }

  switch (key) {
    case "Home":
      return 0;
    case "End":
      return itemCount - 1;
    case "ArrowLeft":
      return Math.max(0, curIdx - 1);
    case "ArrowRight":
      return Math.min(itemCount - 1, curIdx + 1);
    case "ArrowUp":
      return curIdx - cols >= 0 ? curIdx - cols : curIdx;
    case "ArrowDown": {
      const curRow = Math.floor(curIdx / cols);
      const lastRow = Math.floor((itemCount - 1) / cols);
      if (curRow >= lastRow) return curIdx;
      return Math.min(itemCount - 1, curIdx + cols);
    }
  }
}

export function stepViewMode(current: ViewMode, delta: -1 | 1): ViewMode {
  const idx = VIEW_MODES.indexOf(current);
  const safeIdx = idx >= 0 ? idx : 0;
  const nextIdx = Math.max(0, Math.min(VIEW_MODES.length - 1, safeIdx + delta));
  return VIEW_MODES[nextIdx];
}

const paneGridColumns: Record<PaneId, number> = {
  left: 1,
  right: 1,
  bottomLeft: 1,
  bottomRight: 1,
};

export function setPaneGridColumns(paneId: PaneId, columns: number): void {
  paneGridColumns[paneId] = Math.max(1, columns);
}

export function getPaneGridColumns(paneId: PaneId): number {
  return paneGridColumns[paneId];
}
