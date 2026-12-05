import { api } from "../lib/tauri";
import type { FileEntry } from "../types";
import type {
  PluginActionContext,
  PluginActionResult,
  PluginExecResult,
  PluginFileStat,
  PluginPreviewOutput,
  PluginReadTextResult,
  PluginRecord,
  PluginSettingValue,
  PluginWorkerStats,
  PluginsOverview,
} from "./types";

const ACTION_TIMEOUT_MS = 10_000;
const PREVIEW_TIMEOUT_MS = 5_000;
const COLUMN_TIMEOUT_MS = 5_000;
const CIRCUIT_BREAKER_THRESHOLD = 3;
const CIRCUIT_BREAKER_WINDOW_MS = 60_000;
const TOAST_THROTTLE_MS = 800;

export interface WorkerLike {
  postMessage: (message: unknown) => void;
  terminate: () => void;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: { message?: string }) => void) | null;
}

export interface PluginWorkerHostDeps {
  createWorker?: (bootstrapCode: string, pluginId: string) => WorkerLike;
  fetchScript?: (pluginId: string) => Promise<string>;
  fsStat?: (pluginId: string, path: string) => Promise<PluginFileStat>;
  fsReadText?: (
    pluginId: string,
    path: string,
    maxBytes?: number
  ) => Promise<PluginReadTextResult>;
  execCommand?: (
    pluginId: string,
    program: string,
    args: string[],
    cwd?: string,
    timeoutMs?: number
  ) => Promise<PluginExecResult>;
  actionTimeoutMs?: number;
  previewTimeoutMs?: number;
  columnTimeoutMs?: number;
  now?: () => number;
}

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  startedAt: number;
}

interface WorkerEntry {
  worker: WorkerLike;
  plugin: PluginRecord;
  pending: Map<number, PendingCall>;
  nextCallId: number;
}

interface PluginStateTracker {
  stats: PluginWorkerStats;
  failureTimestamps: number[];
  lastToastAt: number;
  settingsSig: string;
}

export function buildWorkerBootstrapScript(
  userSource: string,
  initialSettings: Record<string, PluginSettingValue>
): string {
  const serializedSettings = JSON.stringify(initialSettings ?? {});
  return `"use strict";
const __pendingHost = new Map();
let __hostSeq = 1;
const __handlers = { actions: Object.create(null), previewers: Object.create(null), columns: Object.create(null) };
let __settings = ${serializedSettings};

function __rpcToHost(method, params) {
  return new Promise((resolve, reject) => {
    const id = __hostSeq++;
    __pendingHost.set(id, { resolve, reject });
    self.postMessage({ type: "rpc-req", id, method, params });
  });
}

self.swiftpane = Object.freeze({
  register(def) {
    if (!def || typeof def !== "object") return;
    if (def.actions && typeof def.actions === "object") Object.assign(__handlers.actions, def.actions);
    if (def.previewers && typeof def.previewers === "object") Object.assign(__handlers.previewers, def.previewers);
    if (def.columns && typeof def.columns === "object") Object.assign(__handlers.columns, def.columns);
  },
  api: Object.freeze({
    fs: Object.freeze({
      stat: (path) => __rpcToHost("fs.stat", { path }),
      readText: (path, opts) => __rpcToHost("fs.readText", { path, maxBytes: opts && opts.maxBytes }),
    }),
    process: Object.freeze({
      exec: (program, args, opts) => __rpcToHost("process.exec", {
        program,
        args: Array.isArray(args) ? args : [],
        cwd: opts && opts.cwd,
        timeoutMs: opts && opts.timeoutMs,
      }),
    }),
    ui: Object.freeze({
      showToast: (message, kind) => __rpcToHost("ui.showToast", { message, kind }),
    }),
    settings: Object.freeze({
      getAll: () => JSON.parse(JSON.stringify(__settings)),
    }),
  }),
});

self.addEventListener("message", async (ev) => {
  const msg = ev.data;
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "rpc-res") {
    const entry = __pendingHost.get(msg.id);
    if (!entry) return;
    __pendingHost.delete(msg.id);
    if (msg.error) entry.reject(new Error(String(msg.error)));
    else entry.resolve(msg.result);
    return;
  }
  if (msg.type === "update-settings") {
    __settings = msg.settings || {};
    return;
  }
  if (msg.type === "invoke-action") {
    try {
      const fn = __handlers.actions[msg.actionId];
      if (typeof fn !== "function") throw new Error("Action handler '" + msg.actionId + "' is not registered");
      const result = await fn(msg.context);
      self.postMessage({ type: "call-res", id: msg.id, result: result ?? null });
    } catch (err) {
      self.postMessage({ type: "call-err", id: msg.id, error: err && err.message ? err.message : String(err) });
    }
    return;
  }
  if (msg.type === "invoke-preview") {
    try {
      const fn = __handlers.previewers[msg.previewerId];
      if (typeof fn !== "function") throw new Error("Previewer handler '" + msg.previewerId + "' is not registered");
      const result = await fn(msg.entry);
      self.postMessage({ type: "call-res", id: msg.id, result: result ?? null });
    } catch (err) {
      self.postMessage({ type: "call-err", id: msg.id, error: err && err.message ? err.message : String(err) });
    }
    return;
  }
  if (msg.type === "resolve-columns") {
    try {
      const out = Object.create(null);
      const colIds = Array.isArray(msg.columnIds) ? msg.columnIds : [];
      const entries = Array.isArray(msg.entries) ? msg.entries : [];
      for (const colId of colIds) {
        const fn = __handlers.columns[colId];
        if (typeof fn === "function") {
          const res = await fn(entries);
          if (res && typeof res === "object") {
            out[colId] = res;
          }
        }
      }
      self.postMessage({ type: "call-res", id: msg.id, result: out });
    } catch (err) {
      self.postMessage({ type: "call-err", id: msg.id, error: err && err.message ? err.message : String(err) });
    }
  }
});

// ---- Plugin User Script ----
${userSource}
`;
}

