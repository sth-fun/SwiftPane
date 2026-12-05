import { formatMessage, getDictionary, getFileTypeLabel } from "../i18n";
import type { Translations } from "../i18n/en";
import { getPathCapabilities } from "./directoryProvider";
import { isVirtualPath, normalizeFolderKey } from "./folderPrefs";
import { formatAttributes, getParentPath } from "./format";
import { getTransferTargetPane, getVisiblePanes } from "./paneLayout";
import { api } from "./tauri";
import { useAppStore } from "../stores/useAppStore";
import {
  type FileEntry,
  type LocaleCode,
  type PaneId,
  type SortDirection,
  type SortField,
  type SyncStatus,
} from "../types";

const SYNC_SORT_RANK: Record<SyncStatus, number> = {
  "": 0,
  cloud: 1,
  available: 2,
  pinned: 3,
};

const collatorCache = new Map<string, Intl.Collator>();

function getCollator(locale?: LocaleCode): Intl.Collator {
  const key = locale ?? "";
  let cached = collatorCache.get(key);
  if (!cached) {
    cached = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
    collatorCache.set(key, cached);
  }
  return cached;
}

export function sortAndFilterEntries(
  entries: FileEntry[],
  filter: string,
  sortField: SortField,
  sortDirection: SortDirection,
  foldersFirst: boolean,
  t?: Translations,
  locale?: LocaleCode
): FileEntry[] {
  const collator = getCollator(locale);
  const typeLabelFor = (e: FileEntry) =>
    t ? getFileTypeLabel(e, t) : e.fileType;

  const q = filter.trim().toLowerCase();
  const filtered = q
    ? entries.filter(
        (e) =>
          e.name.toLowerCase().includes(q) ||
          typeLabelFor(e).toLowerCase().includes(q)
      )
    : [...entries];

  const dirMul = sortDirection === "asc" ? 1 : -1;
  const attrCache =
    sortField === "attributes" ? new Map<number, string>() : null;
  const getAttrShort = (attrs: number): string => {
    if (!attrCache) return "";
    let cached = attrCache.get(attrs);
    if (cached === undefined) {
      cached = formatAttributes(attrs).short;
      attrCache.set(attrs, cached);
    }
    return cached;
  };

  filtered.sort((a, b) => {
    if (foldersFirst && a.isDir !== b.isDir) {
      return a.isDir ? -1 : 1;
    }

    let cmp = 0;
    switch (sortField) {
      case "name":
        cmp = collator.compare(a.name, b.name);
        break;
      case "created":
        cmp = a.createdMs - b.createdMs;
        break;
      case "modified":
        cmp = a.modifiedMs - b.modifiedMs;
        break;
      case "accessed":
        cmp = (a.accessedMs ?? 0) - (b.accessedMs ?? 0);
        break;
      case "extension":
        cmp = collator.compare(a.extension, b.extension);
        break;
      case "file_type":
        cmp = collator.compare(typeLabelFor(a), typeLabelFor(b));
        break;
      case "size":
        cmp = a.size - b.size;
        break;
      case "attributes":
        cmp = collator.compare(
          getAttrShort(a.attributes ?? 0),
          getAttrShort(b.attributes ?? 0)
        );
        break;
      case "sync_status":
        cmp =
          (SYNC_SORT_RANK[a.syncStatus ?? ""] ?? 0) -
          (SYNC_SORT_RANK[b.syncStatus ?? ""] ?? 0);
        break;
    }

    if (cmp === 0 && sortField !== "name") {
      cmp = collator.compare(a.name, b.name);
    }
    return cmp * dirMul;
  });

  return filtered;
}

function getUncSharePrefix(path: string): string | null {
  if (!path.startsWith("\\\\")) return null;
  const parts = path.slice(2).split("\\").filter(Boolean);
  if (parts.length < 2) return null;
  return `\\\\${parts[0].toLowerCase()}\\${parts[1].toLowerCase()}`;
}

