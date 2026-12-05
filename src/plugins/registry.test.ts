import { describe, expect, it } from "vitest";
import {
  collectMatchingContextActions,
  collectMatchingToolbarActions,
  getActivePluginColumns,
  getActiveSearchProviders,
  getMatchingPluginPreviewer,
  groupContextMenuActions,
  matchesPluginWhen,
  resolvePluginIconUrl,
} from "./registry";
import type { PluginsOverview } from "./types";
import type { FileEntry } from "../types";

function makeEntry(name: string, isDir = false): FileEntry {
  return {
    name,
    path: `D:\\Work\\${name}`,
    isDir,
    isHidden: false,
    isSystem: false,
    size: isDir ? 0 : 1024,
    createdMs: 0,
    modifiedMs: 0,
    accessedMs: 0,
    extension: isDir ? "" : name.split(".").pop() ?? "",
    fileType: isDir ? "Folder" : "File",
    attributes: 0,
    syncStatus: "",
  };
}

describe("plugin registry matching", () => {
  it("evaluates selection, extension, and scheme clauses accurately", () => {
    const fileEntry = makeEntry("archive.zip", false);
    const dirEntry = makeEntry("src", true);

    expect(
      matchesPluginWhen(
        { selection: "singleFile", extensions: [".zip", "7z"], schemes: ["file"] },
        { isBlankArea: false, entries: [fileEntry], cwd: "D:\\Work" }
      )
    ).toBe(true);

    expect(
      matchesPluginWhen(
        { selection: "singleFile", extensions: ["zip"] },
        { isBlankArea: false, entries: [dirEntry], cwd: "D:\\Work" }
      )
    ).toBe(false);

    expect(
      matchesPluginWhen(
        { selection: "none" },
        { isBlankArea: true, entries: [], cwd: "D:\\Work" }
      )
    ).toBe(true);

    expect(
      matchesPluginWhen(
        { selection: "singleFolder" },
        { isBlankArea: false, entries: [dirEntry], cwd: "D:\\Work" }
      )
    ).toBe(true);

    expect(
      matchesPluginWhen(
        { schemes: ["sftp"] },
        { isBlankArea: false, entries: [fileEntry], cwd: "D:\\Work" }
      )
    ).toBe(false);
  });

  it("collects enabled contextMenu actions and skips disabled, errored, or safe-mode plugins", () => {
    const overview: PluginsOverview = {
      safeMode: false,
      pluginsDir: "C:\\AppData\\SwiftPane\\plugins",
      plugins: [
        {
          id: "com.example.tools",
          name: "Dev Tools",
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
                id: "extract",
                title: "Extract Here",
                locations: ["contextMenu"],
                when: { selection: "singleFile", extensions: ["zip"] },
                command: { program: "7z", args: ["x", "${path}"] },
              },
              {
                id: "toolbar-only",
                title: "Toolbar Only",
                locations: ["toolbar"],
                command: { program: "code", args: ["${path}"] },
              },
            ],
          },
        },
        {
          id: "com.example.disabled",
          name: "Disabled Plugin",
          version: "1.0.0",
          description: "",
          maintainer: "",
          kind: "declarative",
          source: "user",
          status: "disabled",
          enabled: false,
          permissions: ["process:exec"],
          settings: {},
          error: null,
          contributes: {
            themes: [],
            settings: [],
            actions: [
              {
                id: "nope",
                title: "Should Not Appear",
                locations: ["contextMenu"],
                command: { program: "cmd", args: [] },
              },
            ],
          },
        },
      ],
    };

    const actions = collectMatchingContextActions(overview, {
      isBlankArea: false,
      entries: [makeEntry("demo.zip", false)],
      cwd: "D:\\Work",
    });
    expect(actions).toHaveLength(1);
    expect(actions[0].key).toBe("com.example.tools:extract");

    expect(
      collectMatchingContextActions(
        { ...overview, safeMode: true },
        { isBlankArea: false, entries: [makeEntry("demo.zip", false)], cwd: "D:\\Work" }
      )
    ).toEqual([]);
  });

  it("groups context menu actions by plugin group while keeping ungrouped items flat", () => {
    const overview: PluginsOverview = {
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
                command: { program: "archiver.exe", args: ["bx", "${paths}"], detached: true },
              },
              {
                id: "compress-zip",
                title: "Compress to .zip",
                locations: ["contextMenu"],
                group: "Archive Tools",
                command: { program: "archiver.exe", args: ["c", "${stem}.zip", "${paths}"], detached: true },
              },
              {
                id: "flat-item",
                title: "Flat Tool",
                locations: ["contextMenu"],
                command: { program: "tool.exe", args: ["${path}"] },
              },
            ],
          },
        },
      ],
    };

    const actions = collectMatchingContextActions(overview, {
      isBlankArea: false,
      entries: [makeEntry("demo.zip", false)],
      cwd: "D:\\Work",
    });
    const grouped = groupContextMenuActions(actions);
    expect(grouped).toHaveLength(2);
    expect(grouped[0].kind).toBe("group");
    if (grouped[0].kind === "group") {
      expect(grouped[0].label).toBe("Archive Tools");
      expect(grouped[0].items.map((i) => i.action.id)).toEqual([
        "extract-auto",
        "compress-zip",
      ]);
    }
    expect(grouped[1].kind).toBe("action");
  });

  it("matches script previewers by extension & priority, resolves active columns, and includes script actions without command", () => {
    const overview: PluginsOverview = {
      safeMode: false,
      pluginsDir: "C:\\AppData\\SwiftPane\\plugins",
      plugins: [
        {
          id: "com.example.inspector",
          name: "Script Inspector",
          version: "1.0.0",
          description: "",
          maintainer: "Example",
          kind: "script",
          source: "user",
          status: "idle",
          enabled: true,
          permissions: ["ui:action", "ui:preview", "ui:column"],
          settings: {},
          error: null,
          contributes: {
            themes: [],
            settings: [],
            actions: [
              {
                id: "analyze",
                title: "Analyze Script",
                locations: ["contextMenu"],
                when: { selection: "singleFile" },
              },
            ],
            previewers: [
              { id: "low", title: "Generic Text", extensions: ["csv"], priority: 1 },
              { id: "high", title: "CSV Table", extensions: [".csv", "tsv"], priority: 10 },
            ],
            columns: [
              { id: "lines", label: "Lines", defaultWidth: 80, align: "right" },
            ],
          },
        },
      ],
    };

    const csvEntry = makeEntry("report.csv", false);
    const matched = getMatchingPluginPreviewer(overview, csvEntry);
    expect(matched?.previewer.id).toBe("high");

    // Directories never trigger file previewers
    expect(getMatchingPluginPreviewer(overview, makeEntry("folder", true))).toBeNull();

    // Tripped plugins are excluded
    const tripped = new Set(["com.example.inspector"]);
    expect(getMatchingPluginPreviewer(overview, csvEntry, tripped)).toBeNull();
    expect(getActivePluginColumns(overview, tripped)).toEqual([]);

    const cols = getActivePluginColumns(overview);
    expect(cols).toHaveLength(1);
    expect(cols[0].fullKey).toBe("plugin:com.example.inspector:lines");

    const scriptActions = collectMatchingContextActions(overview, {
      isBlankArea: false,
      entries: [csvEntry],
      cwd: "D:\\Work",
    });
    expect(scriptActions.map((a) => a.action.id)).toEqual(["analyze"]);

    const toolbarOverview: PluginsOverview = {
      ...overview,
      plugins: [
        {
          ...overview.plugins[0],
          contributes: {
            ...overview.plugins[0].contributes,
            actions: [
              {
                id: "ctx-only",
                title: "Context Only",
                locations: [],
              },
              {
                id: "tb-action",
                title: "Toolbar Action",
                locations: ["contextMenu", "toolbar"],
                when: { selection: "singleFile" },
              },
            ],
          },
        },
      ],
    };
    const tbActions = collectMatchingToolbarActions(toolbarOverview, {
      isBlankArea: false,
      entries: [csvEntry],
      cwd: "D:\\Work",
    });
    expect(tbActions.map((a) => a.action.id)).toEqual(["tb-action"]);
  });

  it("resolves plugin icon pack URLs by folder name, extension, and defaults", () => {
    const pack = {
      id: "vivid",
      label: "Vivid",
      extensions: { rs: "data:image/svg+xml;charset=utf-8,rust" },
      folders: { src: "data:image/svg+xml;charset=utf-8,folder-src" },
      defaultFile: "data:image/svg+xml;charset=utf-8,file",
      defaultFolder: "data:image/svg+xml;charset=utf-8,folder",
    };

    expect(
      resolvePluginIconUrl(pack, { name: "src", isDir: true, extension: "" })
    ).toBe("data:image/svg+xml;charset=utf-8,folder-src");
    expect(
      resolvePluginIconUrl(pack, { name: "docs", isDir: true, extension: "" })
    ).toBe("data:image/svg+xml;charset=utf-8,folder");
    expect(
      resolvePluginIconUrl(pack, { name: "main.rs", isDir: false, extension: "RS" })
    ).toBe("data:image/svg+xml;charset=utf-8,rust");
    expect(
      resolvePluginIconUrl(pack, { name: "README.txt", isDir: false, extension: "txt" })
    ).toBe("data:image/svg+xml;charset=utf-8,file");
    expect(
      resolvePluginIconUrl(null, { name: "main.rs", isDir: false, extension: "rs" })
    ).toBeNull();
  });

  it("collects search providers from active non-tripped script plugins", () => {
    const overview: PluginsOverview = {
      safeMode: false,
      pluginsDir: "C:\\Plugins",
      plugins: [
        {
          id: "com.example.search",
          name: "Quick Finder",
          version: "1.0.0",
          description: "",
          maintainer: "",
          kind: "script",
          source: "user",
          status: "idle",
          enabled: true,
          permissions: ["ui:search"],
          settings: {},
          error: null,
          contributes: {
            actions: [],
            themes: [],
            settings: [],
            searchProviders: [
              { id: "deep", label: "Deep Search", placeholder: "Find..." },
            ],
          },
        },
      ],
    };

    expect(getActiveSearchProviders(overview)).toHaveLength(1);
    expect(getActiveSearchProviders(overview)[0].key).toBe("com.example.search:deep");
    expect(
      getActiveSearchProviders(overview, new Set(["com.example.search"]))
    ).toEqual([]);
    expect(getActiveSearchProviders({ ...overview, safeMode: true })).toEqual([]);
  });
});
