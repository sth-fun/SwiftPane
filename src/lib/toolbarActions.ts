import type { ToolbarActionId, ToolbarItem } from "../types";

export type ToolbarLabelKey =
  | "newFolder"
  | "newFile"
  | "cut"
  | "copy"
  | "paste"
  | "rename"
  | "delete"
  | "copyToOther"
  | "moveToOther"
  | "preview"
  | "copyPath"
  | "openTerminal"
  | "toggleHidden"
  | "properties";

export interface ToolbarActionMeta {
  id: ToolbarActionId;
  labelKey: ToolbarLabelKey;
  shortcut?: string;
  danger?: boolean;
  requiresSelection?: boolean;
  requiresSingleSelection?: boolean;
  requiresSingleFile?: boolean;
  requiresDualPane?: boolean;
}

export const DEFAULT_TOOLBAR_ITEMS: ToolbarItem[] = [
  "new-folder",
  "new-file",
  "separator",
  "cut",
  "copy",
  "paste",
  "rename",
  "delete",
  "separator",
  "copy-to-other",
  "move-to-other",
  "separator",
  "preview",
  "copy-path",
  "open-terminal",
];

export const ALL_TOOLBAR_ACTIONS: ToolbarActionMeta[] = [
  { id: "new-folder", labelKey: "newFolder", shortcut: "Ctrl+Shift+N" },
  { id: "new-file", labelKey: "newFile" },
  { id: "cut", labelKey: "cut", shortcut: "Ctrl+X", requiresSelection: true },
  { id: "copy", labelKey: "copy", shortcut: "Ctrl+C", requiresSelection: true },
  { id: "paste", labelKey: "paste", shortcut: "Ctrl+V" },
  {
    id: "rename",
    labelKey: "rename",
    shortcut: "F2",
    requiresSingleSelection: true,
  },
  {
    id: "delete",
    labelKey: "delete",
    shortcut: "Del",
    danger: true,
    requiresSelection: true,
  },
  {
    id: "copy-to-other",
    labelKey: "copyToOther",
    shortcut: "F5",
    requiresSelection: true,
    requiresDualPane: true,
  },
  {
    id: "move-to-other",
    labelKey: "moveToOther",
    shortcut: "F6",
    requiresSelection: true,
    requiresDualPane: true,
  },
  {
    id: "preview",
    labelKey: "preview",
    shortcut: "Space",
    requiresSingleFile: true,
  },
  { id: "copy-path", labelKey: "copyPath", shortcut: "Ctrl+Shift+C" },
  { id: "open-terminal", labelKey: "openTerminal" },
  { id: "toggle-hidden", labelKey: "toggleHidden" },
  { id: "properties", labelKey: "properties", shortcut: "Alt+Enter" },
];

export const TOOLBAR_ACTION_MAP: Record<ToolbarActionId, ToolbarActionMeta> =
  Object.fromEntries(
    ALL_TOOLBAR_ACTIONS.map((action) => [action.id, action])
  ) as Record<ToolbarActionId, ToolbarActionMeta>;