function defaultCreateWorker(bootstrapCode: string): WorkerLike {
  const blob = new Blob([bootstrapCode], { type: "text/javascript" });
  const url = URL.createObjectURL(blob);
  const rawWorker = new Worker(url, { type: "module" });
  let revoked = false;
  const revoke = () => {
    if (!revoked) {
      revoked = true;
      URL.revokeObjectURL(url);
    }
  };
  return {
    postMessage: (msg) => rawWorker.postMessage(msg),
    terminate: () => {
      revoke();
      rawWorker.terminate();
    },
    set onmessage(fn) {
      rawWorker.onmessage = fn
        ? (ev) => {
            revoke();
            fn(ev);
          }
        : null;
    },
    get onmessage() {
      return rawWorker.onmessage as ((ev: { data: unknown }) => void) | null;
    },
    set onerror(fn) {
      rawWorker.onerror = fn
        ? (ev) => {
            revoke();
            fn(ev);
          }
        : null;
    },
    get onerror() {
      return rawWorker.onerror as ((ev: { message?: string }) => void) | null;
    },
  };
}

export class PluginWorkerHost {
  private readonly deps: Required<PluginWorkerHostDeps>;
  private workers = new Map<string, WorkerEntry>();
  private loadingPromises = new Map<string, Promise<WorkerEntry>>();
  private trackers = new Map<string, PluginStateTracker>();
  private listeners = new Set<() => void>();
  private snapshot: Readonly<Record<string, PluginWorkerStats>> = {};
  private toastHandler: ((message: string, kind?: "info" | "error") => void) | null =
    null;

  constructor(deps: PluginWorkerHostDeps = {}) {
    this.deps = {
      createWorker: deps.createWorker ?? defaultCreateWorker,
      fetchScript: deps.fetchScript ?? ((pluginId) => api.getPluginScript(pluginId)),
      fsStat: deps.fsStat ?? ((pluginId, path) => api.pluginFsStat(pluginId, path)),
      fsReadText:
        deps.fsReadText ??
        ((pluginId, path, maxBytes) => api.pluginFsReadText(pluginId, path, maxBytes)),
      execCommand:
        deps.execCommand ??
        ((pluginId, program, args, cwd, timeoutMs) =>
          api.pluginExecCommand(pluginId, program, args, cwd, timeoutMs)),
      actionTimeoutMs: deps.actionTimeoutMs ?? ACTION_TIMEOUT_MS,
      previewTimeoutMs: deps.previewTimeoutMs ?? PREVIEW_TIMEOUT_MS,
      columnTimeoutMs: deps.columnTimeoutMs ?? COLUMN_TIMEOUT_MS,
      now: deps.now ?? (() => Date.now()),
    };
  }

