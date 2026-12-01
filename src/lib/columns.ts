import type { ColumnKey } from "../types";

export interface ColumnMeta {
  id: ColumnKey;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  align: "left" | "right";
  locked?: boolean;
  defaultVisible?: boolean;
  tabularNums?: boolean;
  mono?: boolean;
}

export const ALL_COLUMNS: ColumnMeta[] = [
  {
    id: "name",
    defaultWidth: 260,
    minWidth: 160,
    maxWidth: 4000,
    align: "left",
    locked: true,
    defaultVisible: true,
  },
  {
    id: "created",
    defaultWidth: 148,
    minWidth: 100,
    maxWidth: 1600,
    align: "left",
    defaultVisible: true,
    tabularNums: true,
  },
  {
    id: "modified",
    defaultWidth: 148,
    minWidth: 100,
    maxWidth: 1600,
    align: "left",
    defaultVisible: true,
    tabularNums: true,
  },
  {
    id: "accessed",
    defaultWidth: 148,
    minWidth: 100,
    maxWidth: 1600,
    align: "left",
    tabularNums: true,
  },
  {
    id: "extension",
    defaultWidth: 88,
    minWidth: 68,
    maxWidth: 1600,
    align: "left",
    mono: true,
  },
  {
    id: "file_type",
    defaultWidth: 118,
    minWidth: 72,
    maxWidth: 1600,
    align: "left",
    defaultVisible: true,
  },
  {
    id: "size",
    defaultWidth: 96,
    minWidth: 72,
    maxWidth: 1600,
    align: "right",
    defaultVisible: true,
    tabularNums: true,
  },
  {
    id: "attributes",
    defaultWidth: 88,
    minWidth: 68,
    maxWidth: 1600,
    align: "left",
    mono: true,
  },
  {
    id: "sync_status",
    defaultWidth: 108,
    minWidth: 84,
    maxWidth: 1600,
    align: "left",
  },
];

export const COLUMN_MAP: Record<ColumnKey, ColumnMeta> = Object.fromEntries(
  ALL_COLUMNS.map((col) => [col.id, col])
) as Record<ColumnKey, ColumnMeta>;

export const DEFAULT_VISIBLE_COLUMNS: ColumnKey[] = ALL_COLUMNS.filter(
  (col) => col.defaultVisible
).map((col) => col.id);

export const DEFAULT_COLUMN_WIDTHS: Record<ColumnKey, number> = Object.fromEntries(
  ALL_COLUMNS.map((col) => [col.id, col.defaultWidth])
) as Record<ColumnKey, number>;

export function sanitizeVisibleColumns(raw: unknown): ColumnKey[] {
  if (!Array.isArray(raw)) {
    return [...DEFAULT_VISIBLE_COLUMNS];
  }
  const seen = new Set<ColumnKey>(["name"]);
  const result: ColumnKey[] = ["name"];
  for (const item of raw) {
    if (typeof item === "string" && item in COLUMN_MAP && item !== "name") {
      const key = item as ColumnKey;
      if (!seen.has(key)) {
        seen.add(key);
        result.push(key);
      }
    }
  }
  return result;
}

export function mergeColumnWidths(raw: unknown): Record<ColumnKey, number> {
  const merged: Record<ColumnKey, number> = { ...DEFAULT_COLUMN_WIDTHS };
  if (!raw || typeof raw !== "object") {
    return merged;
  }
  const record = raw as Record<string, unknown>;
  for (const col of ALL_COLUMNS) {
    const val = record[col.id];
    if (typeof val === "number" && Number.isFinite(val)) {
      merged[col.id] = Math.max(col.minWidth, Math.min(col.maxWidth, Math.round(val)));
    }
  }
  return merged;
}
