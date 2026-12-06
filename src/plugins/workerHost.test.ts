import { describe, expect, it, vi } from "vitest";
import {
  PluginWorkerHost,
  buildWorkerBootstrapScript,
  type WorkerLike,
} from "./workerHost";
import type { PluginRecord, PluginsOverview } from "./types";
import type { FileEntry } from "../types";

function makeScriptPlugin(id = "com.example.worker"): PluginRecord {
  return {
    id,
    name: "Worker Plugin",
    version: "1.0.0",
    description: "",
    maintainer: "Test",
    kind: "script",
    source: "user",
    status: "idle",
    enabled: true,
    permissions: ["ui:action", "ui:preview", "ui:column", "fs:read"],
    settings: { delimiter: "," },
    error: null,
    contributes: {
      actions: [{ id: "run", title: "Run", locations: ["contextMenu"] }],
      themes: [],
      settings: [],
      previewers: [{ id: "csv", title: "CSV", extensions: ["csv"], priority: 5 }],
      columns: [{ id: "rows", label: "Rows", defaultWidth: 90, align: "right" }],
    },
  };
}

function makeEntry(name: string): FileEntry {
  return {
    name,
    path: `D:\\Work\\${name}`,
    isDir: false,
    isHidden: false,
    isSystem: false,
    size: 64,
    createdMs: 0,
    modifiedMs: 123,
    accessedMs: 0,
    extension: "csv",
    fileType: "CSV File",
    attributes: 0,
    syncStatus: "",
  };
}