  setToastHandler(
    handler: ((message: string, kind?: "info" | "error") => void) | null
  ): void {
    this.toastHandler = handler;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): Readonly<Record<string, PluginWorkerStats>> {
    return this.snapshot;
  }

  getStats(pluginId: string): PluginWorkerStats {
    return (
      this.trackers.get(pluginId)?.stats ?? {
        status: "idle",
        lastDurationMs: null,
        errorCount: 0,
        lastError: null,
      }
    );
  }

  isTripped(pluginId: string): boolean {
    return this.trackers.get(pluginId)?.stats.status === "tripped";
  }

  getTrippedIds(): Set<string> {
    const set = new Set<string>();
    for (const [id, tracker] of this.trackers.entries()) {
      if (tracker.stats.status === "tripped") {
        set.add(id);
      }
    }
    return set;
  }

  private emitChange(): void {
    const next: Record<string, PluginWorkerStats> = {};
    for (const [id, tracker] of this.trackers.entries()) {
      next[id] = { ...tracker.stats };
    }
    this.snapshot = next;
    for (const listener of this.listeners) {
      listener();
    }
  }

  private ensureTracker(pluginId: string): PluginStateTracker {
    let tracker = this.trackers.get(pluginId);
    if (!tracker) {
      tracker = {
        stats: {
          status: "idle",
          lastDurationMs: null,
          errorCount: 0,
          lastError: null,
        },
        failureTimestamps: [],
        lastToastAt: 0,
        settingsSig: "",
      };
      this.trackers.set(pluginId, tracker);
    }
    return tracker;
  }

  syncWithOverview(overview: PluginsOverview | null): void {
    let changed = false;
    if (!overview || overview.safeMode) {
      if (this.workers.size > 0) {
        for (const id of Array.from(this.workers.keys())) {
          this.terminateWorkerOnly(id, false);
        }
        changed = true;
      }
      if (changed) this.emitChange();
      return;
    }

    const activeById = new Map<string, PluginRecord>();
    for (const plugin of overview.plugins) {
      if (plugin.enabled && plugin.kind === "script" && plugin.status !== "error") {
        activeById.set(plugin.id, plugin);
      }
    }

    for (const id of Array.from(this.workers.keys())) {
      const nextPlugin = activeById.get(id);
      if (!nextPlugin) {
        this.terminateWorkerOnly(id, true);
        changed = true;
      } else {
        const entry = this.workers.get(id)!;
        entry.plugin = nextPlugin;
        const sig = JSON.stringify(nextPlugin.settings ?? {});
        const tracker = this.ensureTracker(id);
        if (tracker.settingsSig !== sig) {
          tracker.settingsSig = sig;
          entry.worker.postMessage({
            type: "update-settings",
            settings: nextPlugin.settings,
          });
        }
      }
    }

    for (const id of Array.from(this.trackers.keys())) {
      if (!activeById.has(id)) {
        this.trackers.delete(id);
        changed = true;
      }
    }

    if (changed) {
      this.emitChange();
    }
  }

  resetPlugin(pluginId: string): void {
    this.terminateWorkerOnly(pluginId, true);
    const tracker = this.trackers.get(pluginId);
    if (tracker) {
      tracker.stats = {
        status: "idle",
        lastDurationMs: tracker.stats.lastDurationMs,
        errorCount: 0,
        lastError: null,
      };
      tracker.failureTimestamps = [];
    }
    this.emitChange();
  }

  reloadAll(): void {
    for (const id of Array.from(this.workers.keys())) {
      this.terminateWorkerOnly(id, false);
    }
    this.trackers.clear();
    this.emitChange();
  }