export function isSameDrive(srcPath: string, destDir: string): boolean {
  const s = srcPath.trim().replace(/\//g, "\\");
  const d = destDir.trim().replace(/\//g, "\\");
  if (s.length >= 2 && s[1] === ":" && d.length >= 2 && d[1] === ":") {
    return s[0].toUpperCase() === d[0].toUpperCase();
  }
  const sUnc = getUncSharePrefix(s);
  const dUnc = getUncSharePrefix(d);
  return sUnc !== null && sUnc === dUnc;
}

export function filterValidTransferSources(
  paths: string[],
  destDir: string,
  isMove: boolean
): string[] {
  const destKey = normalizeFolderKey(destDir);
  if (!destKey) return [];
  return paths.filter((src) => {
    const srcKey = normalizeFolderKey(src);
    if (!srcKey || srcKey === destKey) return false;
    if (isMove) {
      const parentKey = normalizeFolderKey(getParentPath(src) ?? "");
      if (parentKey === destKey) return false;
    }
    const sep = srcKey.includes("://") ? "/" : "\\";
    const srcPrefix = srcKey.endsWith(sep) ? srcKey : `${srcKey}${sep}`;
    return !destKey.startsWith(srcPrefix);
  });
}

export async function refreshBothPanes(): Promise<void> {
  const store = useAppStore.getState();
  store.notifyFsChanged(null);
  await Promise.all(
    getVisiblePanes(store.paneLayout).map((paneId) => store.refreshPane(paneId))
  );
}

export async function performPaste(destDir: string): Promise<void> {
  if (isVirtualPath(destDir) || !getPathCapabilities(destDir).write) {
    return;
  }
  const store = useAppStore.getState();
  try {
    const clip = await api.clipboardGetFiles();
    if (clip.paths.length === 0) {
      const virtualCount = await api.clipboardPasteVirtualFiles(destDir);
      if (virtualCount > 0) {
        await refreshBothPanes();
      }
      return;
    }
    const validSources = filterValidTransferSources(clip.paths, destDir, clip.isCut);
    if (validSources.length === 0) return;
    if (clip.isCut) {
      await api.moveItems(validSources, destDir);
      store.remapMovedPaths(validSources, destDir);
    } else {
      await api.copyItems(validSources, destDir);
    }
    await refreshBothPanes();
  } catch (err) {
    store.showToast(String(err), "error");
  }
}

export async function setClipboardFiles(
  paths: string[],
  isCut: boolean
): Promise<void> {
  if (paths.length === 0) return;
  const store = useAppStore.getState();
  const t = getDictionary(store.locale);
  try {
    await api.clipboardSetFiles(paths, isCut);
    store.showToast(
      formatMessage(isCut ? t.toasts.cutItems : t.toasts.copiedItems, {
        count: paths.length,
      })
    );
  } catch (err) {
    store.showToast(String(err), "error");
  }
}

export async function copyPathsToClipboard(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const store = useAppStore.getState();
  const t = getDictionary(store.locale);
  try {
    await api.clipboardCopyText(paths.join("\n"));
    store.showToast(t.toasts.pathCopied);
  } catch (err) {
    store.showToast(String(err), "error");
  }
}

export async function transferToOtherPane(
  sourcePane: PaneId,
  mode: "copy" | "move"
): Promise<void> {
  const store = useAppStore.getState();
  const targetPane = getTransferTargetPane(
    store.paneLayout,
    sourcePane,
    (candidate) => {
      const tab = store.getActiveTab(candidate);
      return Boolean(tab) && !isVirtualPath(tab.path) && getPathCapabilities(tab.path).write;
    }
  );
  const targetTab = targetPane ? store.getActiveTab(targetPane) : null;
  const selected = store.paneRuntime[sourcePane].selectedPaths;

  if (selected.length === 0) return;
  if (!targetTab || isVirtualPath(targetTab.path) || !getPathCapabilities(targetTab.path).write) {
    const t = getDictionary(store.locale);
    store.showToast(t.toasts.openDestOtherPane, "error");
    return;
  }
  if (
    mode === "move" &&
    selected.some((p) => {
      const caps = getPathCapabilities(p);
      return !caps.delete && !caps.trash;
    })
  ) {
    return;
  }

  const validSources = filterValidTransferSources(
    selected,
    targetTab.path,
    mode === "move"
  );
  if (validSources.length === 0) return;

  try {
    if (mode === "move") {
      await api.moveItems(validSources, targetTab.path);
      store.remapMovedPaths(validSources, targetTab.path);
    } else {
      await api.copyItems(validSources, targetTab.path);
    }
    await refreshBothPanes();
  } catch (err) {
    store.showToast(String(err), "error");
  }
}

export async function deleteSelectedPaths(
  paths: string[],
  permanent: boolean
): Promise<void> {
  if (paths.length === 0) return;
  const store = useAppStore.getState();
  try {
    await api.deleteItems(paths, permanent);
    store.pruneDeletedPaths(paths);
    await refreshBothPanes();
  } catch (err) {
    store.showToast(String(err), "error");
  }
}
