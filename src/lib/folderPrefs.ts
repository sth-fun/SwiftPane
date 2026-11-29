import { COLUMN_MAP } from "./columns";
import {
  VIRTUAL_HOME,
  VIRTUAL_RECYCLE_BIN,
  type FolderViewPrefs,
  type KnownFolderInfo,
  type PinnedCustomItem,
  type SortDirection,
  type SortField,
} from "../types";

export const MAX_FOLDER_PREFS = 300;

export function isVirtualPath(path: string): boolean {
  const trimmed = path.trim();
  return (
    !trimmed ||
    trimmed === VIRTUAL_HOME ||
    trimmed === VIRTUAL_RECYCLE_BIN ||
    trimmed.startsWith("swiftpane://")
  );
}

export function normalizeFolderKey(rawPath: string): string {
  if (isVirtualPath(rawPath)) return "";
  let s = rawPath.trim().replace(/\//g, "\\");
  if (s.startsWith("\\\\")) {
    s = `\\\\${s.slice(2).replace(/\\+/g, "\\")}`;
    while (s.endsWith("\\") && s.length > 2) {
      s = s.slice(0, -1);
    }
  } else {
    s = s.replace(/\\+/g, "\\");
    if (/^[A-Za-z]:$/.test(s)) {
      s = `${s}\\`;
    }
    while (s.endsWith("\\") && s.length > 3) {
      s = s.slice(0, -1);
    }
  }
  return s.toLowerCase();
}

function hasAnyOverride(pref: FolderViewPrefs): boolean {
  return pref.sortField !== undefined || pref.sortDirection !== undefined;
}

export function resolveFolderSort(
  path: string,
  folderPrefs: Record<string, FolderViewPrefs>,
  defaultField: SortField,
  defaultDirection: SortDirection
): { sortField: SortField; sortDirection: SortDirection; isCustom: boolean } {
  const key = normalizeFolderKey(path);
  if (!key) {
    return { sortField: defaultField, sortDirection: defaultDirection, isCustom: false };
  }
  const pref = folderPrefs[key];
  if (pref?.sortField && pref?.sortDirection) {
    return {
      sortField: pref.sortField,
      sortDirection: pref.sortDirection,
      isCustom:
        pref.sortField !== defaultField || pref.sortDirection !== defaultDirection,
    };
  }
  return { sortField: defaultField, sortDirection: defaultDirection, isCustom: false };
}

export function hasCustomFolderSort(
  path: string,
  folderPrefs: Record<string, FolderViewPrefs>
): boolean {
  const key = normalizeFolderKey(path);
  if (!key) return false;
  const pref = folderPrefs[key];
  return Boolean(pref?.sortField && pref?.sortDirection);
}

export function pruneFolderPrefs(
  map: Record<string, FolderViewPrefs>,
  limit = MAX_FOLDER_PREFS
): Record<string, FolderViewPrefs> {
  const entries = Object.entries(map).filter(([, pref]) => pref && hasAnyOverride(pref));
  if (entries.length <= limit) {
    return Object.fromEntries(entries);
  }
  entries.sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0));
  return Object.fromEntries(entries.slice(0, limit));
}

export function upsertFolderSort(
  map: Record<string, FolderViewPrefs>,
  path: string,
  field: SortField,
  direction: SortDirection,
  defaultField: SortField,
  defaultDirection: SortDirection
): Record<string, FolderViewPrefs> {
  const key = normalizeFolderKey(path);
  if (!key) return map;

  if (field === defaultField && direction === defaultDirection) {
    return clearFolderSortEntry(map, path);
  }

  const prev = map[key];
  const next: Record<string, FolderViewPrefs> = {
    ...map,
    [key]: {
      ...prev,
      sortField: field,
      sortDirection: direction,
      updatedAt: Date.now(),
    },
  };
  return pruneFolderPrefs(next);
}

export function clearFolderSortEntry(
  map: Record<string, FolderViewPrefs>,
  path: string
): Record<string, FolderViewPrefs> {
  const key = normalizeFolderKey(path);
  if (!key || !(key in map)) return map;
  const next = { ...map };
  const prev = next[key];
  if (!prev) {
    delete next[key];
    return next;
  }
  const rest: FolderViewPrefs = { ...prev };
  delete rest.sortField;
  delete rest.sortDirection;
  if (hasAnyOverride(rest)) {
    next[key] = rest;
  } else {
    delete next[key];
  }
  return next;
}

export function touchFolderPref(
  map: Record<string, FolderViewPrefs>,
  path: string
): Record<string, FolderViewPrefs> {
  const key = normalizeFolderKey(path);
  if (!key) return map;
  const existing = map[key];
  if (!existing) return map;
  return {
    ...map,
    [key]: {
      ...existing,
      updatedAt: Date.now(),
    },
  };
}

export function sanitizeFolderPrefs(
  raw: unknown
): Record<string, FolderViewPrefs> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const out: Record<string, FolderViewPrefs> = {};
  for (const [rawKey, value] of Object.entries(raw as Record<string, unknown>)) {
    const key = normalizeFolderKey(rawKey);
    if (!key || !value || typeof value !== "object") continue;
    const item = value as Record<string, unknown>;
    const sortField =
      typeof item.sortField === "string" && item.sortField in COLUMN_MAP
        ? (item.sortField as SortField)
        : undefined;
    const sortDirection =
      item.sortDirection === "asc" || item.sortDirection === "desc"
        ? item.sortDirection
        : undefined;
    const updatedAt =
      typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt)
        ? item.updatedAt
        : Date.now();
    if (sortField && sortDirection) {
      out[key] = { sortField, sortDirection, updatedAt };
    }
  }
  return pruneFolderPrefs(out);
}

export function findKnownFolderByPath(
  path: string,
  knownFolders: KnownFolderInfo[]
): KnownFolderInfo | undefined {
  const key = normalizeFolderKey(path);
  if (!key) return undefined;
  return knownFolders.find((kf) => normalizeFolderKey(kf.path) === key);
}

export function isPathPinned(
  path: string,
  knownFolders: KnownFolderInfo[],
  hiddenKnownIds: string[],
  customPinned: PinnedCustomItem[]
): boolean {
  const key = normalizeFolderKey(path);
  if (!key) return false;
  const inKnown = knownFolders.some(
    (kf) => !hiddenKnownIds.includes(kf.id) && normalizeFolderKey(kf.path) === key
  );
  if (inKnown) return true;
  return customPinned.some((cp) => normalizeFolderKey(cp.path) === key);
}
