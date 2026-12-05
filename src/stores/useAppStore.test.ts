import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DirectoryListing, FileEntry } from "../types";
import { VIRTUAL_HOME } from "../types";

const mockedApi = vi.hoisted(() => ({
  getKnownFolders: vi.fn(async () => []),
  getDrives: vi.fn(async () => []),
  getWslDistros: vi.fn(async () => []),
  getNetworkLocations: vi.fn(async () => []),
  resolveEnvPath: vi.fn(async (input: string) => input),
  scanDirectory: vi.fn(
    async (path: string): Promise<DirectoryListing> => ({
      path,
      entries: [],
      totalCount: 0,
      totalSize: 0,
    })
  ),
  watchDirectory: vi.fn(async () => undefined),
  setMinimizeToTray: vi.fn(async () => undefined),
  setGlobalShortcut: vi.fn(async () => undefined),
  checkForUpdate: vi.fn(),
  downloadAndInstallUpdate: vi.fn(),
}));

vi.mock("../lib/tauri", () => ({
  api: mockedApi,
}));

import { makeTab } from "./storeHelpers";
import { mergePersistedState, sanitizePaneTabs, useAppStore } from "./useAppStore";

function makeEntry(name: string, path: string): FileEntry {
  return {
    name,
    path,
    isDir: false,
    isHidden: false,
    isSystem: false,
    size: 42,
    createdMs: 1,
    modifiedMs: 2,
    accessedMs: 3,
    extension: "txt",
    fileType: "Text Document",
    attributes: 0,
    syncStatus: "",
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const INITIAL_SNAPSHOT = useAppStore.getState();

describe("useAppStore", () => {
  beforeEach(() => {
    useAppStore.setState(INITIAL_SNAPSHOT, true);
    vi.clearAllMocks();
  });

  it("sanitizes persisted tabs and validates mergePersistedState boundaries", () => {
    const fallback = [makeTab(VIRTUAL_HOME)];
    expect(sanitizePaneTabs(null, fallback)).toBe(fallback);
    const cleaned = sanitizePaneTabs(
      [
        { id: "", path: "C:\\bad" },
        {
          id: "t1",
          path: "D:\\Work",
          history: ["D:\\Work", 123],
          historyIndex: 99,
          sortField: "bogus",
          sortDirection: "desc",
        },
      ],
      fallback
    );
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0]).toMatchObject({
      id: "t1",
      path: "D:\\Work",
      title: "Work",
      history: ["D:\\Work"],
      historyIndex: 0,
      sortField: "name",
      sortDirection: "desc",
    });

    const merged = mergePersistedState(
      {
        isDualPane: false,
        activePane: "right",
        splitRatio: 9,
        recentLimit: -5,
        toolbarItems: ["copy", "separator", "not-real-action"],
        tabs: {
          left: [{ id: "tab-l", path: "C:\\Docs", history: ["C:\\Docs"], historyIndex: 0 }],
          right: "corrupted",
        },
        activeTabId: { left: "missing-id", right: "missing-id" },
      },
      useAppStore.getState()
    );
    expect(merged.activePane).toBe("left");
    expect(merged.splitRatio).toBe(0.78);
    expect(merged.recentLimit).toBe(1);
    expect(merged.toolbarItems).toEqual(["copy", "separator"]);
    expect(merged.activeTabId.left).toBe("tab-l");
    expect(merged.tabs.right).toHaveLength(1);
  });

  it("ignores corrupted runtime keys, actions, and invalid persisted settings in mergePersistedState", () => {
    const base = useAppStore.getState();
    const merged = mergePersistedState(
      {
        navigatePane: "pwned",
        paneRuntime: null,
        drives: "not-an-array",
        theme: "neon",
        density: "huge",
        locale: "xx",
        dateFormat: "unix",
        sizeFormat: "tb",
        toolbarDisplayMode: "broken",
        sidebarWidth: 9999,
        showHidden: "yes",
        customPinned: [
          null,
          { id: "p1", name: "", path: "C:\\Bad" },
          { id: "p2", name: "Work", path: "D:\\Work" },
        ],
        recentLimit: 2,
        recentPaths: [123, "", "C:\\One", "D:\\Two", "E:\\Three"],
        globalShortcut: 42,
      },
      base
    );

    expect(typeof merged.navigatePane).toBe("function");
    expect(merged.paneRuntime).toBe(base.paneRuntime);
    expect(merged.drives).toBe(base.drives);
    expect(merged.theme).toBe(base.theme);
    expect(merged.density).toBe(base.density);
    expect(merged.locale).toBe(base.locale);
    expect(merged.dateFormat).toBe(base.dateFormat);
    expect(merged.sizeFormat).toBe(base.sizeFormat);
    expect(merged.toolbarDisplayMode).toBe(base.toolbarDisplayMode);
    expect(merged.sidebarWidth).toBe(420);
    expect(merged.showHidden).toBe(base.showHidden);
    expect(merged.customPinned).toEqual([{ id: "p2", name: "Work", path: "D:\\Work" }]);
    expect(merged.recentPaths).toEqual(["C:\\One", "D:\\Two"]);
    expect(merged.globalShortcut).toBe(base.globalShortcut);
  });

  it("forces activePane to left when disabling dual pane", () => {
    useAppStore.setState({ isDualPane: true, activePane: "right" });
    useAppStore.getState().setIsDualPane(false);
    expect(useAppStore.getState().isDualPane).toBe(false);
    expect(useAppStore.getState().activePane).toBe("left");
  });

  it("discards stale scanDirectory responses during rapid navigation", async () => {
    const slow = deferred<DirectoryListing>();
    const fast = deferred<DirectoryListing>();
    mockedApi.scanDirectory
      .mockReturnValueOnce(slow.promise)
      .mockReturnValueOnce(fast.promise);

    const pSlow = useAppStore.getState().navigatePane("left", "D:\\Slow", true);
    const pFast = useAppStore.getState().navigatePane("left", "D:\\Fast", true);

    const fastEntry = makeEntry("fast.txt", "D:\\Fast\\fast.txt");
    const slowEntry = makeEntry("slow.txt", "D:\\Slow\\slow.txt");

    fast.resolve({ path: "D:\\Fast", entries: [fastEntry], totalCount: 1, totalSize: 42 });
    await pFast;

    slow.resolve({ path: "D:\\Slow", entries: [slowEntry], totalCount: 1, totalSize: 42 });
    await pSlow;

    const state = useAppStore.getState();
    expect(state.getActiveTab("left").path).toBe("D:\\Fast");
    expect(state.paneRuntime.left.entries).toEqual([fastEntry]);
    expect(state.paneRuntime.left.loading).toBe(false);
  });

  it("does not rescan when closing a background tab", async () => {
    await useAppStore.getState().openNewTab("left", "D:\\TabOne", true);
    const tabOneId = useAppStore.getState().activeTabId.left;
    await useAppStore.getState().openNewTab("left", "D:\\TabTwo", true);
    const tabTwoId = useAppStore.getState().activeTabId.left;

    vi.clearAllMocks();
    useAppStore.getState().closeTab("left", tabOneId);

    expect(mockedApi.scanDirectory).not.toHaveBeenCalled();
    expect(useAppStore.getState().activeTabId.left).toBe(tabTwoId);
    expect(useAppStore.getState().tabs.left.some((t) => t.id === tabOneId)).toBe(false);
  });

  it("remaps open tabs and clears matching previewTarget on folder rename", () => {
    const renamedTab = makeTab("D:\\Projects\\OldName\\docs");
    useAppStore.setState((s) => ({
      tabs: { ...s.tabs, left: [renamedTab] },
      activeTabId: { ...s.activeTabId, left: renamedTab.id },
      previewTarget: {
        paneId: "left",
        entry: makeEntry("readme.md", "D:\\Projects\\OldName\\readme.md"),
      },
    }));

    useAppStore.getState().remapRenamedPath("D:\\Projects\\OldName", "NewName");

    const updated = useAppStore.getState();
    expect(updated.getActiveTab("left").path).toBe("D:\\Projects\\NewName\\docs");
    expect(updated.getActiveTab("left").history).toEqual(["D:\\Projects\\NewName\\docs"]);
    expect(updated.previewTarget).toBeNull();
  });

  it("registers watcher on refreshPane, prunes hidden filter selections, and skips resolveEnvPath unless expandEnv=true", async () => {
    const tab = makeTab("D:\\Work");
    useAppStore.setState((s) => ({
      tabs: { ...s.tabs, left: [tab] },
      activeTabId: { ...s.activeTabId, left: tab.id },
    }));
    const alpha = makeEntry("alpha.txt", "D:\\Work\\alpha.txt");
    const beta = makeEntry("beta.txt", "D:\\Work\\beta.txt");
    mockedApi.scanDirectory.mockResolvedValueOnce({
      path: "D:\\Work",
      entries: [alpha, beta],
      totalCount: 2,
      totalSize: 84,
    });

    await useAppStore.getState().refreshPane("left");
    expect(mockedApi.watchDirectory).toHaveBeenCalledWith("left", "D:\\Work");

    useAppStore.getState().setSelection("left", [alpha.path, beta.path], alpha.path, alpha.path);
    useAppStore.getState().setTabFilter("left", "beta");
    expect(useAppStore.getState().paneRuntime.left.selectedPaths).toEqual([beta.path]);
    expect(useAppStore.getState().paneRuntime.left.focusedPath).toBe(beta.path);

    await useAppStore.getState().navigatePane("left", "D:\\Literal\\%TEMP%", true);
    expect(mockedApi.resolveEnvPath).not.toHaveBeenCalled();

    await useAppStore.getState().navigatePane("left", "%TEMP%", true, true);
    expect(mockedApi.resolveEnvPath).toHaveBeenCalledWith("%TEMP%");
  });

  it("clears matching previewTarget and renamingPath in pruneDeletedPaths", () => {
    useAppStore.setState({
      previewTarget: {
        paneId: "left",
        entry: makeEntry("note.txt", "D:\\TrashMe\\note.txt"),
      },
      renamingPath: { paneId: "left", path: "D:\\TrashMe\\sub" },
    });
    useAppStore.getState().pruneDeletedPaths(["D:\\TrashMe"]);
    expect(useAppStore.getState().previewTarget).toBeNull();
    expect(useAppStore.getState().renamingPath).toBeNull();
  });

  it("strips tab filter from persisted localStorage and skips scanning right pane when single-pane", async () => {
    const leftTab = makeTab("D:\\Left");
    const rightTab = makeTab("D:\\Right");
    useAppStore.setState({
      paneLayout: "single",
      isDualPane: false,
      activePane: "left",
      tabs: { ...INITIAL_SNAPSHOT.tabs, left: [leftTab], right: [rightTab] },
      activeTabId: {
        ...INITIAL_SNAPSHOT.activeTabId,
        left: leftTab.id,
        right: rightTab.id,
      },
    });

    vi.clearAllMocks();
    useAppStore.getState().setTabFilter("left", "secret-filter");
    const persisted = JSON.parse(localStorage.getItem("swiftpane-storage-v1") ?? "{}") as {
      state?: { tabs?: { left?: Array<{ filter?: string }> } };
    };
    expect(persisted.state?.tabs?.left?.[0]?.filter).toBe("");

    await useAppStore.getState().loadSystemSidebar();
    expect(mockedApi.scanDirectory).toHaveBeenCalledWith("D:\\Left", false);
    expect(mockedApi.scanDirectory).not.toHaveBeenCalledWith("D:\\Right", false);

    useAppStore.getState().setIsDualPane(true);
    expect(mockedApi.scanDirectory).toHaveBeenCalledWith("D:\\Right", false);
  });

  it("persists autoCheckUpdates and differentiates silent vs manual checkForUpdates errors", async () => {
    expect(useAppStore.getState().autoCheckUpdates).toBe(true);

    const preservedFalse = mergePersistedState(
      { autoCheckUpdates: false },
      useAppStore.getState()
    );
    expect(preservedFalse.autoCheckUpdates).toBe(false);

    const sanitizedInvalid = mergePersistedState(
      { autoCheckUpdates: "invalid" },
      useAppStore.getState()
    );
    expect(sanitizedInvalid.autoCheckUpdates).toBe(true);

    mockedApi.checkForUpdate.mockRejectedValueOnce(new Error("offline"));
    await useAppStore.getState().checkForUpdates({ silent: true });
    expect(useAppStore.getState().updateStatus).toBe("idle");
    expect(useAppStore.getState().updateError).toBeNull();

    mockedApi.checkForUpdate.mockRejectedValueOnce(new Error("timeout"));
    await useAppStore.getState().checkForUpdates({ silent: false });
    expect(useAppStore.getState().updateStatus).toBe("error");
    expect(useAppStore.getState().updateError).toBe("timeout");
  });

  it("migrates legacy pane layout, clamps grid ratios, and watches/unwatches revealed or hidden panes", () => {
    const legacySingle = mergePersistedState(
      { isDualPane: false, activePane: "right" },
      useAppStore.getState()
    );
    expect(legacySingle.paneLayout).toBe("single");
    expect(legacySingle.isDualPane).toBe(false);
    expect(legacySingle.activePane).toBe("left");

    const gridMerged = mergePersistedState(
      {
        paneLayout: "grid",
        activePane: "bottomRight",
        verticalSplitRatio: 5,
        tabs: {
          bottomLeft: [
            { id: "bl-1", path: "E:\\Grid", history: ["E:\\Grid"], historyIndex: 0 },
          ],
        },
        activeTabId: { bottomLeft: "bl-1" },
      },
      useAppStore.getState()
    );
    expect(gridMerged.paneLayout).toBe("grid");
    expect(gridMerged.isDualPane).toBe(true);
    expect(gridMerged.activePane).toBe("bottomRight");
    expect(gridMerged.verticalSplitRatio).toBe(0.78);
    expect(gridMerged.tabs.bottomLeft[0].path).toBe("E:\\Grid");
    expect(gridMerged.tabs.bottomRight).toHaveLength(1);

    const blTab = makeTab("E:\\BottomLeft");
    const brTab = makeTab("F:\\BottomRight");
    useAppStore.setState((s) => ({
      paneLayout: "dual-horizontal",
      isDualPane: true,
      tabs: { ...s.tabs, bottomLeft: [blTab], bottomRight: [brTab] },
      activeTabId: { ...s.activeTabId, bottomLeft: blTab.id, bottomRight: brTab.id },
    }));
    vi.clearAllMocks();

    useAppStore.getState().setPaneLayout("grid");
    expect(mockedApi.scanDirectory).toHaveBeenCalledWith("E:\\BottomLeft", false);
    expect(mockedApi.scanDirectory).toHaveBeenCalledWith("F:\\BottomRight", false);

    vi.clearAllMocks();
    useAppStore.getState().setActivePane("bottomRight");
    useAppStore.getState().setPaneLayout("single");
    expect(useAppStore.getState().activePane).toBe("left");
    expect(useAppStore.getState().isDualPane).toBe(false);
    expect(mockedApi.watchDirectory).toHaveBeenCalledWith("right", "");
    expect(mockedApi.watchDirectory).toHaveBeenCalledWith("bottomLeft", "");
    expect(mockedApi.watchDirectory).toHaveBeenCalledWith("bottomRight", "");
  });

  it("supports switching locales and persists valid locale codes across merges", () => {
    useAppStore.getState().setLocale("zh-CN");
    expect(useAppStore.getState().locale).toBe("zh-CN");

    useAppStore.getState().setLocale("ja");
    expect(useAppStore.getState().locale).toBe("ja");

    const base = useAppStore.getState();
    const validMerged = mergePersistedState({ locale: "zh-TW" }, base);
    expect(validMerged.locale).toBe("zh-TW");

    const invalidMerged = mergePersistedState({ locale: "xx" }, base);
    expect(invalidMerged.locale).toBe(base.locale);
  });

  it("remembers per-folder view modes across panes, respects defaultViewMode, and preserves view prefs on default sort change", async () => {
    const photosA = makeTab("D:\\Photos");
    const photosB = makeTab("d:/photos/");
    useAppStore.setState((s) => ({
      tabs: { ...s.tabs, left: [photosA], right: [photosB] },
      activeTabId: { ...s.activeTabId, left: photosA.id, right: photosB.id },
    }));

    useAppStore.getState().setTabViewMode("left", "grid-large");
    expect(useAppStore.getState().getActiveTab("left").viewMode).toBe("grid-large");
    expect(useAppStore.getState().getActiveTab("right").viewMode).toBe("grid-large");
    expect(useAppStore.getState().folderPrefs["d:\\photos"]?.viewMode).toBe("grid-large");

    await useAppStore.getState().navigatePane("left", "D:\\Docs", true);
    expect(useAppStore.getState().getActiveTab("left").viewMode).toBe("details");

    await useAppStore.getState().navigatePane("left", "D:\\Photos", true);
    expect(useAppStore.getState().getActiveTab("left").viewMode).toBe("grid-large");

    useAppStore.getState().setTabSort("left", "size");
    useAppStore.getState().setDefaultSort("size", "desc");
    expect(useAppStore.getState().folderPrefs["d:\\photos"]?.viewMode).toBe("grid-large");
    expect(useAppStore.getState().folderPrefs["d:\\photos"]?.sortField).toBeUndefined();

    useAppStore.getState().setDefaultViewMode("grid-medium");
    expect(useAppStore.getState().defaultViewMode).toBe("grid-medium");
    expect(useAppStore.getState().getActiveTab("left").viewMode).toBe("grid-large");
    await useAppStore.getState().openNewTab("left", "D:\\NewDir", true);
    expect(useAppStore.getState().getActiveTab("left").viewMode).toBe("grid-medium");

    const mergedValid = mergePersistedState(
      {
        defaultViewMode: "grid-large",
        tabs: {
          left: [
            {
              id: "v1",
              path: "D:\\Gallery",
              history: ["D:\\Gallery"],
              historyIndex: 0,
              viewMode: "grid-medium",
            },
          ],
        },
        activeTabId: { left: "v1" },
      },
      useAppStore.getState()
    );
    expect(mergedValid.defaultViewMode).toBe("grid-large");
    expect(mergedValid.tabs.left[0].viewMode).toBe("grid-medium");

    const mergedCorrupt = mergePersistedState(
      {
        defaultViewMode: "tiles",
        tabs: {
          left: [
            {
              id: "v2",
              path: "D:\\Gallery",
              history: ["D:\\Gallery"],
              historyIndex: 0,
              viewMode: "tiles",
            },
          ],
        },
        activeTabId: { left: "v2" },
      },
      useAppStore.getState()
    );
    expect(mergedCorrupt.defaultViewMode).toBe("grid-medium");
    expect(mergedCorrupt.tabs.left[0].viewMode).toBe("details");
  });

  it("records closed tabs LIFO up to 20 items, skips Home, restores original index, and recovers from single-tab close", async () => {
    await useAppStore.getState().openNewTab("left", "D:\\One", true);
    await useAppStore.getState().openNewTab("left", "D:\\Two", true);
    await useAppStore.getState().openNewTab("left", "D:\\Three", true);

    const tabsBefore = useAppStore.getState().tabs.left;
    expect(tabsBefore.map((t) => t.path)).toEqual([
      VIRTUAL_HOME,
      "D:\\One",
      "D:\\Two",
      "D:\\Three",
    ]);

    // Closing Home does not push onto closedTabs
    useAppStore.getState().closeTab("left", tabsBefore[0].id);
    expect(useAppStore.getState().closedTabs.left).toHaveLength(0);

    // Close index 1 ("D:\\Two") then index 1 ("D:\\Three")
    useAppStore.getState().closeTab("left", useAppStore.getState().tabs.left[1].id);
    useAppStore.getState().closeTab("left", useAppStore.getState().tabs.left[1].id);
    expect(useAppStore.getState().closedTabs.left.map((c) => c.path)).toEqual([
      "D:\\Two",
      "D:\\Three",
    ]);

    // Reopen restores LIFO at original index
    expect(await useAppStore.getState().reopenClosedTab("left")).toBe(true);
    expect(useAppStore.getState().getActiveTab("left").path).toBe("D:\\Three");
    expect(await useAppStore.getState().reopenClosedTab("left")).toBe(true);
    expect(useAppStore.getState().tabs.left.map((t) => t.path)).toEqual([
      "D:\\One",
      "D:\\Two",
      "D:\\Three",
    ]);
    expect(await useAppStore.getState().reopenClosedTab("left")).toBe(false);

    // Closing the sole remaining real folder tab falls back to Home AND saves it for Ctrl+Shift+T recovery
    const soloTab = makeTab("D:\\Solo");
    useAppStore.setState((s) => ({
      tabs: { ...s.tabs, left: [soloTab] },
      activeTabId: { ...s.activeTabId, left: soloTab.id },
      closedTabs: { ...s.closedTabs, left: [] },
    }));
    useAppStore.getState().closeTab("left", soloTab.id);
    expect(useAppStore.getState().getActiveTab("left").path).toBe(VIRTUAL_HOME);
    expect(useAppStore.getState().closedTabs.left).toHaveLength(1);
    expect(await useAppStore.getState().reopenClosedTab("left")).toBe(true);
    expect(useAppStore.getState().getActiveTab("left").path).toBe("D:\\Solo");

    // Closing >20 tabs caps stack at 20
    const manyTabs = Array.from({ length: 25 }, (_, i) => makeTab(`D:\\Dir${i}`));
    useAppStore.setState((s) => ({
      tabs: { ...s.tabs, left: manyTabs },
      activeTabId: { ...s.activeTabId, left: manyTabs[0].id },
      closedTabs: { ...s.closedTabs, left: [] },
    }));
    for (let i = manyTabs.length - 1; i >= 1; i--) {
      useAppStore.getState().closeTab("left", manyTabs[i].id);
    }
    expect(useAppStore.getState().closedTabs.left).toHaveLength(20);
    expect(useAppStore.getState().closedTabs.left[0].path).toBe("D:\\Dir20");
    expect(useAppStore.getState().closedTabs.left[19].path).toBe("D:\\Dir1");
  });

  it("preserves non-virtual URI schemes such as archive:// in navigatePane without converting slashes", async () => {
    const uri = "archive://D:/Work/pack.zip!/src";
    mockedApi.scanDirectory.mockResolvedValueOnce({
      path: uri,
      entries: [],
      totalCount: 0,
      totalSize: 0,
    });

    await useAppStore.getState().navigatePane("left", `${uri}/`, true);
    expect(mockedApi.scanDirectory).toHaveBeenCalledWith(uri, false);
    expect(useAppStore.getState().getActiveTab("left").path).toBe(uri);
  });
});
