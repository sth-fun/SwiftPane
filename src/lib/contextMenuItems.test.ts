import { describe, expect, it } from "vitest";
import {
  DEFAULT_CONTEXT_MENU_ITEMS,
  getPluginIdFromMenuItem,
  isPluginContextMenuItem,
  mergeInactivePluginsIntoContextMenuItems,
  normalizeMenuEntries,
  resolveEffectiveContextMenuItems,
  sanitizeContextMenuItems,
  sanitizeHiddenContextMenuPlugins,
} from "./contextMenuItems";

describe("contextMenuItems", () => {
  it("falls back to default items when persisted value is not an array", () => {
    expect(sanitizeContextMenuItems(null)).toEqual(DEFAULT_CONTEXT_MENU_ITEMS);
    expect(sanitizeContextMenuItems("invalid")).toEqual(
      DEFAULT_CONTEXT_MENU_ITEMS
    );
  });

  it("filters unknown/legacy entries, deduplicates actions/plugins, and keeps separators", () => {
    const cleaned = sanitizeContextMenuItems([
      "open",
      "unknown-action",
      "plugins",
      "open",
      "separator",
      "plugin:com.user.vscode",
      "plugin:COM.USER.VSCODE",
      "plugin:",
      "separator",
      123,
      "properties",
    ]);

    expect(cleaned).toEqual([
      "open",
      "separator",
      "plugin:com.user.vscode",
      "separator",
      "properties",
    ]);
  });

  it("sanitizes hidden context menu plugin IDs", () => {
    expect(sanitizeHiddenContextMenuPlugins(null)).toEqual([]);
    expect(
      sanitizeHiddenContextMenuPlugins([
        "com.user.VSCode",
        "COM.USER.VSCODE",
        "",
        42,
        "com.user.bandizip",
      ])
    ).toEqual(["com.user.vscode", "com.user.bandizip"]);
  });

  it("inserts unplaced active plugins before properties without duplicate separators and excludes hidden plugins", () => {
    const effective = resolveEffectiveContextMenuItems(
      ["open", "delete", "separator", "properties", "show-more-options"],
      ["com.user.hidden"],
      ["com.user.bandizip", "com.user.hidden", "com.user.vscode"]
    );

    expect(effective).toEqual([
      "open",
      "delete",
      "separator",
      "plugin:com.user.bandizip",
      "plugin:com.user.vscode",
      "separator",
      "properties",
      "show-more-options",
    ]);

    const explicitTop = resolveEffectiveContextMenuItems(
      ["plugin:com.user.vscode", "open", "properties"],
      [],
      ["com.user.bandizip", "com.user.vscode"]
    );

    expect(explicitTop).toEqual([
      "plugin:com.user.vscode",
      "open",
      "separator",
      "plugin:com.user.bandizip",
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
    expect(isPluginContextMenuItem("open")).toBe(false);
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

  it("preserves custom positions of inactive plugins when saving edits without re-adding hidden ones", () => {
    const previousConfigured = [
      "open" as const,
      "plugin:com.user.disabled-a" as const,
      "plugin:com.user.disabled-b" as const,
      "cut" as const,
      "plugin:com.user.hidden-tool" as const,
      "properties" as const,
    ];
    const nextVisible = ["cut" as const, "open" as const, "properties" as const];
    const merged = mergeInactivePluginsIntoContextMenuItems(
      nextVisible,
      previousConfigured,
      ["com.user.hidden-tool"]
    );

    expect(merged).toEqual([
      "cut",
      "open",
      "plugin:com.user.disabled-a",
      "plugin:com.user.disabled-b",
      "properties",
    ]);

    const leadingPrevious = [
      "plugin:com.user.disabled-top" as const,
      "open" as const,
      "properties" as const,
    ];
    expect(
      mergeInactivePluginsIntoContextMenuItems(
        ["properties", "open"],
        leadingPrevious,
        []
      )
    ).toEqual(["properties", "plugin:com.user.disabled-top", "open"]);
  });
});
