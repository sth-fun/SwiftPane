import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VIRTUAL_HOME, type DirectoryListing } from "../types";

const mockedApi = vi.hoisted(() => ({
  showProperties: vi.fn<(paths: string[]) => Promise<void>>(async () => undefined),
  clipboardCopyText: vi.fn<(text: string) => Promise<void>>(async () => undefined),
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
});
