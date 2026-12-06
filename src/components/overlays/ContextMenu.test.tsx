import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DirectoryListing, FileEntry } from "../../types";

const mockedApi = vi.hoisted(() => ({
  showProperties: vi.fn<(paths: string[]) => Promise<void>>(async () => undefined),
  openInTerminal: vi.fn<(dir: string, profile?: string) => Promise<void>>(
    async () => undefined
  ),
  clipboardGetFiles: vi.fn(async () => ({
    paths: ["C:\\Clip\\item.txt"],
    isCut: false,
  })),
  copyItems: vi.fn<(sources: string[], destDir: string) => Promise<void>>(
    async () => undefined
  ),
  moveItems: vi.fn<(sources: string[], destDir: string) => Promise<void>>(
    async () => undefined
  ),
  clipboardPasteVirtualFiles: vi.fn(async () => 0),
  clipboardSetFiles: vi.fn(async () => undefined),
  clipboardCopyText: vi.fn(async () => undefined),
  executePluginAction: vi.fn(async () => ({
    exitCode: 0,
    stdout: "",
    stderr: "",
    timedOut: false,
  })),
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

vi.mock("../../lib/tauri", () => ({
  api: mockedApi,
}));

import { useAppStore } from "../../stores/useAppStore";
import { pluginWorkerHost } from "../../plugins/workerHost";
import { ContextMenu } from "./ContextMenu";

const INITIAL_STATE = useAppStore.getState();

function makeEntry(name: string, path: string, isDir: boolean): FileEntry {
  return {
    name,
    path,
    isDir,
    isHidden: false,
    isSystem: false,
    size: isDir ? 0 : 1024,
    createdMs: 0,
    modifiedMs: 0,
    accessedMs: 0,
    extension: isDir ? "" : "7z",
    fileType: isDir ? "Folder" : "Archive",
    attributes: 0,
    syncStatus: "",
  };
}

function assertCleanDividers() {
  const menu = screen.getByRole("menu");
  const kinds = Array.from(menu.children).map((el) =>
    el.getAttribute("role") === "menuitem" ? "item" : "divider"
  );
  expect(kinds.length).toBeGreaterThan(0);
  expect(kinds[0]).toBe("item");
  expect(kinds[kinds.length - 1]).toBe("item");
  for (let i = 1; i < kinds.length; i++) {
    expect(kinds[i] === "divider" && kinds[i - 1] === "divider").toBe(false);
  }
}

function openMenu(
  entries: FileEntry[],
  isBlankArea: boolean,
  cwd = "D:\\Work"
) {
  act(() => {
    useAppStore.setState({
      contextMenu: {
        x: 100,
        y: 120,
        paneId: "left",
        cwd,
        entries,
        isBlankArea,
      },
    });
  });
}

function renderMenu(
  entries: FileEntry[],
  isBlankArea: boolean,
  cwd = "D:\\Work"
) {
  const result = render(
    <ContextMenu
      onRequestNewFolder={vi.fn()}
      onRequestNewFile={vi.fn()}
      onRequestPermanentDelete={vi.fn()}
    />
  );
  openMenu(entries, isBlankArea, cwd);
  return result;
}

describe("ContextMenu", () => {
  beforeEach(() => {
    useAppStore.setState({ ...INITIAL_STATE, locale: "en" }, true);
    vi.clearAllMocks();
  });

  afterEach(() => {
    useAppStore.setState(INITIAL_STATE, true);
    vi.clearAllMocks();
  });

  it("hides folder actions on multi-select and passes all selected paths to Properties", async () => {
    const user = userEvent.setup();
    const fileA = makeEntry("a.7z", "D:\\Work\\a.7z", false);
    const fileB = makeEntry("b.7z", "D:\\Work\\b.7z", false);

    renderMenu([fileA, fileB], false);

    expect(screen.getByRole("menuitem", { name: /^CutCtrl\+X$/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^CopyCtrl\+C$/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Copy Path/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Delete/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Properties/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Show more options/i })).toBeInTheDocument();

    for (const hiddenName of [
      /^OpenEnter$/i,
      /^Open With/i,
      /^Quick Preview/i,
      /^Open in Other Pane/i,
      /^Open in New Tab/i,
      /^Paste/i,
      /^Open in (Terminal|Windows PowerShell)/i,
      /^Pin to Sidebar/i,
      /^New Folder/i,
      /^New Text File/i,
      /^Rename/i,
    ]) {
      expect(screen.queryByRole("menuitem", { name: hiddenName })).not.toBeInTheDocument();
    }

    assertCleanDividers();

    await user.click(screen.getByRole("menuitem", { name: /^Properties/i }));
    expect(mockedApi.showProperties).toHaveBeenCalledWith([
      "D:\\Work\\a.7z",
      "D:\\Work\\b.7z",
    ]);
  });

  it("hides Paste and Open in Terminal on single-file selection and passes file path to Properties", async () => {
    const user = userEvent.setup();
    const file = makeEntry("movie.7z", "D:\\Work\\movie.7z", false);

    renderMenu([file], false);

    expect(screen.getByRole("menuitem", { name: /^OpenEnter$/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Open With/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Quick Preview/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Rename/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Properties/i })).toBeInTheDocument();

    for (const hiddenName of [
      /^Paste/i,
      /^Open in (Terminal|Windows PowerShell)/i,
      /^Open in Other Pane/i,
      /^Open in New Tab/i,
      /^Pin to Sidebar/i,
      /^New Folder/i,
      /^New Text File/i,
    ]) {
      expect(screen.queryByRole("menuitem", { name: hiddenName })).not.toBeInTheDocument();
    }

    assertCleanDividers();

    await user.click(screen.getByRole("menuitem", { name: /^Properties/i }));
    expect(mockedApi.showProperties).toHaveBeenCalledWith(["D:\\Work\\movie.7z"]);
  });

  it("shows Paste, Open in Terminal, Pin, and Properties targeting the selected folder", async () => {
    const user = userEvent.setup();
    const dir = makeEntry("SubFolder", "D:\\Work\\SubFolder", true);

    renderMenu([dir], false);

    expect(screen.getByRole("menuitem", { name: /^OpenEnter$/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Open in Other Pane/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Open in New Tab/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Paste/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Open in Windows PowerShell$/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Pin to Sidebar/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Rename/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Properties/i })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /^Open With/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /^Quick Preview/i })).not.toBeInTheDocument();

    assertCleanDividers();

    await user.click(screen.getByRole("menuitem", { name: /^Paste/i }));
    await vi.waitFor(() => {
      expect(mockedApi.copyItems).toHaveBeenCalledWith(
        ["C:\\Clip\\item.txt"],
        "D:\\Work\\SubFolder"
      );
    });

    openMenu([dir], false);
    await user.click(screen.getByRole("menuitem", { name: /^Open in Windows PowerShell$/i }));
    expect(mockedApi.openInTerminal).toHaveBeenCalledWith(
      "D:\\Work\\SubFolder",
      "powershell"
    );

    openMenu([dir], false);
    await user.click(screen.getByRole("menuitem", { name: /^Properties/i }));
    expect(mockedApi.showProperties).toHaveBeenCalledWith(["D:\\Work\\SubFolder"]);
  });

  it("shows Paste, Open in Terminal, New Folder/File, and Properties targeting cwd on blank area", async () => {
    const user = userEvent.setup();

    renderMenu([], true, "D:\\Workspace");

    expect(screen.getByRole("menuitem", { name: /^Paste/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Copy Path/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Open in Windows PowerShell$/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^New Folder/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^New Text File/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Properties/i })).toBeInTheDocument();

    for (const hiddenName of [
      /^OpenEnter$/i,
      /^Cut/i,
      /^CopyCtrl/i,
      /^Rename/i,
      /^Delete/i,
      /^Pin to Sidebar/i,
    ]) {
      expect(screen.queryByRole("menuitem", { name: hiddenName })).not.toBeInTheDocument();
    }

    assertCleanDividers();

    await user.click(screen.getByRole("menuitem", { name: /^Paste/i }));
    await vi.waitFor(() => {
      expect(mockedApi.copyItems).toHaveBeenCalledWith(
        ["C:\\Clip\\item.txt"],
        "D:\\Workspace"
      );
    });

    openMenu([], true, "D:\\Workspace");
    await user.click(screen.getByRole("menuitem", { name: /^Open in Windows PowerShell$/i }));
    expect(mockedApi.openInTerminal).toHaveBeenCalledWith(
      "D:\\Workspace",
      "powershell"
    );

    openMenu([], true, "D:\\Workspace");
    await user.click(screen.getByRole("menuitem", { name: /^Properties/i }));
    expect(mockedApi.showProperties).toHaveBeenCalledWith(["D:\\Workspace"]);
  });

  it("renders grouped plugin submenu and dispatches executePluginAction on submenu click", async () => {
    const user = userEvent.setup();
    const archive = makeEntry("pkg.zip", "D:\\Work\\pkg.zip", false);
    archive.extension = "zip";

    useAppStore.setState({
      pluginsOverview: {
        safeMode: false,
        pluginsDir: "C:\\AppData\\SwiftPane\\plugins",
        plugins: [
          {
            id: "com.example.archiver",
            name: "Archive Tools",
            version: "1.0.0",
            description: "",
            maintainer: "",
            kind: "declarative",
            source: "user",
            status: "active",
            enabled: true,
            permissions: ["ui:action", "process:exec"],
            settings: {},
            error: null,
            contributes: {
              themes: [],
              settings: [],
              actions: [
                {
                  id: "extract-auto",
                  title: "Smart Extract",
                  locations: ["contextMenu"],
                  group: "Archive Tools",
                  when: { selection: "multi", extensions: ["zip"] },
                  command: { program: "archiver.exe", args: ["bx"], detached: true },
                },
                {
                  id: "compress-zip",
                  title: "Compress to .zip",
                  locations: ["contextMenu"],
                  group: "Archive Tools",
                  when: { selection: "multi" },
                  command: { program: "archiver.exe", args: ["c"], detached: true },
                },
              ],
            },
          },
        ],
      },
    });

    renderMenu([archive], false, "D:\\Work");
    assertCleanDividers();

    const trigger = screen.getByRole("menuitem", { name: "Archive Tools" });
    await user.click(trigger);

    const submenu = await screen.findByRole("menu", { name: "Archive Tools" });
    expect(submenu).toBeInTheDocument();

    await user.click(screen.getByRole("menuitem", { name: "Smart Extract" }));
    await vi.waitFor(() => {
      expect(mockedApi.executePluginAction).toHaveBeenCalledWith(
        "com.example.archiver",
        "extract-auto",
        {
          cwd: "D:\\Work",
          paths: ["D:\\Work\\pkg.zip"],
          isBlankArea: false,
        }
      );
    });
  });

  it("respects custom contextMenuItems ordering, hidden items, and hiddenContextMenuPlugins", () => {
    const file = makeEntry("note.txt", "D:\\Work\\note.txt", false);

    useAppStore.setState({
      contextMenuItems: [
        "separator",
        "plugin:com.user.vscode",
        "separator",
        "separator",
        "properties",
        "copy",
        "separator",
      ],
      hiddenContextMenuPlugins: ["com.example.hidden"],
      pluginsOverview: {
        safeMode: false,
        pluginsDir: "C:\\AppData\\SwiftPane\\plugins",
        plugins: [
          {
            id: "com.user.vscode",
            name: "VS Code",
            version: "1.0.0",
            description: "",
            maintainer: "",
            kind: "declarative",
            source: "user",
            status: "active",
            enabled: true,
            permissions: ["ui:action", "process:exec"],
            settings: {},
            error: null,
            contributes: {
              themes: [],
              settings: [],
              actions: [
                {
                  id: "open",
                  title: "Open in VS Code",
                  locations: ["contextMenu"],
                  when: { selection: "multi" },
                  command: { program: "code", args: ["${paths}"], detached: true },
                },
              ],
            },
          },
          {
            id: "com.example.hidden",
            name: "Hidden Tool",
            version: "1.0.0",
            description: "",
            maintainer: "",
            kind: "declarative",
            source: "user",
            status: "active",
            enabled: true,
            permissions: ["ui:action", "process:exec"],
            settings: {},
            error: null,
            contributes: {
              themes: [],
              settings: [],
              actions: [
                {
                  id: "hide-me",
                  title: "Hidden Action",
                  locations: ["contextMenu"],
                  when: { selection: "multi" },
                  command: { program: "tool.exe", args: ["${paths}"], detached: true },
                },
              ],
            },
          },
          {
            id: "com.example.extra",
            name: "Extra Tool",
            version: "1.0.0",
            description: "",
            maintainer: "",
            kind: "declarative",
            source: "user",
            status: "active",
            enabled: true,
            permissions: ["ui:action", "process:exec"],
            settings: {},
            error: null,
            contributes: {
              themes: [],
              settings: [],
              actions: [
                {
                  id: "run",
                  title: "Extra Action",
                  locations: ["contextMenu"],
                  when: { selection: "multi" },
                  command: { program: "tool.exe", args: ["${paths}"], detached: true },
                },
              ],
            },
          },
        ],
      },
    });

    renderMenu([file], false, "D:\\Work");
    assertCleanDividers();

    const menuItems = screen.getAllByRole("menuitem");
    expect(menuItems.map((el) => el.textContent)).toEqual([
      "Open in VS Code",
      "Extra Action",
      "PropertiesAlt+Enter",
      "CopyCtrl+C",
    ]);
    expect(screen.queryByRole("menuitem", { name: "Hidden Action" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /^OpenEnter$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /^Delete/i })).not.toBeInTheDocument();
  });

  it("renders dynamic submenu with optional loading placeholder vs no loading placeholder, plus static group & timeout", async () => {
    const user = userEvent.setup();
    const file = makeEntry("note.txt", "D:\\Work\\note.txt", false);

    let resolveWithLoading!: (items: Array<{ kind: "item"; id: string; title: string; payload?: unknown } | { kind: "divider" }>) => void;
    let resolveNoLoading!: (items: Array<{ kind: "item"; id: string; title: string }>) => void;
    let rejectTimeout!: (err: Error) => void;

    const invokeSubmenuSpy = vi
      .spyOn(pluginWorkerHost, "invokeSubmenu")
      .mockImplementation((_plugin, actionId) => {
        if (actionId === "dyn-loading") {
          return new Promise((resolve) => {
            resolveWithLoading = resolve;
          });
        }
        if (actionId === "dyn-silent") {
          return new Promise((resolve) => {
            resolveNoLoading = resolve;
          });
        }
        return new Promise((_resolve, reject) => {
          rejectTimeout = reject;
        });
      });

    const invokeActionSpy = vi
      .spyOn(pluginWorkerHost, "invokeAction")
      .mockResolvedValue({ message: "OK", refresh: false });

    useAppStore.setState({
      contextMenuItems: ["plugin:com.example.sub", "plugin:com.example.bandizip"],
      pluginsOverview: {
        safeMode: false,
        pluginsDir: "C:\\Plugins",
        plugins: [
          {
            id: "com.example.sub",
            name: "Dynamic Submenu Demo",
            version: "1.0.0",
            description: "",
            maintainer: "",
            kind: "script",
            source: "user",
            status: "active",
            enabled: true,
            permissions: ["ui:action"],
            settings: {},
            error: null,
            contributes: {
              themes: [],
              settings: [],
              actions: [
                {
                  id: "dyn-loading",
                  title: "Branches",
                  locations: ["contextMenu"],
                  submenu: { dynamic: true, loadingLabel: "Loading branches...", timeoutMs: 1200 },
                },
                {
                  id: "dyn-silent",
                  title: "Quick Switch",
                  locations: ["contextMenu"],
                  submenu: { dynamic: true },
                },
                {
                  id: "dyn-timeout",
                  title: "Remote Shares",
                  locations: ["contextMenu"],
                  submenu: { dynamic: true, loadingLabel: "Connecting..." },
                },
              ],
            },
          },
          {
            id: "com.example.bandizip",
            name: "Bandizip",
            version: "1.0.0",
            description: "",
            maintainer: "",
            kind: "declarative",
            source: "user",
            status: "active",
            enabled: true,
            permissions: ["ui:action", "process:exec"],
            settings: {},
            error: null,
            contributes: {
              themes: [],
              settings: [],
              actions: [
                {
                  id: "extract-here",
                  title: "Extract Here",
                  locations: ["contextMenu"],
                  group: "Bandizip",
                  command: { program: "bz.exe", args: ["x", "${path}"] },
                },
              ],
            },
          },
        ],
      },
    });

    renderMenu([file], false, "D:\\Work");

    // Level-1 menu opens immediately with zero invokeSubmenu calls
    expect(invokeSubmenuSpy).not.toHaveBeenCalled();

    // 1) Dynamic submenu WITH loadingLabel shows placeholder immediately, then items
    await user.hover(screen.getByRole("menuitem", { name: "Branches" }));
    expect(screen.getByRole("menuitem", { name: "Loading branches..." })).toBeDisabled();

    await act(async () => {
      resolveWithLoading([
        { kind: "item", id: "main", title: "main", payload: { ref: "main" } },
        { kind: "divider" },
        { kind: "item", id: "dev", title: "dev", payload: { ref: "dev" } },
      ]);
    });

    const devItem = screen.getByRole("menuitem", { name: "dev" });
    expect(devItem).toBeInTheDocument();

    // 2) Hovering static group ("Bandizip") opens immediately without invokeSubmenu
    await user.hover(screen.getByRole("menuitem", { name: "Bandizip" }));
    expect(screen.getByRole("menuitem", { name: "Extract Here" })).toBeInTheDocument();
    expect(invokeSubmenuSpy).toHaveBeenCalledTimes(1);

    // 3) Dynamic submenu WITHOUT loadingLabel shows NO loading placeholder while pending
    await user.hover(screen.getByRole("menuitem", { name: "Quick Switch" }));
    expect(screen.getAllByRole("menu")).toHaveLength(1);

    await act(async () => {
      resolveNoLoading([{ kind: "item", id: "fast-1", title: "Fast Item 1" }]);
    });
    expect(screen.getAllByRole("menu")).toHaveLength(2);
    expect(screen.getByRole("menuitem", { name: "Fast Item 1" })).toBeInTheDocument();

    // 4) Dynamic submenu timeout renders localized timeout fallback
    await user.hover(screen.getByRole("menuitem", { name: "Remote Shares" }));
    expect(screen.getByRole("menuitem", { name: "Connecting..." })).toBeDisabled();
    await act(async () => {
      rejectTimeout(new Error("Plugin 'com.example.sub' timed out after 1000ms"));
    });
    expect(screen.getByRole("menuitem", { name: "Menu timed out" })).toBeDisabled();

    // 5) Re-hovering cached "Branches" uses cached items and clicking passes submenuItemId + payload
    await user.hover(screen.getByRole("menuitem", { name: "Branches" }));
    expect(invokeSubmenuSpy).toHaveBeenCalledTimes(3);
    await user.click(screen.getByRole("menuitem", { name: "dev" }));
    expect(invokeActionSpy).toHaveBeenCalledWith(
      expect.objectContaining({ id: "com.example.sub" }),
      "dyn-loading",
      expect.objectContaining({
        submenuItemId: "dev",
        payload: { ref: "dev" },
      })
    );
  });

  it("normalizes dynamic submenu dividers and handles divider-only responses as empty", async () => {
    const user = userEvent.setup();
    const file = makeEntry("note.txt", "D:\\Work\\note.txt", false);

    vi.spyOn(pluginWorkerHost, "invokeSubmenu").mockImplementation(
      async (_plugin, actionId) => {
        if (actionId === "div-only") {
          return [{ kind: "divider" }, { kind: "divider" }];
        }
        return [
          { kind: "divider" },
          { kind: "item", id: "dup", title: "Alpha" },
          { kind: "divider" },
          { kind: "divider" },
          { kind: "item", id: "dup", title: "Beta" },
          { kind: "divider" },
        ];
      }
    );

    useAppStore.setState({
      contextMenuItems: ["plugin:com.example.div"],
      pluginsOverview: {
        safeMode: false,
        pluginsDir: "C:\\Plugins",
        plugins: [
          {
            id: "com.example.div",
            name: "Divider Demo",
            version: "1.0.0",
            description: "",
            maintainer: "",
            kind: "script",
            source: "user",
            status: "active",
            enabled: true,
            permissions: ["ui:action"],
            settings: {},
            error: null,
            contributes: {
              themes: [],
              settings: [],
              actions: [
                {
                  id: "div-only",
                  title: "Empty Divider Menu",
                  locations: ["contextMenu"],
                  submenu: { dynamic: true },
                },
                {
                  id: "div-dup",
                  title: "Normalized Menu",
                  locations: ["contextMenu"],
                  submenu: { dynamic: true },
                },
              ],
            },
          },
        ],
      },
    });

    renderMenu([file], false, "D:\\Work");

    await user.hover(screen.getByRole("menuitem", { name: "Empty Divider Menu" }));
    expect(screen.getByRole("menuitem", { name: "No actions available" })).toBeDisabled();

    await user.hover(screen.getByRole("menuitem", { name: "Normalized Menu" }));
    const menus = screen.getAllByRole("menu");
    const submenu = menus[1];
    const childKinds = Array.from(submenu.children).map((el) =>
      el.getAttribute("role") === "menuitem" ? el.textContent : "divider"
    );
    expect(childKinds).toEqual(["Alpha", "divider", "Beta"]);
  });
});
