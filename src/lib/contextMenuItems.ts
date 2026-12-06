import type { ContextMenuActionId, ContextMenuItem } from "../types";

export type ContextMenuLabelKey =
  | "open"
  | "browseArchive"
  | "openWith"
  | "quickPreview"
  | "openOtherPane"
  | "openNewTab"
  | "cut"
  | "copy"
  | "paste"
  | "copyPath"
  | "openTerminal"
  | "pinToSidebar"
  | "newFolder"
  | "newFile"
  | "rename"
  | "delete"
  | "properties"
  | "showMoreOptions";

export interface ContextMenuActionMeta {
  id: ContextMenuActionId;
  labelKey: ContextMenuLabelKey;
  shortcut?: string;
  danger?: boolean;
}

export const DEFAULT_CONTEXT_MENU_ITEMS: ContextMenuItem[] = [
  "open",
  "browse-archive",
  "open-with",
  "quick-preview",
  "open-other-pane",
  "open-new-tab",
  "separator",
  "cut",
  "copy",
  "paste",
  "copy-path",
  "separator",
  "open-terminal",
  "pin-sidebar",
  "separator",
  "new-folder",
  "new-file",
  "separator",
  "rename",
  "delete",
  "separator",
  "properties",
  "show-more-options",
];

export const ALL_CONTEXT_MENU_ACTIONS: ContextMenuActionMeta[] = [
  { id: "open", labelKey: "open", shortcut: "Enter" },
  { id: "browse-archive", labelKey: "browseArchive" },
  { id: "open-with", labelKey: "openWith" },
  { id: "quick-preview", labelKey: "quickPreview", shortcut: "Space" },
  { id: "open-other-pane", labelKey: "openOtherPane" },
  { id: "open-new-tab", labelKey: "openNewTab" },
  { id: "cut", labelKey: "cut", shortcut: "Ctrl+X" },
  { id: "copy", labelKey: "copy", shortcut: "Ctrl+C" },
  { id: "paste", labelKey: "paste", shortcut: "Ctrl+V" },
  { id: "copy-path", labelKey: "copyPath", shortcut: "Ctrl+Shift+C" },
  { id: "open-terminal", labelKey: "openTerminal" },
  { id: "pin-sidebar", labelKey: "pinToSidebar" },
  { id: "new-folder", labelKey: "newFolder", shortcut: "Ctrl+Shift+N" },
  { id: "new-file", labelKey: "newFile" },
  { id: "rename", labelKey: "rename", shortcut: "F2" },
  { id: "delete", labelKey: "delete", shortcut: "Del", danger: true },
  { id: "properties", labelKey: "properties", shortcut: "Alt+Enter" },
  { id: "show-more-options", labelKey: "showMoreOptions" },
];

export const CONTEXT_MENU_ACTION_MAP: Record<
  ContextMenuActionId,
  ContextMenuActionMeta
> = Object.fromEntries(
  ALL_CONTEXT_MENU_ACTIONS.map((action) => [action.id, action])
) as Record<ContextMenuActionId, ContextMenuActionMeta>;

export function isPluginContextMenuItem(
  item: string
): item is `plugin:${string}` {
  return item.startsWith("plugin:") && item.slice("plugin:".length).trim().length > 0;
}

export function getPluginIdFromMenuItem(item: `plugin:${string}`): string {
  return item.slice("plugin:".length).trim();
}

export function sanitizeContextMenuItems(raw: unknown): ContextMenuItem[] {
  if (!Array.isArray(raw)) {
    return [...DEFAULT_CONTEXT_MENU_ITEMS];
  }

  const seen = new Set<string>();
  const cleaned: ContextMenuItem[] = [];

  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed) continue;

    if (trimmed === "separator") {
      cleaned.push("separator");
      continue;
    }

    if (trimmed === "plugins") {
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(CONTEXT_MENU_ACTION_MAP, trimmed)) {
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        cleaned.push(trimmed as ContextMenuActionId);
      }
      continue;
    }

    if (isPluginContextMenuItem(trimmed)) {
      const pluginId = getPluginIdFromMenuItem(trimmed);
      const dedupeKey = `plugin:${pluginId.toLowerCase()}`;
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        cleaned.push(`plugin:${pluginId}`);
      }
    }
  }

  return cleaned;
}

export function sanitizeHiddenContextMenuPlugins(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const normalized = entry.trim().toLowerCase();
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    cleaned.push(normalized);
  }
  return cleaned;
}

