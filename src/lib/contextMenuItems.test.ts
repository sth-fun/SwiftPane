import { describe, expect, it } from "vitest";
import {
  DEFAULT_CONTEXT_MENU_ITEMS,
  getPluginIdFromMenuItem,
  isPluginContextMenuItem,
  normalizeMenuEntries,
  sanitizeContextMenuItems,
} from "./contextMenuItems";

describe("contextMenuItems", () => {
  it("falls back to default items when persisted value is not an array", () => {
    expect(sanitizeContextMenuItems(null)).toEqual(DEFAULT_CONTEXT_MENU_ITEMS);
    expect(sanitizeContextMenuItems("invalid")).toEqual(
      DEFAULT_CONTEXT_MENU_ITEMS
    );
  });

  it("filters unknown entries, deduplicates actions/plugins, and keeps separators", () => {
    const cleaned = sanitizeContextMenuItems([
      "open",
      "unknown-action",
      "open",
      "separator",
      "plugin:com.user.vscode",
      "plugin:COM.USER.VSCODE",
      "plugin:",
      "plugins",
      "plugins",
      "separator",
      123,
      "properties",
    ]);

    expect(cleaned).toEqual([
      "open",
      "separator",
      "plugin:com.user.vscode",
      "plugins",
      "separator",
      "properties",
    ]);
  });

  it("recognizes plugin context menu item tokens", () => {
    expect(isPluginContextMenuItem("plugin:com.user.vscode")).toBe(true);
    expect(getPluginIdFromMenuItem("plugin:com.user.vscode")).toBe(
      "com.user.vscode"
    );
    expect(isPluginContextMenuItem("plugin:   ")).toBe(false);
    expect(isPluginContextMenuItem("plugins")).toBe(false);
  });

  it("strips leading, trailing, and duplicate consecutive separators", () => {
    const normalized = normalizeMenuEntries([
      { kind: "separator" as const, id: "s1" },
      { kind: "separator" as const, id: "s2" },
      { kind: "item" as const, id: "a" },
      { kind: "separator" as const, id: "s3" },
      { kind: "separator" as const, id: "s4" },
      { kind: "item" as const, id: "b" },
      { kind: "separator" as const, id: "s5" },
    ]);

    expect(normalized.map((e) => e.id)).toEqual(["a", "s3", "b"]);
  });
});
