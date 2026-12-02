import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TYPE_AHEAD_TIMEOUT_MS } from "../lib/typeAhead";
import { VIRTUAL_HOME, type DirectoryListing, type FileEntry } from "../types";

const mockedApi = vi.hoisted(() => ({
  showProperties: vi.fn<(paths: string[]) => Promise<void>>(async () => undefined),
  clipboardCopyText: vi.fn<(text: string) => Promise<void>>(async () => undefined),
  openItem: vi.fn<(path: string) => Promise<void>>(async () => undefined),
  scanDirectory: vi.fn<(path: string, showHidden: boolean) => Promise<DirectoryListing>>(
    async (path) => ({
      path,
      entries: [],
      totalCount: 0,
      totalSize: 0,
    })
  ),
  watchDirectory: vi.fn(async () => undefined),
}));

vi.mock("../lib/tauri", () => ({
  api: mockedApi,
}));

import { makeTab } from "../stores/storeHelpers";
import { useAppStore } from "../stores/useAppStore";
import { useKeyboardShortcuts } from "./useKeyboardShortcuts";

const INITIAL_STATE = useAppStore.getState();

function makeEntry(name: string, isDir = false): FileEntry {
  return {
    name,
    path: `D:\\Work\\${name}`,
    isDir,
    isHidden: false,
    isSystem: false,
    size: isDir ? 0 : 256,
    createdMs: 1_700_000_000_000,
    modifiedMs: 1_700_000_000_000,
    accessedMs: 1_700_000_000_000,
    extension: isDir ? "" : name.split(".").pop() ?? "",
    fileType: isDir ? "Folder" : "File",
    attributes: 0,
    syncStatus: "",
  };
}

function ShortcutHarness({ modalOpen = false }: { modalOpen?: boolean }) {
  useKeyboardShortcuts({
    modalOpen,
    onFocusAddress: vi.fn(),
    onFocusFilter: vi.fn(),
    onRefreshPane: vi.fn(),
    onOpenNewFolder: vi.fn(),
    onRequestPermanentDelete: vi.fn(),
  });
  return null;
}

