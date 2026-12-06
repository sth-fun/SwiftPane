import { describe, expect, it } from "vitest";
import {
  collectMatchingContextActions,
  collectMatchingToolbarActions,
  getActiveContextMenuPlugins,
  getActivePluginColumns,
  getActiveSearchProviders,
  getMatchingPluginPreviewer,
  groupContextMenuActions,
  matchesPluginWhen,
  resolvePluginIconUrl,
  resolvePluginMessage,
  resolvePluginText,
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

  it("resolves %key% plugin localization across exact, prefix, and English fallbacks", () => {
    const i18n = {
      en: {
        name: "VS Code",
        "action.open": "Open in VS Code",
        greeting: "Hello {user}",
      },
      zh: {
        "action.open": "使用 VS Code 打开",
      },
      "zh-cn": {
        name: "VS Code 中文",
        "action.open": "在 VS Code 中打开",
      },
    };
    const plugin = {
      id: "com.user.vscode",
      name: "%name%",
      version: "1.0.0",
      description: "%missing.key%",
      maintainer: "",
      kind: "declarative" as const,
      source: "user" as const,
      status: "active" as const,
      enabled: true,
      permissions: ["ui:action", "process:exec"],
      settings: {},
      i18n,
      error: null,
      contributes: {
        actions: [
          {
            id: "open",
            title: "%action.open%",
            locations: ["contextMenu"],
            group: "%action.open%",
            when: { selection: "multi" },
            command: { program: "code", args: ["${paths}"], detached: true },
          },
        ],
        themes: [],
        settings: [],
      },
    };
    const overview: PluginsOverview = {
      safeMode: false,
      pluginsDir: "C:\\Plugins",
      plugins: [plugin],
    };

    expect(resolvePluginText(plugin, "%name%", "zh-CN")).toBe("VS Code 中文");
    expect(resolvePluginText(plugin, "%action.open%", "zh-TW")).toBe("使用 VS Code 打开");
    expect(resolvePluginText(plugin, "%action.open%", "fr")).toBe("Open in VS Code");
    expect(resolvePluginText(plugin, "%missing.key%", "zh-CN")).toBe("%missing.key%");
    expect(resolvePluginText(plugin, "Literal Title", "zh-CN")).toBe("Literal Title");
    expect(resolvePluginMessage(i18n, "en", "greeting", { user: "Alex" })).toBe(
      "Hello Alex"
    );

    const actionsZh = collectMatchingContextActions(
      overview,
      { isBlankArea: false, entries: [makeEntry("a.ts")], cwd: "D:\\Work" },
      undefined,
      "zh-CN"
    );
    expect(actionsZh).toHaveLength(1);
    expect(actionsZh[0].pluginName).toBe("VS Code 中文");
    expect(actionsZh[0].action.title).toBe("在 VS Code 中打开");
    expect(actionsZh[0].action.group).toBe("在 VS Code 中打开");
  });

  it("collects and localizes script dynamic submenus for context menu while skipping toolbar", () => {
    const overview: PluginsOverview = {
      safeMode: false,
      pluginsDir: "C:\\Plugins",
      plugins: [
        {
          id: "com.example.dyn",
          name: "Dynamic Submenu Plugin",
          version: "1.0.0",
          description: "",
          maintainer: "Example",
          kind: "script",
          source: "user",
          status: "idle",
          enabled: true,
          permissions: ["ui:action"],
          settings: {},
          i18n: {
            en: { loading: "Loading items..." },
            "zh-cn": { loading: "正在加载..." },
          },
          error: null,
          contributes: {
            themes: [],
            settings: [],
            actions: [
              {
                id: "with-loading",
                title: "Branches",
                locations: ["contextMenu", "toolbar"],
                submenu: {
                  dynamic: true,
                  loadingLabel: "%loading%",
                  timeoutMs: 1200,
                },
              },
              {
                id: "no-loading",
                title: "Fast Menu",
                locations: ["contextMenu"],
                submenu: {
                  dynamic: true,
                  loadingLabel: "   ",
                },
              },
            ],
          },
        },
      ],
    };

    const toolbar = collectMatchingToolbarActions(overview, {
      isBlankArea: true,
      entries: [],
      cwd: "D:\\Work",
    });
    expect(toolbar).toHaveLength(0);

    const matched = collectMatchingContextActions(
      overview,
      { isBlankArea: true, entries: [], cwd: "D:\\Work" },
      undefined,
      "zh-CN"
    );
    const entries = groupContextMenuActions(matched);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      kind: "dynamic-submenu",
      key: "com.example.dyn:with-loading",
      label: "Branches",
      loadingLabel: "正在加载...",
      timeoutMs: 1200,
    });
    expect(entries[1]).toMatchObject({
      kind: "dynamic-submenu",
      key: "com.example.dyn:no-loading",
      label: "Fast Menu",
      loadingLabel: null,
      timeoutMs: null,
    });
  });

  it("filters active context menu plugins consistently across safe mode, errors, and tripped workers", () => {
    const overview: PluginsOverview = {
      safeMode: false,
      pluginsDir: "C:\\Plugins",
      plugins: [
        {
          id: "com.example.ok",
          name: "OK",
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
                title: "Run",
                locations: ["contextMenu"],
                command: { program: "tool.exe", args: [] },
              },
            ],
          },
        },
        {
          id: "com.example.tripped",
          name: "Tripped",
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
              { id: "run", title: "Run", locations: ["contextMenu"] },
            ],
          },
        },
        {
          id: "com.example.toolbar-only",
          name: "Toolbar Only",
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
            actions: [{ id: "btn", title: "Btn", locations: ["toolbar"] }],
          },
        },
      ],
    };

    expect(
      getActiveContextMenuPlugins(overview, new Set(["com.example.tripped"])).map(
        (p) => p.id
      )
    ).toEqual(["com.example.ok"]);
    expect(
      getActiveContextMenuPlugins({ ...overview, safeMode: true })
    ).toEqual([]);
  });
});
