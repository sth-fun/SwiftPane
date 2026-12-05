import { describe, expect, it, vi } from "vitest";
import { PluginWorkerHost, type WorkerLike } from "./workerHost";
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
});