describe("useKeyboardShortcuts", () => {
  beforeEach(() => {
    useAppStore.setState({ ...INITIAL_STATE, locale: "en" }, true);
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    useAppStore.setState(INITIAL_STATE, true);
    vi.clearAllMocks();
  });

  it("handles Alt+Enter for Properties and Ctrl+Shift+C for Copy Path (including virtual-path guard)", async () => {
    const workTab = makeTab("D:\\Work");
    useAppStore.setState((s) => ({
      activePane: "left",
      tabs: { ...s.tabs, left: [workTab] },
      activeTabId: { ...s.activeTabId, left: workTab.id },
      paneRuntime: {
        ...s.paneRuntime,
        left: {
          ...s.paneRuntime.left,
          selectedPaths: ["D:\\Work\\a.txt", "D:\\Work\\b.txt"],
        },
      },
    }));

    render(<ShortcutHarness />);

    fireEvent.keyDown(window, { key: "Enter", altKey: true });
    await vi.waitFor(() => {
      expect(mockedApi.showProperties).toHaveBeenCalledWith([
        "D:\\Work\\a.txt",
        "D:\\Work\\b.txt",
      ]);
    });

    fireEvent.keyDown(window, { key: "c", ctrlKey: true, shiftKey: true });
    await vi.waitFor(() => {
      expect(mockedApi.clipboardCopyText).toHaveBeenCalledWith(
        "D:\\Work\\a.txt\nD:\\Work\\b.txt"
      );
    });

    // Empty selection falls back to current tab cwd
    vi.clearAllMocks();
    useAppStore.setState((s) => ({
      paneRuntime: {
        ...s.paneRuntime,
        left: { ...s.paneRuntime.left, selectedPaths: [] },
      },
    }));

    fireEvent.keyDown(window, { key: "Enter", altKey: true });
    await vi.waitFor(() => {
      expect(mockedApi.showProperties).toHaveBeenCalledWith(["D:\\Work"]);
    });

    fireEvent.keyDown(window, { key: "c", ctrlKey: true, shiftKey: true });
    await vi.waitFor(() => {
      expect(mockedApi.clipboardCopyText).toHaveBeenCalledWith("D:\\Work");
    });

    // No-op on virtual paths
    vi.clearAllMocks();
    const homeTab = makeTab(VIRTUAL_HOME);
    useAppStore.setState((s) => ({
      tabs: { ...s.tabs, left: [homeTab] },
      activeTabId: { ...s.activeTabId, left: homeTab.id },
    }));
    fireEvent.keyDown(window, { key: "Enter", altKey: true });
    fireEvent.keyDown(window, { key: "c", ctrlKey: true, shiftKey: true });
    expect(mockedApi.showProperties).not.toHaveBeenCalled();
    expect(mockedApi.clipboardCopyText).not.toHaveBeenCalled();
  });

  it("handles Ctrl+Shift+T to reopen closed tabs (even from Home) and Ctrl+Shift+1/2/3 view switching", async () => {
    const dirTab = makeTab("D:\\Photos");
    useAppStore.setState((s) => ({
      activePane: "left",
      tabs: { ...s.tabs, left: [dirTab] },
      activeTabId: { ...s.activeTabId, left: dirTab.id },
    }));

    render(<ShortcutHarness />);

    fireEvent.keyDown(window, { key: "2", code: "Digit2", ctrlKey: true, shiftKey: true });
    expect(useAppStore.getState().getActiveTab("left").viewMode).toBe("grid-medium");

    fireEvent.keyDown(window, { key: "3", code: "Digit3", ctrlKey: true, shiftKey: true });
    expect(useAppStore.getState().getActiveTab("left").viewMode).toBe("grid-large");

    fireEvent.keyDown(window, { key: "1", code: "Digit1", ctrlKey: true, shiftKey: true });
    expect(useAppStore.getState().getActiveTab("left").viewMode).toBe("details");

    // Close sole real tab (falls back to VIRTUAL_HOME) then reopen with Ctrl+Shift+T
    useAppStore.getState().closeTab("left", dirTab.id);
    expect(useAppStore.getState().getActiveTab("left").path).toBe(VIRTUAL_HOME);

    fireEvent.keyDown(window, { key: "t", ctrlKey: true, shiftKey: true });
    await vi.waitFor(() => {
      expect(useAppStore.getState().getActiveTab("left").path).toBe("D:\\Photos");
    });
  });

  it("jumps via ASCII, Chinese Pinyin, and WebView2 Process keys, cycles repeats, and handles Backspace/Space/Escape/timeout", () => {
    vi.useFakeTimers();
    const entries = [
      makeEntry("下载", true),
      makeEntry("alpha.txt"),
      makeEntry("archive.txt"),
      makeEntry("my notes.txt"),
      makeEntry("notes.md"),
    ];
    const workTab = makeTab("D:\\Work");
    useAppStore.setState((s) => ({
      activePane: "left",
      tabs: { ...s.tabs, left: [workTab] },
      activeTabId: { ...s.activeTabId, left: workTab.id },
      paneRuntime: {
        ...s.paneRuntime,
        left: {
          ...s.paneRuntime.left,
          entries,
          selectedPaths: ["D:\\Work\\alpha.txt"],
          focusedPath: "D:\\Work\\alpha.txt",
          anchorPath: "D:\\Work\\alpha.txt",
        },
      },
    }));

    render(<ShortcutHarness />);

    // Type "my notes" (Space mid-query appends space instead of opening preview)
    fireEvent.keyDown(window, { key: "m", code: "KeyM" });
    expect(useAppStore.getState().typeAhead).toEqual({
      paneId: "left",
      query: "m",
      matched: true,
    });
    expect(useAppStore.getState().paneRuntime.left.focusedPath).toBe(
      "D:\\Work\\my notes.txt"
    );

    fireEvent.keyDown(window, { key: "y", code: "KeyY" });
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    expect(useAppStore.getState().previewTarget).toBeNull();
    expect(useAppStore.getState().typeAhead).toEqual({
      paneId: "left",
      query: "my ",
      matched: true,
    });

    // Backspace edits active query rather than navigating up to parent folder
    fireEvent.keyDown(window, { key: "Backspace", code: "Backspace" });
    expect(useAppStore.getState().getActiveTab("left").path).toBe("D:\\Work");
    expect(useAppStore.getState().typeAhead).toEqual({
      paneId: "left",
      query: "my",
      matched: true,
    });

    // Escape clears pill immediately; afterwards Space opens preview again
    fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
    expect(useAppStore.getState().typeAhead).toBeNull();

    fireEvent.keyDown(window, { key: " ", code: "Space" });
    expect(useAppStore.getState().previewTarget?.entry.path).toBe(
      "D:\\Work\\my notes.txt"
    );
    act(() => {
      useAppStore.getState().setPreviewTarget(null);
    });

    // Windows WebView2 IME-active keydown (e.key === "Process", code === "KeyX") jumps to "下载"
    fireEvent.keyDown(window, { key: "Process", code: "KeyX" });
    expect(useAppStore.getState().paneRuntime.left.focusedPath).toBe("D:\\Work\\下载");

    // Repeated same char cycles across "alpha.txt" and "archive.txt"
    act(() => {
      vi.advanceTimersByTime(TYPE_AHEAD_TIMEOUT_MS + 10);
    });
    expect(useAppStore.getState().typeAhead).toBeNull();

    fireEvent.keyDown(window, { key: "a", code: "KeyA" });
    expect(useAppStore.getState().paneRuntime.left.focusedPath).toBe(
      "D:\\Work\\alpha.txt"
    );
    fireEvent.keyDown(window, { key: "a", code: "KeyA" });
    expect(useAppStore.getState().paneRuntime.left.focusedPath).toBe(
      "D:\\Work\\archive.txt"
    );

    // ArrowDown clears active pill while performing normal list navigation
    fireEvent.keyDown(window, { key: "ArrowDown", code: "ArrowDown" });
    expect(useAppStore.getState().typeAhead).toBeNull();
    expect(useAppStore.getState().paneRuntime.left.focusedPath).toBe(
      "D:\\Work\\my notes.txt"
    );

    // Idle Backspace still navigates to parent directory
    fireEvent.keyDown(window, { key: "Backspace", code: "Backspace" });
    expect(mockedApi.scanDirectory).toHaveBeenCalledWith("D:\\", false);
  });

  it("ignores type-ahead on virtual Home, during modalOpen/renamingPath, or inside inputs", () => {
    const workTab = makeTab("D:\\Work");
    useAppStore.setState((s) => ({
      activePane: "left",
      tabs: { ...s.tabs, left: [workTab] },
      activeTabId: { ...s.activeTabId, left: workTab.id },
      paneRuntime: {
        ...s.paneRuntime,
        left: { ...s.paneRuntime.left, entries: [makeEntry("alpha.txt")] },
      },
    }));

    const { rerender } = render(
      <div>
        <input aria-label="test-input" />
        <ShortcutHarness />
      </div>
    );

    const input = document.querySelector("input")!;
    fireEvent.keyDown(input, { key: "a", code: "KeyA" });
    expect(useAppStore.getState().typeAhead).toBeNull();

    act(() => {
      useAppStore.getState().setRenamingPath({ paneId: "left", path: "D:\\Work\\alpha.txt" });
    });
    fireEvent.keyDown(window, { key: "a", code: "KeyA" });
    expect(useAppStore.getState().typeAhead).toBeNull();

    act(() => {
      useAppStore.getState().setRenamingPath(null);
    });
    rerender(
      <div>
        <input aria-label="test-input" />
        <ShortcutHarness modalOpen />
      </div>
    );
    fireEvent.keyDown(window, { key: "a", code: "KeyA" });
    expect(useAppStore.getState().typeAhead).toBeNull();

    rerender(
      <div>
        <input aria-label="test-input" />
        <ShortcutHarness modalOpen={false} />
      </div>
    );
    const homeTab = makeTab(VIRTUAL_HOME);
    act(() => {
      useAppStore.setState((s) => ({
        tabs: { ...s.tabs, left: [homeTab] },
        activeTabId: { ...s.activeTabId, left: homeTab.id },
      }));
    });
    fireEvent.keyDown(window, { key: "a", code: "KeyA" });
    expect(useAppStore.getState().typeAhead).toBeNull();
  });
});
