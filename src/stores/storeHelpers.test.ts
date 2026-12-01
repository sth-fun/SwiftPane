import { describe, expect, it, vi } from "vitest";
import { VIRTUAL_HOME, type PaneId, type PinnedCustomItem, type TabState } from "../types";
import {
  emptyRuntime,
  joinChildPath,
  makeTab,
  remapPathRecords,
  replacePathPrefix,
  syncAllPaneTabsSort,
} from "./storeHelpers";

describe("storeHelpers", () => {
  it("joins child paths without doubling separators", () => {
    expect(joinChildPath("", "file.txt")).toBe("file.txt");
    expect(joinChildPath("C:\\", "Windows")).toBe("C:\\Windows");
    expect(joinChildPath("D:/Projects/", "SwiftPane")).toBe("D:/Projects/SwiftPane");
    expect(joinChildPath("D:\\Projects", "SwiftPane")).toBe("D:\\Projects\\SwiftPane");
  });

  it("replaces matching folder prefixes without touching similarly named siblings", () => {
    expect(replacePathPrefix("C:/Foo/", "c:\\foo", "D:\\Bar")).toBe("D:\\Bar");
    expect(replacePathPrefix("C:\\Foo\\sub\\file.txt", "c:\\foo", "D:\\Bar")).toBe(
      "D:\\Bar\\sub\\file.txt"
    );
    expect(replacePathPrefix("C:\\Foobar\\sub", "c:\\foo", "D:\\Bar")).toBeNull();
    expect(replacePathPrefix(VIRTUAL_HOME, "c:\\foo", "D:\\Bar")).toBeNull();
  });

  it("remaps recent paths, custom pins, and folderPrefs while deduplicating", () => {
    const recent = ["C:\\Old\\A", "D:\\OldCopy\\A", "C:\\Unrelated"];
    const pinned: PinnedCustomItem[] = [
      { id: "1", name: "Old", path: "C:\\Old" },
      { id: "2", name: "Other", path: "C:\\Other" },
    ];
    const prefs = {
      "c:\\old": { sortField: "size" as const, sortDirection: "desc" as const, updatedAt: 1 },
      "c:\\old\\sub": { sortField: "modified" as const, sortDirection: "asc" as const, updatedAt: 2 },
    };

    const res = remapPathRecords(recent, pinned, prefs, [
      { oldKey: "c:\\old", newPath: "D:\\New", renamedTitle: "Renamed" },
    ]);

    expect(res.recentPaths).toEqual(["D:\\New\\A", "D:\\OldCopy\\A", "C:\\Unrelated"]);
    expect(res.customPinned).toEqual([
      { id: "1", name: "Renamed", path: "D:\\New" },
      { id: "2", name: "Other", path: "C:\\Other" },
    ]);
    expect(res.folderPrefs["d:\\new"]).toEqual(prefs["c:\\old"]);
    expect(res.folderPrefs["d:\\new\\sub"]).toEqual(prefs["c:\\old\\sub"]);
  });

  it("syncs open pane tabs sort state according to rememberFolderSort", () => {
    vi.spyOn(Date, "now").mockReturnValue(1000);
    const tabs: Record<PaneId, TabState[]> = {
      left: [makeTab("C:\\Custom", "name", "asc"), makeTab(VIRTUAL_HOME, "name", "asc")],
      right: [makeTab("D:\\Normal", "size", "desc")],
      bottomLeft: [makeTab(VIRTUAL_HOME, "name", "asc")],
      bottomRight: [makeTab(VIRTUAL_HOME, "name", "asc")],
    };
    const folderPrefs = {
      "c:\\custom": { sortField: "modified" as const, sortDirection: "desc" as const, updatedAt: 1 },
    };

    const synced = syncAllPaneTabsSort(tabs, true, folderPrefs, "name", "asc");
    expect(synced.left[0]).toMatchObject({ sortField: "modified", sortDirection: "desc" });
    expect(synced.left[1]).toMatchObject({ sortField: "name", sortDirection: "asc" });
    expect(synced.right[0]).toMatchObject({ sortField: "name", sortDirection: "asc" });

    const reset = syncAllPaneTabsSort(synced, false, folderPrefs, "size", "asc");
    expect(reset.left[0]).toMatchObject({ sortField: "size", sortDirection: "asc" });
    expect(emptyRuntime()).toEqual({
      entries: [],
      loading: false,
      error: null,
      selectedPaths: [],
      anchorPath: null,
      focusedPath: null,
    });
  });
});
