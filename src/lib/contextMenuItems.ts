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
  "plugins",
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
      if (!seen.has("plugins")) {
        seen.add("plugins");
        cleaned.push("plugins");
      }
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
