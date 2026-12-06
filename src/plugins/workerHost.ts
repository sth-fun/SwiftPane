import { api } from "../lib/tauri";
import type { FileEntry, PaneId } from "../types";
import type {
  PluginActionContext,
  PluginActionResult,
  PluginDynamicSubmenuItem,
  PluginExecResult,
  PluginFileStat,
  PluginLogEntry,
  PluginLogLevel,
  PluginPreviewOutput,
  PluginReadBytesResult,
  PluginReadTextResult,
  PluginRecord,
  PluginSearchResultItem,
  PluginSettingValue,
  PluginWorkerStats,
  PluginWorkspaceSnapshot,
  PluginsOverview,
} from "./types";

const ACTION_TIMEOUT_MS = 10_000;
const PREVIEW_TIMEOUT_MS = 5_000;
const COLUMN_TIMEOUT_MS = 5_000;
const SEARCH_TIMEOUT_MS = 5_000;
const SUBMENU_TIMEOUT_MS = 2_500;
const MIN_SUBMENU_TIMEOUT_MS = 200;
const MAX_SUBMENU_TIMEOUT_MS = 10_000;
const MAX_SUBMENU_ITEMS = 50;
const CIRCUIT_BREAKER_THRESHOLD = 3;
const CIRCUIT_BREAKER_WINDOW_MS = 60_000;
const TOAST_THROTTLE_MS = 800;
const DIALOG_COOLDOWN_MS = 1_500;
const EVENT_COALESCE_MS = 80;
const MAX_LOGS_PER_PLUGIN = 100;
const MAX_SEARCH_RESULTS = 200;
const EMPTY_LOGS: readonly PluginLogEntry[] = [];

export type PluginEventName =
  | "navigate"
  | "selectionChange"
  | "fsChange"
  | "themeChange"
  | "localeChange";

export interface PluginWorkspaceBridge {
  getSnapshot: (paneId?: PaneId) => PluginWorkspaceSnapshot;
  navigate: (path: string, paneId?: PaneId) => Promise<void>;
  openTab: (path: string, paneId?: PaneId, activate?: boolean) => Promise<void>;
  refresh: (paneId?: PaneId) => Promise<void>;
}

export interface PluginDialogBridge {
  showInput: (options: {
    title: string;
    placeholder?: string;
    initialValue?: string;
  }) => Promise<string | null>;
  showConfirm: (options: {
    title: string;
    message: string;
    danger?: boolean;
  }) => Promise<boolean>;
}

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
  fsReadBytes?: (
    pluginId: string,
    path: string,
    offset?: number,
    length?: number
  ) => Promise<PluginReadBytesResult>;
  fsCopy?: (pluginId: string, sources: string[], destDir: string) => Promise<void>;
  fsMove?: (pluginId: string, sources: string[], destDir: string) => Promise<void>;
  fsTrash?: (pluginId: string, paths: string[]) => Promise<void>;
  storageGet?: (pluginId: string, key: string) => Promise<unknown>;
  storageSet?: (pluginId: string, key: string, value: unknown) => Promise<void>;
  storageDelete?: (pluginId: string, key: string) => Promise<void>;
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
  searchTimeoutMs?: number;
  submenuTimeoutMs?: number;
  eventCoalesceMs?: number;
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
  lastDialogAt: number;
  settingsSig: string;
}

