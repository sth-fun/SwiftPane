import { formatMessage, getDictionary } from "../i18n";
import { formatAttributes } from "./format";
import { api } from "./tauri";
import { useAppStore } from "../stores/useAppStore";
import {
  VIRTUAL_HOME,
  VIRTUAL_RECYCLE_BIN,
  type FileEntry,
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

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function sortAndFilterEntries(
  entries: FileEntry[],
  filter: string,
  sortField: SortField,
  sortDirection: SortDirection,
  foldersFirst: boolean
): FileEntry[] {
  const q = filter.trim().toLowerCase();
  const filtered = q
    ? entries.filter(
        (e) =>
          e.name.toLowerCase().includes(q) ||
          e.fileType.toLowerCase().includes(q)
      )
    : [...entries];

  const dirMul = sortDirection === "asc" ? 1 : -1;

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
        cmp = collator.compare(a.fileType, b.fileType);
        break;
      case "size":
        cmp = a.size - b.size;
        break;
      case "attributes":
        cmp = collator.compare(
          formatAttributes(a.attributes ?? 0).short,
          formatAttributes(b.attributes ?? 0).short
        );
        break;
      case "sync_status":
        cmp =
          (SYNC_SORT_RANK[a.syncStatus ?? ""] ?? 0) -
          (SYNC_SORT_RANK[b.syncStatus ?? ""] ?? 0);
        break;
    }

    if (cmp === 0) {
      cmp = collator.compare(a.name, b.name);
    }
    return cmp * dirMul;
  });

  return filtered;
}

export function isSameDrive(srcPath: string, destDir: string): boolean {
  const s = srcPath.trim();
  const d = destDir.trim();
  if (s.length >= 2 && s[1] === ":" && d.length >= 2 && d[1] === ":") {
    return s[0].toUpperCase() === d[0].toUpperCase();
  }
  return false;
}

export async function refreshBothPanes(): Promise<void> {
  const store = useAppStore.getState();
  store.notifyFsChanged(null);
  await Promise.all([store.refreshPane("left"), store.refreshPane("right")]);
}

export async function performPaste(destDir: string): Promise<void> {
  if (!destDir || destDir === VIRTUAL_HOME || destDir === VIRTUAL_RECYCLE_BIN) {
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
    if (clip.isCut) {
      await api.moveItems(clip.paths, destDir);
      store.remapMovedPaths(clip.paths, destDir);
    } else {
      await api.copyItems(clip.paths, destDir);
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
  const targetPane: PaneId = sourcePane === "left" ? "right" : "left";
  const targetTab = store.getActiveTab(targetPane);
  const selected = store.paneRuntime[sourcePane].selectedPaths;

  if (selected.length === 0) return;
  if (
    !store.isDualPane ||
    !targetTab ||
    targetTab.path === VIRTUAL_HOME ||
    targetTab.path === VIRTUAL_RECYCLE_BIN
  ) {
    const t = getDictionary(store.locale);
    store.showToast(t.toasts.openDestOtherPane, "error");
    return;
  }

  try {
    if (mode === "move") {
      await api.moveItems(selected, targetTab.path);
      store.remapMovedPaths(selected, targetTab.path);
    } else {
      await api.copyItems(selected, targetTab.path);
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
