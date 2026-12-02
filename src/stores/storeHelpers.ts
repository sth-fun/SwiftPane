import {
  normalizeFolderKey,
  resolveFolderSort,
  resolveFolderViewMode,
} from "../lib/folderPrefs";
import { getTabTitle } from "../lib/format";
import type {
  FolderViewPrefs,
  PaneId,
  PaneRuntime,
  PinnedCustomItem,
  SortDirection,
  SortField,
  TabState,
  TerminalProfile,
  ViewMode,
} from "../types";

export const FALLBACK_TERMINALS: TerminalProfile[] = [
  { id: "powershell", label: "Windows PowerShell", kind: "powershell" },
  { id: "cmd", label: "Command Prompt (CMD)", kind: "cmd" },
];

export function makeTab(
  path: string,
  sortField: SortField = "name",
  sortDirection: SortDirection = "asc",
  viewMode: ViewMode = "details"
): TabState {
  return {
    id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
    path,
    title: getTabTitle(path),
    history: [path],
    historyIndex: 0,
    filter: "",
    sortField,
    sortDirection,
    viewMode,
  };
}

export function joinChildPath(parent: string, name: string): string {
  if (!parent) return name;
  return parent.endsWith("\\") || parent.endsWith("/")
    ? `${parent}${name}`
    : `${parent}\\${name}`;
}

export function replacePathPrefix(
  rawPath: string,
  oldKey: string,
  newBasePath: string
): string | null {
  const key = normalizeFolderKey(rawPath);
  if (!key) return null;
  if (key === oldKey) return newBasePath;
  const prefix = oldKey.endsWith("\\") ? oldKey : `${oldKey}\\`;
  if (!key.startsWith(prefix)) return null;
  const normRaw = rawPath.trim().replace(/\//g, "\\");
  const rest = normRaw.slice(prefix.length).replace(/\\+$/, "");
  return rest ? joinChildPath(newBasePath, rest) : newBasePath;
}

export function remapPathRecords(
  recentPaths: string[],
  customPinned: PinnedCustomItem[],
  folderPrefs: Record<string, FolderViewPrefs>,
  mappings: Array<{ oldKey: string; newPath: string; renamedTitle?: string }>
): {
  recentPaths: string[];
  customPinned: PinnedCustomItem[];
  folderPrefs: Record<string, FolderViewPrefs>;
} {
  const nextRecent: string[] = [];
  const seenRecent = new Set<string>();
  for (const rp of recentPaths) {
    let updated = rp;
    for (const m of mappings) {
      const candidate = replacePathPrefix(rp, m.oldKey, m.newPath);
      if (candidate !== null) {
        updated = candidate;
        break;
      }
    }
    const k = normalizeFolderKey(updated);
    if (k && !seenRecent.has(k)) {
      seenRecent.add(k);
      nextRecent.push(updated);
    }
  }

  const nextCustom: PinnedCustomItem[] = [];
  const seenCustom = new Set<string>();
  for (const cp of customPinned) {
    let updatedPath = cp.path;
    let updatedName = cp.name;
    for (const m of mappings) {
      const candidate = replacePathPrefix(cp.path, m.oldKey, m.newPath);
      if (candidate !== null) {
        updatedPath = candidate;
        if (m.renamedTitle && normalizeFolderKey(cp.path) === m.oldKey) {
          updatedName = m.renamedTitle;
        }
        break;
      }
    }
    const k = normalizeFolderKey(updatedPath);
    if (k && !seenCustom.has(k)) {
      seenCustom.add(k);
      nextCustom.push({ ...cp, name: updatedName, path: updatedPath });
    }
  }

  const nextPrefs: Record<string, FolderViewPrefs> = {};
  for (const [prefKey, prefVal] of Object.entries(folderPrefs)) {
    let mappedKey = prefKey;
    for (const m of mappings) {
      const candidate = replacePathPrefix(prefKey, m.oldKey, m.newPath);
      if (candidate !== null) {
        mappedKey = normalizeFolderKey(candidate) || prefKey;
        break;
      }
    }
    nextPrefs[mappedKey] = prefVal;
  }

  return {
    recentPaths: nextRecent,
    customPinned: nextCustom,
    folderPrefs: nextPrefs,
  };
}

export function syncAllPaneTabsSort(
  tabs: Record<PaneId, TabState[]>,
  rememberFolderSort: boolean,
  folderPrefs: Record<string, FolderViewPrefs>,
  defaultField: SortField,
  defaultDirection: SortDirection,
  defaultViewMode: ViewMode = "details"
): Record<PaneId, TabState[]> {
  const nextTabs = { ...tabs };
  for (const paneKey of Object.keys(nextTabs) as PaneId[]) {
    nextTabs[paneKey] = nextTabs[paneKey].map((tab) => {
      const resolvedSort = rememberFolderSort
        ? resolveFolderSort(tab.path, folderPrefs, defaultField, defaultDirection)
        : { sortField: defaultField, sortDirection: defaultDirection };
      const resolvedView = rememberFolderSort
        ? resolveFolderViewMode(tab.path, folderPrefs, defaultViewMode)
        : { viewMode: defaultViewMode };
      if (
        tab.sortField === resolvedSort.sortField &&
        tab.sortDirection === resolvedSort.sortDirection &&
        tab.viewMode === resolvedView.viewMode
      ) {
        return tab;
      }
      return {
        ...tab,
        sortField: resolvedSort.sortField,
        sortDirection: resolvedSort.sortDirection,
        viewMode: resolvedView.viewMode,
      };
    });
  }
  return nextTabs;
}

export const emptyRuntime = (): PaneRuntime => ({
  entries: [],
  loading: false,
  error: null,
  selectedPaths: [],
  anchorPath: null,
  focusedPath: null,
});