export function buildWorkerBootstrapScript(
  userSource: string,
  initialSettings: Record<string, PluginSettingValue>,
  initialI18n: Record<string, Record<string, string>> = {},
  initialLocale = "en"
): string {
  const serializedSettings = JSON.stringify(initialSettings ?? {});
  const serializedI18n = JSON.stringify(initialI18n ?? {});
  const serializedLocale = JSON.stringify(initialLocale || "en");
  return `"use strict";
const __pendingHost = new Map();
let __hostSeq = 1;
const __handlers = {
  actions: Object.create(null),
  submenus: Object.create(null),
  previewers: Object.create(null),
  columns: Object.create(null),
  searchProviders: Object.create(null),
};
const __eventListeners = {
  navigate: new Set(),
  selectionChange: new Set(),
  fsChange: new Set(),
  themeChange: new Set(),
  localeChange: new Set(),
};
let __settings = ${serializedSettings};
const __i18n = ${serializedI18n};
let __locale = ${serializedLocale};

function __resolveI18n(key, params) {
  const cleanKey = String(key ?? "").trim();
  if (!cleanKey) return "";
  const candidates = [];
  const norm = String(__locale || "").trim().toLowerCase();
  if (norm) {
    candidates.push(norm);
    const dash = norm.indexOf("-");
    if (dash > 0) {
      const prefix = norm.slice(0, dash);
      if (prefix && !candidates.includes(prefix)) candidates.push(prefix);
    }
  }
  if (!candidates.includes("en")) candidates.push("en");
  let tpl = null;
  for (const code of candidates) {
    if (!Object.prototype.hasOwnProperty.call(__i18n, code)) continue;
    const dict = __i18n[code];
    if (dict && typeof dict === "object" && Object.prototype.hasOwnProperty.call(dict, cleanKey) && typeof dict[cleanKey] === "string") {
      tpl = dict[cleanKey];
      break;
    }
  }
  if (tpl === null) return cleanKey;
  if (!params || typeof params !== "object") return tpl;
  return tpl.replace(/\\{([a-zA-Z0-9_.-]+)\\}/g, (m, token) =>
    Object.prototype.hasOwnProperty.call(params, token) && params[token] !== undefined && params[token] !== null
      ? String(params[token])
      : m
  );
}

function __rpcToHost(method, params) {
  return new Promise((resolve, reject) => {
    const id = __hostSeq++;
    __pendingHost.set(id, { resolve, reject });
    self.postMessage({ type: "rpc-req", id, method, params });
  });
}

function __addEventListener(eventName, cb) {
  if (typeof cb !== "function") {
    throw new TypeError("Event listener must be a function");
  }
  const set = __eventListeners[eventName];
  if (!set) {
    throw new Error("Unsupported event: " + eventName);
  }
  set.add(cb);
  return Object.freeze({
    dispose: () => {
      set.delete(cb);
    },
  });
}

self.swiftpane = Object.freeze({
  register(def) {
    if (!def || typeof def !== "object") return;
    if (def.actions && typeof def.actions === "object") Object.assign(__handlers.actions, def.actions);
    if (def.submenus && typeof def.submenus === "object") Object.assign(__handlers.submenus, def.submenus);
    if (def.previewers && typeof def.previewers === "object") Object.assign(__handlers.previewers, def.previewers);
    if (def.columns && typeof def.columns === "object") Object.assign(__handlers.columns, def.columns);
    if (def.searchProviders && typeof def.searchProviders === "object") {
      Object.assign(__handlers.searchProviders, def.searchProviders);
    }
  },
  api: Object.freeze({
    fs: Object.freeze({
      stat: (path) => __rpcToHost("fs.stat", { path }),
      readText: (path, opts) => __rpcToHost("fs.readText", { path, maxBytes: opts && opts.maxBytes }),
      readBytes: (path, optsOrOffset, maybeLength) => {
        const isObj = optsOrOffset !== null && typeof optsOrOffset === "object";
        const offset = isObj ? optsOrOffset.offset : optsOrOffset;
        const length = isObj ? optsOrOffset.length : maybeLength;
        return __rpcToHost("fs.readBytes", { path, offset, length }).then(
          (res) => new Uint8Array(res && Array.isArray(res.bytes) ? res.bytes : [])
        );
      },
      copy: (sources, destDir) => __rpcToHost("fs.copy", {
        sources: Array.isArray(sources) ? sources : [],
        destDir,
      }),
      move: (sources, destDir) => __rpcToHost("fs.move", {
        sources: Array.isArray(sources) ? sources : [],
        destDir,
      }),
      trash: (paths) => __rpcToHost("fs.trash", {
        paths: Array.isArray(paths) ? paths : [],
      }),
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
      showInput: (opts) => __rpcToHost("ui.showInput", opts && typeof opts === "object" ? opts : { title: String(opts ?? "") }),
      showConfirm: (opts) => __rpcToHost("ui.showConfirm", opts && typeof opts === "object" ? opts : { message: String(opts ?? "") }),
    }),
    workspace: Object.freeze({
      getActivePane: () => __rpcToHost("workspace.getActivePane", {}),
      getCurrentPath: (paneId) => __rpcToHost("workspace.getCurrentPath", { paneId }),
      getSelection: (paneId) => __rpcToHost("workspace.getSelection", { paneId }),
      getViewMode: (paneId) => __rpcToHost("workspace.getViewMode", { paneId }),
      navigate: (path, paneId) => __rpcToHost("workspace.navigate", { path, paneId }),
      openTab: (path, paneId, activate) => __rpcToHost("workspace.openTab", { path, paneId, activate }),
      refresh: (paneId) => __rpcToHost("workspace.refresh", { paneId }),
    }),
    storage: Object.freeze({
      get: (key) => __rpcToHost("storage.get", { key }),
      set: (key, value) => __rpcToHost("storage.set", { key, value }),
      delete: (key) => __rpcToHost("storage.delete", { key }),
    }),
    events: Object.freeze({
      onNavigate: (cb) => __addEventListener("navigate", cb),
      onSelectionChange: (cb) => __addEventListener("selectionChange", cb),
      onFsChange: (cb) => __addEventListener("fsChange", cb),
      onThemeChange: (cb) => __addEventListener("themeChange", cb),
      onLocaleChange: (cb) => __addEventListener("localeChange", cb),
    }),
    log: (level, message) => {
      const normalized = message === undefined ? { level: "info", text: level } : { level, text: message };
      self.postMessage({
        type: "plugin-log",
        level: normalized.level,
        message: normalized.text === undefined ? "" : String(normalized.text),
      });
    },
    settings: Object.freeze({
      getAll: () => JSON.parse(JSON.stringify(__settings)),
    }),
    i18n: Object.freeze({
      getLocale: () => __locale,
      t: (key, params) => __resolveI18n(key, params),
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
  if (msg.type === "event") {
    if (msg.eventName === "localeChange" && msg.payload) {
      const next = typeof msg.payload === "string" ? msg.payload : msg.payload.locale;
      if (typeof next === "string" && next.trim()) __locale = next.trim();
    }
    const listeners = __eventListeners[msg.eventName];
    if (!listeners || listeners.size === 0) return;
    for (const fn of Array.from(listeners)) {
      try {
        await fn(msg.payload);
      } catch (err) {
        self.postMessage({
          type: "plugin-log",
          level: "error",
          message: "Event listener error (" + msg.eventName + "): " + (err && err.message ? err.message : String(err)),
        });
      }
    }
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
  if (msg.type === "invoke-submenu") {
    try {
      const fn = __handlers.submenus[msg.actionId];
      if (typeof fn !== "function") throw new Error("Submenu handler '" + msg.actionId + "' is not registered");
      const raw = await fn(msg.context);
      const items = [];
      if (Array.isArray(raw)) {
        for (const entry of raw) {
          if (items.length >= ${MAX_SUBMENU_ITEMS}) break;
          if (!entry || typeof entry !== "object") continue;
          if (entry.divider === true || entry.kind === "divider" || entry.type === "divider") {
            items.push({ kind: "divider" });
            continue;
          }
          if (typeof entry.id === "string" && entry.id.trim() && typeof entry.title === "string" && entry.title.trim()) {
            items.push({
              kind: "item",
              id: entry.id.trim(),
              title: entry.title.trim().slice(0, 160),
              disabled: Boolean(entry.disabled),
              danger: Boolean(entry.danger),
              shortcut: typeof entry.shortcut === "string" ? entry.shortcut.slice(0, 40) : undefined,
              payload: entry.payload,
            });
          }
        }
      }
      self.postMessage({ type: "call-res", id: msg.id, result: items });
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
  if (msg.type === "invoke-search") {
    try {
      const fn = __handlers.searchProviders[msg.providerId];
      if (typeof fn !== "function") throw new Error("Search provider '" + msg.providerId + "' is not registered");
      const raw = await fn(String(msg.query ?? ""), String(msg.cwd ?? ""));
      const items = Array.isArray(raw)
        ? raw
            .filter((item) => item && typeof item === "object" && typeof item.path === "string" && item.path.trim())
            .slice(0, ${MAX_SEARCH_RESULTS})
            .map((item) => ({
              name: typeof item.name === "string" && item.name.trim() ? item.name : String(item.path),
              path: String(item.path),
              isDir: Boolean(item.isDir),
              subtitle: typeof item.subtitle === "string" ? item.subtitle : undefined,
            }))
        : [];
      self.postMessage({ type: "call-res", id: msg.id, result: items });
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
  private hostGeneration = 1;
  private pluginGenerations = new Map<string, number>();
  private trackers = new Map<string, PluginStateTracker>();
  private logs = new Map<string, PluginLogEntry[]>();
  private nextLogId = 1;
  private listeners = new Set<() => void>();
  private snapshot: Readonly<Record<string, PluginWorkerStats>> = {};
  private trippedSnapshot: ReadonlySet<string> = new Set();
  private toastHandler: ((message: string, kind?: "info" | "error") => void) | null =
    null;
  private circuitBreakerHandler:
    | ((pluginId: string, errorMessage: string) => void)
    | null = null;
  private workspaceBridge: PluginWorkspaceBridge | null = null;
  private dialogBridge: PluginDialogBridge | null = null;
  private activeDialogPluginId: string | null = null;
  private pendingEvents = new Map<
    PluginEventName,
    { timer: ReturnType<typeof setTimeout>; payload: unknown }
  >();
  private currentLocale = "en";

  constructor(deps: PluginWorkerHostDeps = {}) {
    this.deps = {
      createWorker: deps.createWorker ?? defaultCreateWorker,
      fetchScript: deps.fetchScript ?? ((pluginId) => api.getPluginScript(pluginId)),
      fsStat: deps.fsStat ?? ((pluginId, path) => api.pluginFsStat(pluginId, path)),
      fsReadText:
        deps.fsReadText ??
        ((pluginId, path, maxBytes) => api.pluginFsReadText(pluginId, path, maxBytes)),
      fsReadBytes:
        deps.fsReadBytes ??
        ((pluginId, path, offset, length) =>
          api.pluginFsReadBytes(pluginId, path, offset, length)),
      fsCopy:
        deps.fsCopy ??
        ((pluginId, sources, destDir) => api.pluginFsCopy(pluginId, sources, destDir)),
      fsMove:
        deps.fsMove ??
        ((pluginId, sources, destDir) => api.pluginFsMove(pluginId, sources, destDir)),
      fsTrash:
        deps.fsTrash ??
        ((pluginId, paths) => api.pluginFsTrash(pluginId, paths)),
      storageGet:
        deps.storageGet ??
        ((pluginId, key) => api.pluginStorageGet(pluginId, key)),
      storageSet:
        deps.storageSet ??
        ((pluginId, key, value) => api.pluginStorageSet(pluginId, key, value)),
      storageDelete:
        deps.storageDelete ??
        ((pluginId, key) => api.pluginStorageDelete(pluginId, key)),
      execCommand:
        deps.execCommand ??
        ((pluginId, program, args, cwd, timeoutMs) =>
          api.pluginExecCommand(pluginId, program, args, cwd, timeoutMs)),
      actionTimeoutMs: deps.actionTimeoutMs ?? ACTION_TIMEOUT_MS,
      previewTimeoutMs: deps.previewTimeoutMs ?? PREVIEW_TIMEOUT_MS,
      columnTimeoutMs: deps.columnTimeoutMs ?? COLUMN_TIMEOUT_MS,
      searchTimeoutMs: deps.searchTimeoutMs ?? SEARCH_TIMEOUT_MS,
      submenuTimeoutMs: deps.submenuTimeoutMs ?? SUBMENU_TIMEOUT_MS,
      eventCoalesceMs: deps.eventCoalesceMs ?? EVENT_COALESCE_MS,
      now: deps.now ?? (() => Date.now()),
    };
  }

  setToastHandler(
    handler: ((message: string, kind?: "info" | "error") => void) | null
  ): void {
    this.toastHandler = handler;
  }

  setCircuitBreakerHandler(
    handler: ((pluginId: string, errorMessage: string) => void) | null
  ): void {
    this.circuitBreakerHandler = handler;
  }

  setWorkspaceBridge(bridge: PluginWorkspaceBridge | null): void {
    this.workspaceBridge = bridge;
  }

  setDialogBridge(bridge: PluginDialogBridge | null): void {
    this.dialogBridge = bridge;
  }

  getLogs(pluginId: string): readonly PluginLogEntry[] {
    return this.logs.get(pluginId) ?? EMPTY_LOGS;
  }

  clearLogs(pluginId: string): void {
    if (!this.logs.has(pluginId)) return;
    this.logs.delete(pluginId);
    this.emitChange();
  }

  private appendLog(
    pluginId: string,
    level: PluginLogLevel,
    message: string,
    emit = true
  ): void {
    const cleanMsg = message.trim().slice(0, 2000);
    if (!cleanMsg) return;
    const entry: PluginLogEntry = {
      id: this.nextLogId++,
      timestamp: this.deps.now(),
      level,
      message: cleanMsg,
    };
    const existing = this.logs.get(pluginId) ?? [];
    const next = [...existing, entry].slice(-MAX_LOGS_PER_PLUGIN);
    this.logs.set(pluginId, next);
    if (emit) {
      this.emitChange();
    }
  }

  broadcastEvent(eventName: PluginEventName, payload: unknown): void {
    if (eventName === "localeChange" && payload) {
      const nextLocale =
        typeof payload === "string"
          ? payload
          : typeof (payload as { locale?: unknown }).locale === "string"
          ? (payload as { locale: string }).locale
          : null;
      if (nextLocale && nextLocale.trim()) {
        this.currentLocale = nextLocale.trim();
      }
    }
    if (this.workers.size === 0) return;
    const prev = this.pendingEvents.get(eventName);
    if (prev) {
      clearTimeout(prev.timer);
    }
    const dispatch = () => {
      this.pendingEvents.delete(eventName);
      if (this.workers.size === 0) return;
      for (const entry of this.workers.values()) {
        entry.worker.postMessage({ type: "event", eventName, payload });
      }
    };
    if (this.deps.eventCoalesceMs <= 0) {
      dispatch();
      return;
    }
    const timer = setTimeout(dispatch, this.deps.eventCoalesceMs);
    this.pendingEvents.set(eventName, { timer, payload });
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

  getTrippedSnapshot(): ReadonlySet<string> {
    return this.trippedSnapshot;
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
    const nextTripped = new Set<string>();
    for (const [id, tracker] of this.trackers.entries()) {
      next[id] = { ...tracker.stats };
      if (tracker.stats.status === "tripped") {
        nextTripped.add(id);
      }
    }
    this.snapshot = next;
    const trippedUnchanged =
      nextTripped.size === this.trippedSnapshot.size &&
      Array.from(nextTripped).every((id) => this.trippedSnapshot.has(id));
    if (!trippedUnchanged) {
      this.trippedSnapshot = nextTripped;
    }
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
        lastDialogAt: 0,
        settingsSig: "",
      };
      this.trackers.set(pluginId, tracker);
    }
    return tracker;
  }

  syncWithOverview(overview: PluginsOverview | null): void {
    let changed = false;
    if (!overview || overview.safeMode) {
      this.hostGeneration += 1;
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

    for (const id of Array.from(this.loadingPromises.keys())) {
      if (!activeById.has(id)) {
        this.pluginGenerations.set(id, (this.pluginGenerations.get(id) ?? 0) + 1);
      }
    }

    for (const id of Array.from(this.workers.keys())) {
      const nextPlugin = activeById.get(id);
      if (!nextPlugin) {
        this.pluginGenerations.set(id, (this.pluginGenerations.get(id) ?? 0) + 1);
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
    this.pluginGenerations.set(
      pluginId,
      (this.pluginGenerations.get(pluginId) ?? 0) + 1
    );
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
    this.appendLog(pluginId, "info", "Worker reset", false);
    this.emitChange();
  }

  reloadAll(): void {
    this.hostGeneration += 1;
    this.pluginGenerations.clear();
    for (const pending of this.pendingEvents.values()) {
      clearTimeout(pending.timer);
    }
    this.pendingEvents.clear();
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
    const rounded = Math.max(0, Math.round(durationMs));
    tracker.stats.status = "active";
    tracker.stats.lastDurationMs = rounded;
    tracker.stats.lastError = null;
    tracker.failureTimestamps = [];
    this.appendLog(pluginId, "info", `Call succeeded (${rounded} ms)`, false);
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
    this.appendLog(pluginId, "error", errorMessage, false);

    if (terminateWorker) {
      this.terminateWorkerOnly(pluginId, false);
    }

    if (tracker.failureTimestamps.length >= CIRCUIT_BREAKER_THRESHOLD) {
      tracker.stats.status = "tripped";
      this.terminateWorkerOnly(pluginId, true);
      this.appendLog(
        pluginId,
        "error",
        `Circuit breaker tripped after ${CIRCUIT_BREAKER_THRESHOLD} failures`,
        false
      );
      if (this.circuitBreakerHandler) {
        this.circuitBreakerHandler(pluginId, errorMessage);
      } else {
        this.toastHandler?.(
          `Plugin "${pluginId}" tripped circuit breaker (${errorMessage})`,
          "error"
        );
      }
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

    const startHostGen = this.hostGeneration;
    const startPluginGen = this.pluginGenerations.get(plugin.id) ?? 0;

    const loadPromise = (async () => {
      const source = await this.deps.fetchScript(plugin.id);
      if (
        this.hostGeneration !== startHostGen ||
        (this.pluginGenerations.get(plugin.id) ?? 0) !== startPluginGen ||
        this.isTripped(plugin.id)
      ) {
        throw new CancelledWorkerLoadError(
          `Plugin '${plugin.id}' worker load cancelled`
        );
      }
      const bootstrap = buildWorkerBootstrapScript(
        source,
        plugin.settings ?? {},
        plugin.i18n ?? {},
        this.currentLocale
      );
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
      this.appendLog(plugin.id, "info", "Worker started", false);
      this.emitChange();
      return entry;
    })().catch((err) => {
      if (err instanceof CancelledWorkerLoadError) {
        throw err;
      }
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

    if (msg.type === "plugin-log") {
      const rawLevel = String(msg.level ?? "info").toLowerCase();
      const level: PluginLogLevel =
        rawLevel === "debug" ||
        rawLevel === "warn" ||
        rawLevel === "error" ||
        rawLevel === "info"
          ? rawLevel
          : "info";
      this.appendLog(pluginId, level, String(msg.message ?? ""));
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
      case "fs.readBytes": {
        const path = String(params.path ?? "");
        const offset =
          typeof params.offset === "number" ? params.offset : undefined;
        const length =
          typeof params.length === "number" ? params.length : undefined;
        return this.deps.fsReadBytes(plugin.id, path, offset, length);
      }
      case "fs.copy": {
        const sources = Array.isArray(params.sources)
          ? params.sources.map((s) => String(s))
          : [];
        const destDir = String(params.destDir ?? "");
        return this.deps.fsCopy(plugin.id, sources, destDir);
      }
      case "fs.move": {
        const sources = Array.isArray(params.sources)
          ? params.sources.map((s) => String(s))
          : [];
        const destDir = String(params.destDir ?? "");
        return this.deps.fsMove(plugin.id, sources, destDir);
      }
      case "fs.trash": {
        const paths = Array.isArray(params.paths)
          ? params.paths.map((p) => String(p))
          : [];
        return this.deps.fsTrash(plugin.id, paths);
      }
      case "storage.get": {
        const key = String(params.key ?? "");
        return this.deps.storageGet(plugin.id, key);
      }
      case "storage.set": {
        const key = String(params.key ?? "");
        return this.deps.storageSet(plugin.id, key, params.value ?? null);
      }
      case "storage.delete": {
        const key = String(params.key ?? "");
        return this.deps.storageDelete(plugin.id, key);
      }
      case "workspace.getActivePane": {
        if (!this.workspaceBridge) {
          throw new Error("Workspace bridge is not ready");
        }
        return this.workspaceBridge.getSnapshot().activePane;
      }
      case "workspace.getCurrentPath": {
        if (!this.workspaceBridge) {
          throw new Error("Workspace bridge is not ready");
        }
        const paneId =
          typeof params.paneId === "string" ? (params.paneId as PaneId) : undefined;
        return this.workspaceBridge.getSnapshot(paneId).currentPath;
      }
      case "workspace.getSelection": {
        if (!this.workspaceBridge) {
          throw new Error("Workspace bridge is not ready");
        }
        const paneId =
          typeof params.paneId === "string" ? (params.paneId as PaneId) : undefined;
        return this.workspaceBridge.getSnapshot(paneId).selection;
      }
      case "workspace.getViewMode": {
        if (!this.workspaceBridge) {
          throw new Error("Workspace bridge is not ready");
        }
        const paneId =
          typeof params.paneId === "string" ? (params.paneId as PaneId) : undefined;
        return this.workspaceBridge.getSnapshot(paneId).viewMode;
      }
      case "workspace.navigate": {
        if (!this.workspaceBridge) {
          throw new Error("Workspace bridge is not ready");
        }
        const path = String(params.path ?? "");
        const paneId =
          typeof params.paneId === "string" ? (params.paneId as PaneId) : undefined;
        await this.workspaceBridge.navigate(path, paneId);
        return null;
      }
      case "workspace.openTab": {
        if (!this.workspaceBridge) {
          throw new Error("Workspace bridge is not ready");
        }
        const path = String(params.path ?? "");
        const paneId =
          typeof params.paneId === "string" ? (params.paneId as PaneId) : undefined;
        const activate =
          typeof params.activate === "boolean" ? params.activate : true;
        await this.workspaceBridge.openTab(path, paneId, activate);
        return null;
      }
      case "workspace.refresh": {
        if (!this.workspaceBridge) {
          throw new Error("Workspace bridge is not ready");
        }
        const paneId =
          typeof params.paneId === "string" ? (params.paneId as PaneId) : undefined;
        await this.workspaceBridge.refresh(paneId);
        return null;
      }
      case "ui.showInput": {
        if (!this.dialogBridge) {
          throw new Error("Dialog bridge is not ready");
        }
        const tracker = this.ensureTracker(plugin.id);
        const now = this.deps.now();
        if (this.activeDialogPluginId !== null) {
          throw new Error("Another plugin dialog is already active");
        }
        if (now - tracker.lastDialogAt < DIALOG_COOLDOWN_MS) {
          throw new Error("Plugin dialog rate limit exceeded");
        }
        this.activeDialogPluginId = plugin.id;
        try {
          return await this.dialogBridge.showInput({
            title: String(params.title ?? plugin.name).slice(0, 120),
            placeholder:
              typeof params.placeholder === "string"
                ? params.placeholder.slice(0, 160)
                : undefined,
            initialValue:
              typeof params.initialValue === "string"
                ? params.initialValue.slice(0, 500)
                : undefined,
          });
        } finally {
          tracker.lastDialogAt = this.deps.now();
          if (this.activeDialogPluginId === plugin.id) {
            this.activeDialogPluginId = null;
          }
        }
      }
      case "ui.showConfirm": {
        if (!this.dialogBridge) {
          throw new Error("Dialog bridge is not ready");
        }
        const tracker = this.ensureTracker(plugin.id);
        const now = this.deps.now();
        if (this.activeDialogPluginId !== null) {
          throw new Error("Another plugin dialog is already active");
        }
        if (now - tracker.lastDialogAt < DIALOG_COOLDOWN_MS) {
          throw new Error("Plugin dialog rate limit exceeded");
        }
        this.activeDialogPluginId = plugin.id;
        try {
          return await this.dialogBridge.showConfirm({
            title: String(params.title ?? plugin.name).slice(0, 120),
            message: String(params.message ?? "").slice(0, 500),
            danger: typeof params.danger === "boolean" ? params.danger : false,
          });
        } finally {
          tracker.lastDialogAt = this.deps.now();
          if (this.activeDialogPluginId === plugin.id) {
            this.activeDialogPluginId = null;
          }
        }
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

  async invokeSubmenu(
    plugin: PluginRecord,
    actionId: string,
    context: PluginActionContext,
    timeoutMs?: number,
    signal?: AbortSignal
  ): Promise<PluginDynamicSubmenuItem[]> {
    const rawTimeout =
      typeof timeoutMs === "number" && Number.isFinite(timeoutMs)
        ? timeoutMs
        : this.deps.submenuTimeoutMs;
    const effectiveTimeout = Math.min(
      MAX_SUBMENU_TIMEOUT_MS,
      Math.max(MIN_SUBMENU_TIMEOUT_MS, Math.round(rawTimeout))
    );
    const res = await this.callWorker<PluginDynamicSubmenuItem[] | null>(
      plugin,
      { type: "invoke-submenu", actionId, context },
      effectiveTimeout,
      signal
    );
    if (!Array.isArray(res)) return [];
    const normalized: PluginDynamicSubmenuItem[] = [];
    for (const item of res) {
      if (normalized.length >= MAX_SUBMENU_ITEMS) break;
      if (!item || typeof item !== "object") continue;
      if (item.kind === "divider") {
        normalized.push({ kind: "divider" });
      } else if (
        typeof item.id === "string" &&
        item.id.trim() &&
        typeof item.title === "string" &&
        item.title.trim()
      ) {
        normalized.push({
          kind: "item",
          id: item.id.trim(),
          title: item.title.trim().slice(0, 160),
          disabled: Boolean(item.disabled),
          danger: Boolean(item.danger),
          shortcut:
            typeof item.shortcut === "string"
              ? item.shortcut.slice(0, 40)
              : undefined,
          payload: item.payload,
        });
      }
    }
    return normalized;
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

  async invokeSearch(
    plugin: PluginRecord,
    providerId: string,
    query: string,
    cwd: string,
    signal?: AbortSignal
  ): Promise<PluginSearchResultItem[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const res = await this.callWorker<PluginSearchResultItem[] | null>(
      plugin,
      { type: "invoke-search", providerId, query: trimmed, cwd },
      this.deps.searchTimeoutMs,
      signal
    );
    if (!Array.isArray(res)) return [];
    return res
      .filter(
        (item): item is PluginSearchResultItem =>
          Boolean(item) &&
          typeof item.path === "string" &&
          item.path.trim().length > 0 &&
          typeof item.name === "string"
      )
      .slice(0, MAX_SEARCH_RESULTS);
  }
}

export const pluginWorkerHost = new PluginWorkerHost();

export const subscribeWorkerHost = (listener: () => void): (() => void) =>
  pluginWorkerHost.subscribe(listener);

export const getWorkerHostSnapshot = (): Readonly<
  Record<string, PluginWorkerStats>
> => pluginWorkerHost.getSnapshot();

export const getTrippedPluginIdsSnapshot = (): ReadonlySet<string> =>
  pluginWorkerHost.getTrippedSnapshot();

class CancelledWorkerLoadError extends Error {}