  private terminateWorkerOnly(pluginId: string, keepTripped: boolean): void {
    const entry = this.workers.get(pluginId);
    if (entry) {
      for (const pending of entry.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error(`Plugin '${pluginId}' worker terminated`));
      }
      entry.pending.clear();
      entry.worker.onmessage = null;
      entry.worker.onerror = null;
      entry.worker.terminate();
      this.workers.delete(pluginId);
    }
    const tracker = this.trackers.get(pluginId);
    if (tracker && (!keepTripped || tracker.stats.status !== "tripped")) {
      tracker.stats.status = "idle";
    }
  }

  private recordSuccess(pluginId: string, durationMs: number): void {
    const tracker = this.ensureTracker(pluginId);
    tracker.stats.status = "active";
    tracker.stats.lastDurationMs = Math.max(0, Math.round(durationMs));
    tracker.stats.lastError = null;
    tracker.failureTimestamps = [];
    this.emitChange();
  }

  private recordFailure(pluginId: string, errorMessage: string, terminateWorker: boolean): void {
    const tracker = this.ensureTracker(pluginId);
    const now = this.deps.now();
    tracker.failureTimestamps = tracker.failureTimestamps
      .filter((ts) => now - ts <= CIRCUIT_BREAKER_WINDOW_MS)
      .concat(now);
    tracker.stats.errorCount += 1;
    tracker.stats.lastError = errorMessage;

    if (terminateWorker) {
      this.terminateWorkerOnly(pluginId, false);
    }

    if (tracker.failureTimestamps.length >= CIRCUIT_BREAKER_THRESHOLD) {
      tracker.stats.status = "tripped";
      this.terminateWorkerOnly(pluginId, true);
      this.toastHandler?.(
        `Plugin "${pluginId}" tripped circuit breaker (${errorMessage})`,
        "error"
      );
    } else if (!terminateWorker && this.workers.has(pluginId)) {
      tracker.stats.status = "active";
    }

    this.emitChange();
  }

  private async ensureWorker(plugin: PluginRecord): Promise<WorkerEntry> {
    if (this.isTripped(plugin.id)) {
      throw new Error(`Plugin '${plugin.id}' is disabled after repeated failures`);
    }
    const existing = this.workers.get(plugin.id);
    if (existing) {
      existing.plugin = plugin;
      return existing;
    }
    const inflight = this.loadingPromises.get(plugin.id);
    if (inflight) {
      return inflight;
    }

    const loadPromise = (async () => {
      const source = await this.deps.fetchScript(plugin.id);
      const bootstrap = buildWorkerBootstrapScript(source, plugin.settings ?? {});
      const worker = this.deps.createWorker(bootstrap, plugin.id);

      const entry: WorkerEntry = {
        worker,
        plugin,
        pending: new Map(),
        nextCallId: 1,
      };

      const tracker = this.ensureTracker(plugin.id);
      tracker.settingsSig = JSON.stringify(plugin.settings ?? {});
      tracker.stats.status = "active";

      worker.onmessage = (ev) => {
        void this.handleWorkerMessage(plugin.id, entry, ev.data);
      };
      worker.onerror = (ev) => {
        const msg = ev?.message || `Worker crashed in plugin '${plugin.id}'`;
        for (const call of entry.pending.values()) {
          clearTimeout(call.timer);
          call.reject(new Error(msg));
        }
        entry.pending.clear();
        this.recordFailure(plugin.id, msg, true);
      };

      this.workers.set(plugin.id, entry);
      this.emitChange();
      return entry;
    })().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      this.recordFailure(plugin.id, msg, true);
      throw err instanceof Error ? err : new Error(msg);
    });

    this.loadingPromises.set(plugin.id, loadPromise);
    try {
      return await loadPromise;
    } finally {
      this.loadingPromises.delete(plugin.id);
    }
  }

  private async handleWorkerMessage(
    pluginId: string,
    entry: WorkerEntry,
    raw: unknown
  ): Promise<void> {
    if (!raw || typeof raw !== "object") return;
    const msg = raw as Record<string, unknown>;

    if (msg.type === "call-res" || msg.type === "call-err") {
      const id = Number(msg.id);
      const pending = entry.pending.get(id);
      if (!pending) return;
      entry.pending.delete(id);
      clearTimeout(pending.timer);
      const duration = this.deps.now() - pending.startedAt;
      if (msg.type === "call-err") {
        const errText = String(msg.error ?? "Plugin error");
        this.recordFailure(pluginId, errText, false);
        pending.reject(new Error(errText));
      } else {
        this.recordSuccess(pluginId, duration);
        pending.resolve(msg.result);
      }
      return;
    }

    if (msg.type === "rpc-req") {
      const id = Number(msg.id);
      const method = String(msg.method ?? "");
      const params =
        msg.params && typeof msg.params === "object"
          ? (msg.params as Record<string, unknown>)
          : {};
      try {
        const result = await this.handleHostRpc(entry.plugin, method, params);
        entry.worker.postMessage({ type: "rpc-res", id, result });
      } catch (err) {
        entry.worker.postMessage({
          type: "rpc-res",
          id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  private async handleHostRpc(
    plugin: PluginRecord,
    method: string,
    params: Record<string, unknown>
  ): Promise<unknown> {
    switch (method) {
      case "fs.stat": {
        const path = String(params.path ?? "");
        return this.deps.fsStat(plugin.id, path);
      }
      case "fs.readText": {
        const path = String(params.path ?? "");
        const maxBytes =
          typeof params.maxBytes === "number" ? params.maxBytes : undefined;
        return this.deps.fsReadText(plugin.id, path, maxBytes);
      }
      case "process.exec": {
        const program = String(params.program ?? "");
        const args = Array.isArray(params.args)
          ? params.args.map((a) => String(a))
          : [];
        const cwd = typeof params.cwd === "string" ? params.cwd : undefined;
        const timeoutMs =
          typeof params.timeoutMs === "number" ? params.timeoutMs : undefined;
        return this.deps.execCommand(plugin.id, program, args, cwd, timeoutMs);
      }
      case "ui.showToast": {
        const tracker = this.ensureTracker(plugin.id);
        const now = this.deps.now();
        if (now - tracker.lastToastAt >= TOAST_THROTTLE_MS) {
          tracker.lastToastAt = now;
          const message = String(params.message ?? "").slice(0, 300);
          const kind = params.kind === "error" ? "error" : "info";
          if (message) {
            this.toastHandler?.(message, kind);
          }
        }
        return null;
      }
      default:
        throw new Error(`Unsupported SwiftPane API method '${method}'`);
    }
  }

  private callWorker<T>(
    plugin: PluginRecord,
    payload: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error("Aborted"));
        return;
      }

      void this.ensureWorker(plugin)
        .then((entry) => {
          if (signal?.aborted) {
            reject(new Error("Aborted"));
            return;
          }
          const callId = entry.nextCallId++;
          const startedAt = this.deps.now();

          const onAbort = () => {
            const pending = entry.pending.get(callId);
            if (pending) {
              entry.pending.delete(callId);
              clearTimeout(pending.timer);
              pending.reject(new Error("Aborted"));
            }
          };

          if (signal) {
            signal.addEventListener("abort", onAbort, { once: true });
          }

          const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            if (!entry.pending.delete(callId)) return;
            const errMsg = `Plugin '${plugin.id}' timed out after ${timeoutMs}ms`;
            this.recordFailure(plugin.id, errMsg, true);
            reject(new Error(errMsg));
          }, timeoutMs);

          entry.pending.set(callId, {
            resolve: (val) => {
              signal?.removeEventListener("abort", onAbort);
              resolve(val as T);
            },
            reject: (err) => {
              signal?.removeEventListener("abort", onAbort);
              reject(err);
            },
            timer,
            startedAt,
          });

          entry.worker.postMessage({ ...payload, id: callId });
        })
        .catch(reject);
    });
  }

  async invokeAction(
    plugin: PluginRecord,
    actionId: string,
    context: PluginActionContext
  ): Promise<PluginActionResult | null> {
    return this.callWorker<PluginActionResult | null>(
      plugin,
      { type: "invoke-action", actionId, context },
      this.deps.actionTimeoutMs
    );
  }

  async invokePreview(
    plugin: PluginRecord,
    previewerId: string,
    entry: FileEntry,
    signal?: AbortSignal
  ): Promise<PluginPreviewOutput | null> {
    return this.callWorker<PluginPreviewOutput | null>(
      plugin,
      { type: "invoke-preview", previewerId, entry },
      this.deps.previewTimeoutMs,
      signal
    );
  }

  async resolveColumns(
    plugin: PluginRecord,
    columnIds: string[],
    entries: FileEntry[],
    signal?: AbortSignal
  ): Promise<Record<string, Record<string, string>>> {
    if (columnIds.length === 0 || entries.length === 0) {
      return {};
    }
    const lightweightEntries = entries.map((e) => ({
      name: e.name,
      path: e.path,
      isDir: e.isDir,
      size: e.size,
      modifiedMs: e.modifiedMs,
      createdMs: e.createdMs,
      extension: e.extension,
    }));
    const res = await this.callWorker<Record<string, Record<string, string>> | null>(
      plugin,
      { type: "resolve-columns", columnIds, entries: lightweightEntries },
      this.deps.columnTimeoutMs,
      signal
    );
    return res ?? {};
  }
}

export const pluginWorkerHost = new PluginWorkerHost();