describe("PluginWorkerHost", () => {
  it("lazily spawns worker, handles host RPC calls, and resolves columns & previews", async () => {
    const fetchScript = vi.fn(async () => "/* source */");
    const fsReadText = vi.fn(async () => ({
      content: "a,b\n1,2\n",
      truncated: false,
      size: 8,
    }));

    const workers: WorkerLike[] = [];
    const host = new PluginWorkerHost({
      fetchScript,
      fsReadText,
      createWorker: () => {
        const w: WorkerLike = {
          onmessage: null,
          onerror: null,
          terminate: vi.fn(),
          postMessage(msg: unknown) {
            const payload = msg as Record<string, unknown>;
            if (payload.type === "invoke-preview") {
              // Simulate worker asking host for fs.readText, then answering preview
              queueMicrotask(() => {
                w.onmessage?.({
                  data: {
                    type: "rpc-req",
                    id: 77,
                    method: "fs.readText",
                    params: { path: "D:\\Work\\data.csv", maxBytes: 1024 },
                  },
                });
              });
              setTimeout(() => {
                w.onmessage?.({
                  data: {
                    type: "call-res",
                    id: payload.id,
                    result: { kind: "table", headers: ["a", "b"], rows: [["1", "2"]] },
                  },
                });
              }, 10);
            } else if (payload.type === "resolve-columns") {
              queueMicrotask(() => {
                w.onmessage?.({
                  data: {
                    type: "call-res",
                    id: payload.id,
                    result: { rows: { "D:\\Work\\data.csv": "2 rows" } },
                  },
                });
              });
            }
          },
        };
        workers.push(w);
        return w;
      },
    });

    const plugin = makeScriptPlugin();
    expect(fetchScript).not.toHaveBeenCalled();

    const preview = await host.invokePreview(plugin, "csv", makeEntry("data.csv"));
    expect(fetchScript).toHaveBeenCalledTimes(1);
    expect(fsReadText).toHaveBeenCalledWith(plugin.id, "D:\\Work\\data.csv", 1024);
    expect(preview).toEqual({ kind: "table", headers: ["a", "b"], rows: [["1", "2"]] });

    const cols = await host.resolveColumns(plugin, ["rows"], [makeEntry("data.csv")]);
    expect(fetchScript).toHaveBeenCalledTimes(1); // reused live worker
    expect(cols).toEqual({ rows: { "D:\\Work\\data.csv": "2 rows" } });
    expect(host.getStats(plugin.id).status).toBe("active");
  });

  it("terminates timed-out workers, trips circuit breaker after 3 failures, and allows reset", async () => {
    const terminated = vi.fn();
    const toasts: Array<{ message: string; kind?: string }> = [];

    const host = new PluginWorkerHost({
      actionTimeoutMs: 25,
      fetchScript: async () => "",
      createWorker: () => ({
        onmessage: null,
        onerror: null,
        terminate: terminated,
        postMessage: () => {
          // Never responds -> simulates infinite loop
        },
      }),
    });
    host.setToastHandler((message, kind) => toasts.push({ message, kind }));

    const plugin = makeScriptPlugin();
    const ctx = { cwd: "D:\\Work", paths: [], isBlankArea: true };

    await expect(host.invokeAction(plugin, "run", ctx)).rejects.toThrow(/timed out/);
    expect(host.getStats(plugin.id).status).toBe("idle");
    expect(host.getStats(plugin.id).errorCount).toBe(1);

    await expect(host.invokeAction(plugin, "run", ctx)).rejects.toThrow(/timed out/);
    expect(host.getStats(plugin.id).errorCount).toBe(2);

    await expect(host.invokeAction(plugin, "run", ctx)).rejects.toThrow(/timed out/);
    expect(host.getStats(plugin.id).status).toBe("tripped");
    expect(host.isTripped(plugin.id)).toBe(true);
    expect(terminated).toHaveBeenCalledTimes(3); // 3 spawned timed-out workers killed once each
    expect(toasts.some((item) => item.kind === "error")).toBe(true);

    // Tripped plugin refuses calls until reset
    await expect(host.invokeAction(plugin, "run", ctx)).rejects.toThrow(
      /disabled after repeated failures/
    );

    host.resetPlugin(plugin.id);
    expect(host.isTripped(plugin.id)).toBe(false);
    expect(host.getStats(plugin.id).errorCount).toBe(0);

    // Overview disabling cleans up tracker/worker
    const disabledOverview: PluginsOverview = {
      safeMode: false,
      pluginsDir: "C:\\Plugins",
      plugins: [{ ...plugin, enabled: false, status: "disabled" }],
    };
    host.syncWithOverview(disabledOverview);
    expect(host.getStats(plugin.id).status).toBe("idle");
  });

  it("exposes L1 workspace/storage/fs/dialog RPCs, broadcasts events only to active workers, caps search results, and records logs", async () => {
    const fetchScript = vi.fn(async () => "/* l1 */");
    const fsReadBytes = vi.fn(async () => ({
      bytes: [1, 2, 3],
      size: 3,
      offset: 0,
      eof: true,
    }));
    const fsTrash = vi.fn(async () => {});
    const storageMap = new Map<string, unknown>();
    const navigate = vi.fn(async () => {});
    let nowMs = 5_000;
    const sentToWorker: unknown[] = [];

    const host = new PluginWorkerHost({
      fetchScript,
      fsReadBytes,
      fsTrash,
      storageGet: async (_id, key) => storageMap.get(key) ?? null,
      storageSet: async (_id, key, val) => {
        storageMap.set(key, val);
      },
      storageDelete: async (_id, key) => {
        storageMap.delete(key);
      },
      eventCoalesceMs: 0,
      now: () => nowMs,
      createWorker: () => {
        const w: WorkerLike = {
          onmessage: null,
          onerror: null,
          terminate: vi.fn(),
          postMessage(msg: unknown) {
            sentToWorker.push(msg);
            const payload = msg as Record<string, unknown>;
            if (payload.type === "invoke-search") {
              queueMicrotask(() => {
                w.onmessage?.({
                  data: { type: "plugin-log", level: "info", message: "searching index" },
                });
                w.onmessage?.({
                  data: {
                    type: "rpc-req",
                    id: 1,
                    method: "storage.set",
                    params: { key: "lastQuery", value: payload.query },
                  },
                });
                w.onmessage?.({
                  data: {
                    type: "rpc-req",
                    id: 2,
                    method: "workspace.navigate",
                    params: { path: "D:\\Target" },
                  },
                });
                w.onmessage?.({
                  data: {
                    type: "rpc-req",
                    id: 3,
                    method: "ui.showConfirm",
                    params: { title: "Proceed?", message: "Run search" },
                  },
                });
              });
              setTimeout(() => {
                const items = Array.from({ length: 230 }, (_, idx) => ({
                  name: `match-${idx}.txt`,
                  path: `D:\\Target\\match-${idx}.txt`,
                }));
                w.onmessage?.({
                  data: { type: "call-res", id: payload.id, result: items },
                });
              }, 15);
            }
          },
        };
        return w;
      },
    });

    host.setWorkspaceBridge({
      getSnapshot: () => ({
        activePane: "left",
        currentPath: "D:\\Work",
        selection: ["D:\\Work\\a.txt"],
        viewMode: "details",
      }),
      navigate,
      openTab: async () => {},
      refresh: async () => {},
    });

    const showConfirm = vi.fn(async () => true);
    host.setDialogBridge({
      showInput: async () => "ok",
      showConfirm,
    });

    const plugin = {
      ...makeScriptPlugin("com.example.l1"),
      contributes: {
        ...makeScriptPlugin("com.example.l1").contributes,
        searchProviders: [{ id: "idx", label: "Index" }],
      },
    };

    // Idle workers are NOT woken by broadcastEvent
    host.broadcastEvent("navigate", { path: "D:\\Other" });
    expect(fetchScript).not.toHaveBeenCalled();

    const results = await host.invokeSearch(plugin, "idx", "needle", "D:\\Work");
    expect(results).toHaveLength(200);
    expect(storageMap.get("lastQuery")).toBe("needle");
    expect(navigate).toHaveBeenCalledWith("D:\\Target", undefined);
    expect(showConfirm).toHaveBeenCalledTimes(1);

    // Rate-limit blocks immediate follow-up dialog until 1500ms elapses
    const rpcMessages = sentToWorker.filter(
      (m) => (m as Record<string, unknown>).type === "rpc-res"
    );
    expect(rpcMessages.some((m) => (m as Record<string, unknown>).id === 3)).toBe(true);

    nowMs += 100;
    host.broadcastEvent("themeChange", { theme: "dark", isDark: true });
    expect(
      sentToWorker.some(
        (m) =>
          (m as Record<string, unknown>).type === "event" &&
          (m as Record<string, unknown>).eventName === "themeChange"
      )
    ).toBe(true);

    const logs = host.getLogs(plugin.id);
    expect(logs.some((l) => l.message === "Worker started")).toBe(true);
    expect(logs.some((l) => l.message === "searching index")).toBe(true);
    host.clearLogs(plugin.id);
    expect(host.getLogs(plugin.id)).toEqual([]);

    const script = buildWorkerBootstrapScript("", {});
    expect(script).toContain("workspace:");
    expect(script).toContain("storage:");
    expect(script).toContain("events:");
    expect(script).toContain("readBytes:");
    expect(script).toContain("showInput:");
    expect(script).toContain("searchProviders");
  });

  it("aborts in-flight fetchScript cleanly on reloadAll without spawning a zombie worker", async () => {
    let resolveScript!: (code: string) => void;
    const fetchScript = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveScript = resolve;
        })
    );
    const createWorker = vi.fn();

    const host = new PluginWorkerHost({
      fetchScript,
      createWorker,
    });
    const plugin = makeScriptPlugin("com.example.race");
    const pendingCall = host.invokeAction(plugin, "run", {
      cwd: "D:\\Work",
      paths: [],
      isBlankArea: true,
    });

    await vi.waitFor(() => expect(fetchScript).toHaveBeenCalledTimes(1));
    host.reloadAll();
    resolveScript("/* stale */");

    await expect(pendingCall).rejects.toThrow(/cancelled/i);
    expect(createWorker).not.toHaveBeenCalled();
    expect(host.getStats(plugin.id).errorCount).toBe(0);
  });

  it("injects initial locale/i18n into workers and updates swiftpane.api.i18n on localeChange", () => {
    const scripts: string[] = [];
    const sentToWorker: unknown[] = [];
    const host = new PluginWorkerHost({
      eventCoalesceMs: 0,
      fetchScript: async () => "/* i18n */",
      createWorker: (bootstrap) => {
        scripts.push(bootstrap);
        const w: WorkerLike = {
          onmessage: null,
          onerror: null,
          terminate: vi.fn(),
          postMessage(msg: unknown) {
            sentToWorker.push(msg);
          },
        };
        return w;
      },
    });

    // Update locale before any worker spawns
    host.broadcastEvent("localeChange", { locale: "zh-CN" });

    const script = buildWorkerBootstrapScript(
      "",
      {},
      {
        en: { greet: "Hello {name}" },
        "zh-cn": { greet: "你好 {name}" },
      },
      "zh-CN"
    );
    expect(script).toContain("i18n:");

    const fakeSelf: Record<string, unknown> = {
      listeners: new Map<string, (ev: { data: unknown }) => void>(),
      addEventListener(type: string, fn: (ev: { data: unknown }) => void) {
        (this.listeners as Map<string, (ev: { data: unknown }) => void>).set(
          type,
          fn
        );
      },
      postMessage: vi.fn(),
    };
    const fn = new Function("self", script);
    fn(fakeSelf);
    const api = (
      fakeSelf.swiftpane as {
        api: {
          i18n: {
            getLocale: () => string;
            t: (key: string, params?: Record<string, string | number>) => string;
          };
        };
      }
    ).api;

    expect(api.i18n.getLocale()).toBe("zh-CN");
    expect(api.i18n.t("greet", { name: "SwiftPane" })).toBe("你好 SwiftPane");

    const messageHandler = (
      fakeSelf.listeners as Map<string, (ev: { data: unknown }) => void>
    ).get("message");
    messageHandler?.({
      data: { type: "event", eventName: "localeChange", payload: { locale: "fr" } },
    });
    expect(api.i18n.getLocale()).toBe("fr");
    expect(api.i18n.t("greet", { name: "SwiftPane" })).toBe("Hello SwiftPane");
    expect(api.i18n.t("missing.key")).toBe("missing.key");
  });

  it("invokes dynamic submenus with item/divider normalization, custom timeout, and abort support", async () => {
    const script = buildWorkerBootstrapScript("", {}, {}, "en");
    const fakeSelf: Record<string, unknown> = {
      listeners: new Map<string, (ev: { data: unknown }) => Promise<void> | void>(),
      addEventListener(
        type: string,
        fn: (ev: { data: unknown }) => Promise<void> | void
      ) {
        (
          this.listeners as Map<string, (ev: { data: unknown }) => Promise<void> | void>
        ).set(type, fn);
      },
      postMessage: vi.fn(),
    };
    const fn = new Function("self", script);
    fn(fakeSelf);

    (
      fakeSelf.swiftpane as {
        register: (def: unknown) => void;
      }
    ).register({
      submenus: {
        branches: async () => [
          { id: "main", title: "Main", shortcut: "M", payload: { ref: "main" } },
          { divider: true },
          { id: "", title: "Invalid empty id" },
          { id: "feat", title: "Feature", danger: true, disabled: true },
        ],
      },
    });

    const msgHandler = (
      fakeSelf.listeners as Map<string, (ev: { data: unknown }) => Promise<void> | void>
    ).get("message");
    await msgHandler?.({
      data: {
        type: "invoke-submenu",
        id: 77,
        actionId: "branches",
        context: { cwd: "D:\\Work", paths: [], isBlankArea: true },
      },
    });

    expect(fakeSelf.postMessage).toHaveBeenCalledWith({
      type: "call-res",
      id: 77,
      result: [
        {
          kind: "item",
          id: "main",
          title: "Main",
          disabled: false,
          danger: false,
          shortcut: "M",
          payload: { ref: "main" },
        },
        { kind: "divider" },
        {
          kind: "item",
          id: "feat",
          title: "Feature",
          disabled: true,
          danger: true,
          shortcut: undefined,
          payload: undefined,
        },
      ],
    });

    // Timeout and AbortSignal checks on PluginWorkerHost
    const host = new PluginWorkerHost({
      submenuTimeoutMs: 50,
      fetchScript: async () => "/* submenu */",
      createWorker: () => ({
        onmessage: null,
        onerror: null,
        terminate: vi.fn(),
        postMessage: vi.fn(), // never responds
      }),
    });
    const plugin = makeScriptPlugin("com.example.submenu");

    const controller = new AbortController();
    const abortedCall = host.invokeSubmenu(
      plugin,
      "slow",
      { cwd: "D:\\Work", paths: [], isBlankArea: true },
      300,
      controller.signal
    );
    await vi.waitFor(() => expect(host.getStats(plugin.id).status).toBe("idle"));
    controller.abort();
    await expect(abortedCall).rejects.toThrow(/aborted/i);
    expect(host.getStats(plugin.id).errorCount).toBe(0);

    await expect(
      host.invokeSubmenu(
        plugin,
        "slow",
        { cwd: "D:\\Work", paths: [], isBlankArea: true },
        200
      )
    ).rejects.toThrow(/timed out/i);
    expect(host.getStats(plugin.id).errorCount).toBe(1);
  });
});
