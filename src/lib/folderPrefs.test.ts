import { describe, expect, it, vi } from "vitest";
import {
  VIRTUAL_HOME,
  VIRTUAL_RECYCLE_BIN,
  type FolderViewPrefs,
  type KnownFolderInfo,
} from "../types";
import {
  clearFolderSortEntry,
  clearFolderViewModeEntry,
  findKnownFolderByPath,
  hasCustomFolderSort,
  hasCustomFolderViewMode,
  isPathPinned,
  isVirtualPath,
  MAX_FOLDER_PREFS,
  normalizeFolderKey,
  pruneFolderPrefs,
  resolveFolderSort,
  resolveFolderViewMode,
  sanitizeFolderPrefs,
  upsertFolderSort,
  upsertFolderViewMode,
} from "./folderPrefs";

describe("folderPrefs", () => {
  it("identifies virtual paths and normalizes real folder keys", () => {
    expect(isVirtualPath("")).toBe(true);
    expect(isVirtualPath(VIRTUAL_HOME)).toBe(true);
    expect(isVirtualPath(VIRTUAL_RECYCLE_BIN)).toBe(true);
    expect(isVirtualPath("swiftpane://custom")).toBe(true);
    expect(isVirtualPath("  swiftpane://home  ")).toBe(true);
    expect(isVirtualPath("C:\\Windows")).toBe(false);

    expect(normalizeFolderKey(VIRTUAL_HOME)).toBe("");
    expect(normalizeFolderKey("  swiftpane://home  ")).toBe("");
    expect(normalizeFolderKey("c:")).toBe("c:\\");
    expect(normalizeFolderKey(" C:/Users/Test/ ")).toBe("c:\\users\\test");
    expect(normalizeFolderKey("C:\\foo\\\\bar\\")).toBe("c:\\foo\\bar");
    expect(normalizeFolderKey("\\\\Server\\Share\\Sub\\")).toBe("\\\\server\\share\\sub");
  });

  it("resolves, upserts, and clears per-folder sort preferences", () => {
    const base = {};
    expect(resolveFolderSort("D:\\Work", base, "name", "asc")).toEqual({
      sortField: "name",
      sortDirection: "asc",
      isCustom: false,
    });
    expect(hasCustomFolderSort("D:\\Work", base)).toBe(false);

    const updated = upsertFolderSort(base, "d:/work/", "size", "desc", "name", "asc");
    expect(resolveFolderSort("D:\\WORK", updated, "name", "asc")).toEqual({
      sortField: "size",
      sortDirection: "desc",
      isCustom: true,
    });
    expect(hasCustomFolderSort("D:\\Work", updated)).toBe(true);

    const clearedByDefault = upsertFolderSort(updated, "D:\\Work", "name", "asc", "name", "asc");
    expect(clearedByDefault).toEqual({});
    expect(clearFolderSortEntry(updated, "D:\\Work")).toEqual({});
  });

  it("prunes least-recently-updated prefs above limit and sanitizes corrupted records", () => {
    const map: Record<string, FolderViewPrefs> = {};
    for (let i = 0; i < MAX_FOLDER_PREFS + 10; i++) {
      map[`c:\\dir\\${i}`] = {
        sortField: "size",
        sortDirection: "asc",
        updatedAt: i + 1,
      };
    }
    const pruned = pruneFolderPrefs(map);
    expect(Object.keys(pruned)).toHaveLength(MAX_FOLDER_PREFS);
    expect(pruned["c:\\dir\\0"]).toBeUndefined();
    expect(pruned[`c:\\dir\\${MAX_FOLDER_PREFS + 9}`]).toBeDefined();

    vi.spyOn(Date, "now").mockReturnValue(123456);
    const sanitized = sanitizeFolderPrefs({
      "D:/Logs/": { sortField: "modified", sortDirection: "desc" },
      badField: { sortField: "nope", sortDirection: "asc" },
      [VIRTUAL_HOME]: { sortField: "size", sortDirection: "asc" },
    });
    expect(sanitized).toEqual({
      "d:\\logs": { sortField: "modified", sortDirection: "desc", updatedAt: 123456 },
    });
  });

  it("matches known folders and pinned status case-insensitively", () => {
    const known: KnownFolderInfo[] = [
      { id: "desktop", name: "Desktop", path: "C:\\Users\\Demo\\Desktop" },
      { id: "downloads", name: "Downloads", path: "C:\\Users\\Demo\\Downloads" },
    ];
    expect(findKnownFolderByPath("c:/users/demo/desktop/", known)?.id).toBe("desktop");
    expect(isPathPinned("C:\\Users\\Demo\\Desktop", known, [], [])).toBe(true);
    expect(isPathPinned("C:\\Users\\Demo\\Desktop", known, ["desktop"], [])).toBe(false);
    expect(
      isPathPinned("D:\\Projects", known, [], [{ id: "1", name: "Projects", path: "d:/projects/" }])
    ).toBe(true);
  });

  it("resolves, upserts, preserves sort/view independence, and sanitizes viewMode prefs", () => {
    const base = {};
    expect(resolveFolderViewMode("D:\\Photos", base, "details")).toEqual({
      viewMode: "details",
      isCustom: false,
    });
    expect(hasCustomFolderViewMode("D:\\Photos", base)).toBe(false);

    const withView = upsertFolderViewMode(base, "d:/photos/", "grid-large", "details");
    expect(resolveFolderViewMode("D:\\PHOTOS", withView, "details")).toEqual({
      viewMode: "grid-large",
      isCustom: true,
    });
    expect(hasCustomFolderViewMode("D:\\Photos", withView)).toBe(true);

    const withBoth = upsertFolderSort(withView, "D:\\Photos", "modified", "desc", "name", "asc");
    const onlySortLeft = clearFolderViewModeEntry(withBoth, "D:\\Photos");
    expect(resolveFolderViewMode("D:\\Photos", onlySortLeft, "details").isCustom).toBe(false);
    expect(resolveFolderSort("D:\\Photos", onlySortLeft, "name", "asc")).toEqual({
      sortField: "modified",
      sortDirection: "desc",
      isCustom: true,
    });

    const onlyViewLeft = clearFolderSortEntry(withBoth, "D:\\Photos");
    expect(hasCustomFolderSort("D:\\Photos", onlyViewLeft)).toBe(false);
    expect(resolveFolderViewMode("D:\\Photos", onlyViewLeft, "details")).toEqual({
      viewMode: "grid-large",
      isCustom: true,
    });

    vi.spyOn(Date, "now").mockReturnValue(777);
    const sanitized = sanitizeFolderPrefs({
      "D:/Photos": { viewMode: "grid-medium" },
      "D:/Mixed": { sortField: "size", sortDirection: "desc", viewMode: "grid-large" },
      "D:/BadView": { viewMode: "coverflow" },
    });
    expect(sanitized).toEqual({
      "d:\\photos": { viewMode: "grid-medium", updatedAt: 777 },
      "d:\\mixed": {
        sortField: "size",
        sortDirection: "desc",
        viewMode: "grid-large",
        updatedAt: 777,
      },
    });
  });
});