export function resolveEffectiveContextMenuItems(
  configuredItems: readonly ContextMenuItem[],
  hiddenPluginIds: readonly string[],
  activeContextPluginIds: readonly string[]
): ContextMenuItem[] {
  const hiddenSet = new Set(
    hiddenPluginIds.map((id) => id.trim().toLowerCase()).filter(Boolean)
  );
  const canonicalByLower = new Map<string, string>();
  const activeOrdered: string[] = [];
  for (const id of activeContextPluginIds) {
    const trimmed = id.trim();
    const lower = trimmed.toLowerCase();
    if (!lower || canonicalByLower.has(lower)) continue;
    canonicalByLower.set(lower, trimmed);
    activeOrdered.push(trimmed);
  }

  const filtered: ContextMenuItem[] = [];
  const placedLower = new Set<string>();

  for (const item of configuredItems) {
    if (item === "separator") {
      filtered.push("separator");
      continue;
    }
    if (isPluginContextMenuItem(item)) {
      const lower = getPluginIdFromMenuItem(item).toLowerCase();
      const canonical = canonicalByLower.get(lower);
      if (canonical && !hiddenSet.has(lower) && !placedLower.has(lower)) {
        placedLower.add(lower);
        filtered.push(`plugin:${canonical}`);
      }
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(CONTEXT_MENU_ACTION_MAP, item)) {
      filtered.push(item);
    }
  }

  const unplaced = activeOrdered.filter((id) => {
    const lower = id.toLowerCase();
    return !hiddenSet.has(lower) && !placedLower.has(lower);
  });

  if (unplaced.length === 0) {
    return filtered;
  }

  const propIdx = filtered.indexOf("properties");
  const moreIdx = filtered.indexOf("show-more-options");
  const insertIdx =
    propIdx >= 0 ? propIdx : moreIdx >= 0 ? moreIdx : filtered.length;

  const pluginNodes: ContextMenuItem[] = unplaced.map(
    (id): ContextMenuItem => `plugin:${id}`
  );
  const needLeadingSep = insertIdx > 0 && filtered[insertIdx - 1] !== "separator";
  const needTrailingSep =
    insertIdx < filtered.length && filtered[insertIdx] !== "separator";

  const slice: ContextMenuItem[] = [
    ...(needLeadingSep ? (["separator"] as const) : []),
    ...pluginNodes,
    ...(needTrailingSep ? (["separator"] as const) : []),
  ];

  const out = [...filtered];
  out.splice(insertIdx, 0, ...slice);
  return out;
}

export function normalizeMenuEntries<
  T extends { kind: "separator" } | { kind: "item" },
>(entries: readonly T[]): T[] {
  const out: T[] = [];
  for (const entry of entries) {
    if (entry.kind === "separator") {
      if (out.length === 0 || out[out.length - 1].kind === "separator") {
        continue;
      }
      out.push(entry);
    } else {
      out.push(entry);
    }
  }
  while (out.length > 0 && out[out.length - 1].kind === "separator") {
    out.pop();
  }
  return out;
}

function getAnchorKey(item: ContextMenuItem): string {
  return isPluginContextMenuItem(item)
    ? `plugin:${getPluginIdFromMenuItem(item).toLowerCase()}`
    : item;
}

export function mergeInactivePluginsIntoContextMenuItems(
  nextVisibleItems: readonly ContextMenuItem[],
  previousConfiguredItems: readonly ContextMenuItem[],
  hiddenPluginIds: readonly string[]
): ContextMenuItem[] {
  const out = [...nextVisibleItems];
  const hiddenSet = new Set(
    hiddenPluginIds.map((id) => id.trim().toLowerCase()).filter(Boolean)
  );
  const visiblePluginLowers = new Set(
    nextVisibleItems
      .filter(isPluginContextMenuItem)
      .map((item) => getPluginIdFromMenuItem(item).toLowerCase())
  );

  const findOutIndex = (targetKey: string): number =>
    out.findIndex(
      (entry) => entry !== "separator" && getAnchorKey(entry) === targetKey
    );

  for (let i = 0; i < previousConfiguredItems.length; i += 1) {
    const entry = previousConfiguredItems[i];
    if (!isPluginContextMenuItem(entry)) continue;
    const lower = getPluginIdFromMenuItem(entry).toLowerCase();
    if (hiddenSet.has(lower) || visiblePluginLowers.has(lower)) continue;
    visiblePluginLowers.add(lower);

    let insertIdx = -1;
    for (let prevIdx = i - 1; prevIdx >= 0; prevIdx -= 1) {
      const candidate = previousConfiguredItems[prevIdx];
      if (candidate === "separator") continue;
      const found = findOutIndex(getAnchorKey(candidate));
      if (found >= 0) {
        insertIdx = found + 1;
        break;
      }
    }

    if (insertIdx < 0) {
      for (
        let nextIdx = i + 1;
        nextIdx < previousConfiguredItems.length;
        nextIdx += 1
      ) {
        const candidate = previousConfiguredItems[nextIdx];
        if (candidate === "separator") continue;
        const found = findOutIndex(getAnchorKey(candidate));
        if (found >= 0) {
          insertIdx = found;
          break;
        }
      }
    }

    if (insertIdx < 0) {
      const propIdx = out.indexOf("properties");
      const moreIdx = out.indexOf("show-more-options");
      insertIdx =
        propIdx >= 0 ? propIdx : moreIdx >= 0 ? moreIdx : out.length;
    }

    out.splice(insertIdx, 0, entry);
  }

  return out;
}
