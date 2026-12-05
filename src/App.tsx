import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Pane } from "./components/layout/Pane";
import { Sidebar } from "./components/layout/Sidebar";
import { TitleBar } from "./components/layout/TitleBar";
import { ConfirmDialog } from "./components/overlays/ConfirmDialog";
import { ContextMenu } from "./components/overlays/ContextMenu";
import { InputDialog } from "./components/overlays/InputDialog";

const QuickPreview = lazy(() =>
  import("./components/overlays/QuickPreview").then((m) => ({
    default: m.QuickPreview,
  }))
);
const SettingsModal = lazy(() =>
  import("./components/overlays/SettingsModal").then((m) => ({
    default: m.SettingsModal,
  }))
);
import { useFileDrag } from "./hooks/useFileDrag";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import { formatMessage, getDictionary } from "./i18n";
import {
  deleteSelectedPaths,
  refreshBothPanes,
  sortAndFilterEntries,
} from "./lib/fileActions";
import { getPathCapabilities } from "./lib/directoryProvider";
import { isVirtualPath, normalizeFolderKey } from "./lib/folderPrefs";
import { getVisiblePanes } from "./lib/paneLayout";
import { SPLIT_CENTER_RATIO, computeAxisSplitRatio } from "./lib/splitSnap";
import { api } from "./lib/tauri";
import type {
  PluginConfirmDialogRequest,
  PluginInputDialogRequest,
} from "./plugins/types";
import { pluginWorkerHost } from "./plugins/workerHost";
import { useAppStore } from "./stores/useAppStore";
import type { PaneId, SettingsTab, UpdateProgress } from "./types";

const DragBadge: React.FC = React.memo(() => {
  const dragState = useAppStore((s) => s.dragState);
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);
  if (!dragState?.active || dragState.handedOffToOs) return null;
  return (
    <div
      id="swiftpane-drag-badge"
      style={{
        left: 0,
        top: 0,
        transform: `translate3d(${dragState.x + 14}px, ${dragState.y + 14}px, 0)`,
      }}
      className="fixed z-50 pointer-events-none px-3 py-1.5 rounded-lg bg-[var(--accent)] text-white text-[12px] font-medium shadow-lg"
    >
      {formatMessage(
        dragState.hoverPinSection ? t.dialogs.dragPinItemsCount : t.dialogs.dragItemsCount,
        { count: dragState.paths.length }
      )}
    </div>
  );
});

export function App() {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const theme = useAppStore((s) => s.theme);
  const paneLayout = useAppStore((s) => s.paneLayout);
  const splitRatio = useAppStore((s) => s.splitRatio);
  const setSplitRatio = useAppStore((s) => s.setSplitRatio);
  const verticalSplitRatio = useAppStore((s) => s.verticalSplitRatio);
  const setVerticalSplitRatio = useAppStore((s) => s.setVerticalSplitRatio);
  const minimizeToTray = useAppStore((s) => s.minimizeToTray);
  const globalShortcut = useAppStore((s) => s.globalShortcut);
  const loadSystemSidebar = useAppStore((s) => s.loadSystemSidebar);
  const previewTarget = useAppStore((s) => s.previewTarget);
  const toastMessage = useAppStore((s) => s.toastMessage);

  const [splitDrag, setSplitDrag] = useState<{
    axis: "x" | "y";
    ratio: number;
    snapped: boolean;
  } | null>(null);
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const [newItemDialog, setNewItemDialog] = useState<"folder" | "file" | null>(null);
  const [permDeletePaths, setPermDeletePaths] = useState<string[] | null>(null);
  const [pluginInputDialog, setPluginInputDialog] =
    useState<PluginInputDialogRequest | null>(null);
  const [pluginConfirmDialog, setPluginConfirmDialog] =
    useState<PluginConfirmDialogRequest | null>(null);
  const [focusAddressSignal, setFocusAddressSignal] = useState(0);
  const [focusFilterSignal, setFocusFilterSignal] = useState(0);
  const [refreshSignal, setRefreshSignal] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const splitResizeCleanupRef = useRef<(() => void) | null>(null);
  const pluginInputDialogRef = useRef<PluginInputDialogRequest | null>(null);
  pluginInputDialogRef.current = pluginInputDialog;
  const pluginConfirmDialogRef = useRef<PluginConfirmDialogRequest | null>(null);
  pluginConfirmDialogRef.current = pluginConfirmDialog;

  useEffect(() => () => splitResizeCleanupRef.current?.(), []);

  // Sync light/dark theme class on <html>
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = theme === "dark" || (theme === "system" && mq.matches);
      document.documentElement.classList.toggle("dark", dark);
      pluginWorkerHost.broadcastEvent("themeChange", { theme, isDark: dark });
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);

  // Sync <html lang> and tray context menu labels with active locale
  useEffect(() => {
    document.documentElement.lang = locale;
    void api.setTrayLabels(t.tray.show, t.tray.quit).catch(() => {});
    pluginWorkerHost.broadcastEvent("localeChange", { locale });
  }, [locale, t.tray.show, t.tray.quit]);

  // Reveal main window immediately after first commit without waiting on throttled hidden rAF ticks
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void api.revealMainWindow().catch(() => {});
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  // Initial system sidebar load & sync backend settings
  useEffect(() => {
    void loadSystemSidebar();
    void useAppStore.getState().loadPlugins();
    void api.setMinimizeToTray(minimizeToTray).catch(() => {});
    void api.setGlobalShortcut(globalShortcut).catch(() => {});
  }, []);

  // Wire plugin workspace/dialog bridges and coalesced workspace/fs events
  useEffect(() => {
    pluginWorkerHost.setWorkspaceBridge({
      getSnapshot: (paneId) => {
        const state = useAppStore.getState();
        const targetPane = paneId ?? state.activePane;
        const tab = state.getActiveTab(targetPane);
        const runtime = state.paneRuntime[targetPane];
        return {
          activePane: state.activePane,
          currentPath: tab.path,
          selection: [...runtime.selectedPaths],
          viewMode: tab.viewMode ?? state.defaultViewMode,
        };
      },
      navigate: async (path, paneId) => {
        const state = useAppStore.getState();
        await state.navigatePane(paneId ?? state.activePane, path, true);
      },
      openTab: async (path, paneId, activate = true) => {
        const state = useAppStore.getState();
        await state.openNewTab(paneId ?? state.activePane, path, activate);
      },
      refresh: async (paneId) => {
        const state = useAppStore.getState();
        await state.refreshPane(paneId ?? state.activePane);
      },
    });

    pluginWorkerHost.setDialogBridge({
      showInput: (opts) =>
        new Promise<string | null>((resolve) => {
          setPluginInputDialog({
            title: opts.title,
            placeholder: opts.placeholder,
            initialValue: opts.initialValue,
            resolve,
          });
        }),
      showConfirm: (opts) =>
        new Promise<boolean>((resolve) => {
          setPluginConfirmDialog({
            title: opts.title,
            message: opts.message,
            danger: opts.danger,
            resolve,
          });
        }),
    });

    const initial = useAppStore.getState();
    const initTab = initial.getActiveTab(initial.activePane);
    let prevPath = `${initial.activePane}\0${initTab.path}`;
    let prevSelection = `${initial.activePane}\0${initial.paneRuntime[initial.activePane].selectedPaths.join("\0")}`;
    let prevFsRevision = initial.fsRevision;

    const unsubStore = useAppStore.subscribe((state) => {
      const pid = state.activePane;
      const tab = state.getActiveTab(pid);
      const runtime = state.paneRuntime[pid];

      const pathKey = `${pid}\0${tab.path}`;
      if (pathKey !== prevPath) {
        prevPath = pathKey;
        pluginWorkerHost.broadcastEvent("navigate", { paneId: pid, path: tab.path });
      }

      const selKey = `${pid}\0${runtime.selectedPaths.join("\0")}`;
      if (selKey !== prevSelection) {
        prevSelection = selKey;
        pluginWorkerHost.broadcastEvent("selectionChange", {
          paneId: pid,
          paths: [...runtime.selectedPaths],
        });
      }

      if (state.fsRevision !== prevFsRevision) {
        prevFsRevision = state.fsRevision;
        pluginWorkerHost.broadcastEvent("fsChange", {
          path: state.lastFsChangedPath,
        });
      }
    });

    return () => {
      unsubStore();
      if (pluginInputDialogRef.current) {
        pluginInputDialogRef.current.resolve(null);
        pluginInputDialogRef.current = null;
      }
      if (pluginConfirmDialogRef.current) {
        pluginConfirmDialogRef.current.resolve(false);
        pluginConfirmDialogRef.current = null;
      }
      pluginWorkerHost.setWorkspaceBridge(null);
      pluginWorkerHost.setDialogBridge(null);
    };
  }, []);

  // Delayed silent update check on startup
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (useAppStore.getState().autoCheckUpdates) {
        void useAppStore.getState().checkForUpdates({ silent: true });
      }
    }, 3000);
    return () => window.clearTimeout(timer);
  }, []);

  // Listen to backend self-update download/install progress events
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void listen<UpdateProgress>("update:progress", (event) => {
      useAppStore.getState().setUpdateProgress(event.payload);
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlisten = fn;
      }
    });
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  // Listen to backend ReadDirectoryChangesW fs:changed events
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void listen<{ paneIds: PaneId[]; path: string }>("fs:changed", (event) => {
      const store = useAppStore.getState();
      const { paneIds, path } = event.payload;
      const targetKey = normalizeFolderKey(path);
      const visibleSet = new Set(getVisiblePanes(store.paneLayout));
      const panesToRefresh = paneIds.filter((pid) => {
        if (!visibleSet.has(pid)) return false;
        const tab = store.getActiveTab(pid);
        return (
          tab &&
          normalizeFolderKey(tab.path) === targetKey &&
          store.shouldHandleFsEvent(pid, path)
        );
      });
      if (panesToRefresh.length === 0) return;

      for (const pid of panesToRefresh) {
        void store.refreshPane(pid);
      }
      store.notifyFsChanged(path);
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlisten = fn;
      }
    });
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  // Listen to backend WM_DEVICECHANGE / logical drive changes
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void listen("drives:changed", () => {
      void useAppStore.getState().refreshDrives();
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlisten = fn;
      }
    });
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  const { handleStartPointerDrag } = useFileDrag();

  const onFocusAddress = useCallback(() => setFocusAddressSignal((n) => n + 1), []);
  const onFocusFilter = useCallback(() => setFocusFilterSignal((n) => n + 1), []);
  const onRefreshPane = useCallback(() => setRefreshSignal((n) => n + 1), []);
  const onOpenNewFolder = useCallback(() => setNewItemDialog("folder"), []);
  const onOpenNewFile = useCallback(() => setNewItemDialog("file"), []);
  const onOpenSettings = useCallback(() => setSettingsTab("general"), []);
  const onCustomizeToolbar = useCallback(() => setSettingsTab("toolbar"), []);
  const onCustomizeColumns = useCallback(() => setSettingsTab("columns"), []);
  const onRequestPermanentDelete = useCallback(
    (paths: string[]) => setPermDeletePaths(paths),
    []
  );

  useKeyboardShortcuts({
    modalOpen:
      settingsTab !== null ||
      newItemDialog !== null ||
      permDeletePaths !== null ||
      pluginInputDialog !== null ||
      pluginConfirmDialog !== null,
    onFocusAddress,
    onFocusFilter,
    onRefreshPane,
    onOpenNewFolder,
    onRequestPermanentDelete,
  });

  const startSplitResize = (axis: "x" | "y", e: React.MouseEvent) => {
    e.preventDefault();
    splitResizeCleanupRef.current?.();
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const containerSize = axis === "x" ? rect.width : rect.height;
    const containerStart = axis === "x" ? rect.left : rect.top;
    if (containerSize <= 0) return;

    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = axis === "x" ? "col-resize" : "row-resize";
    document.body.style.userSelect = "none";

    const currentRatio = axis === "x" ? splitRatio : verticalSplitRatio;
    const commitRatio = axis === "x" ? setSplitRatio : setVerticalSplitRatio;
    let latestRatio = currentRatio;
    let isSnapped = Math.abs(currentRatio - SPLIT_CENTER_RATIO) < 1e-6;
    let didMove = false;
    let rafId: number | null = null;

    const onMove = (ev: MouseEvent) => {
      didMove = true;
      const next = computeAxisSplitRatio({
        clientPos: axis === "x" ? ev.clientX : ev.clientY,
        containerStart,
        containerSize,
        wasSnapped: isSnapped,
        disableSnap: ev.altKey,
      });
      latestRatio = next.ratio;
      isSnapped = next.snapped;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          setSplitDrag({ axis, ratio: latestRatio, snapped: isSnapped });
        });
      }
    };
    const cleanup = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onFinish);
      window.removeEventListener("blur", onFinish);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      if (splitResizeCleanupRef.current === cleanup) {
        splitResizeCleanupRef.current = null;
      }
      setSplitDrag(null);
    };
    const onFinish = () => {
      cleanup();
      if (didMove) {
        commitRatio(latestRatio);
      }
    };
    splitResizeCleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onFinish);
    window.addEventListener("blur", onFinish);
  };

  const activeSplitRatio =
    splitDrag?.axis === "x" ? splitDrag.ratio : splitRatio;
  const activeVerticalRatio =
    splitDrag?.axis === "y" ? splitDrag.ratio : verticalSplitRatio;

  const renderPane = (paneId: PaneId) => (
    <Pane
      paneId={paneId}
      onStartPointerDrag={handleStartPointerDrag}
      onRequestNewFolder={onOpenNewFolder}
      onRequestNewFile={onOpenNewFile}
      onRequestPermanentDelete={onRequestPermanentDelete}
      onCustomizeToolbar={onCustomizeToolbar}
      onCustomizeColumns={onCustomizeColumns}
      focusAddressSignal={focusAddressSignal}
      focusFilterSignal={focusFilterSignal}
      refreshSignal={refreshSignal}
    />
  );

  const renderDivider = (axis: "x" | "y") => {
    const activeDrag = splitDrag?.axis === axis ? splitDrag : null;
    const isSnapped = Boolean(activeDrag?.snapped);
    const resetRatio =
      axis === "x"
        ? () => setSplitRatio(SPLIT_CENTER_RATIO)
        : () => setVerticalSplitRatio(SPLIT_CENTER_RATIO);

    return (
      <div
        role="separator"
        aria-orientation={axis === "x" ? "vertical" : "horizontal"}
        aria-label={t.app.splitResizerTitle}
        title={t.app.splitResizerTitle}
        onMouseDown={(e) => startSplitResize(axis, e)}
        onDoubleClick={resetRatio}
        className={`relative shrink-0 transition-colors ${
          axis === "x"
            ? "w-[5px] cursor-col-resize border-x"
            : "h-[5px] cursor-row-resize border-y"
        } ${
          isSnapped
            ? "bg-[var(--accent)] border-[var(--accent)]"
            : activeDrag
              ? "bg-[var(--accent)]/55 border-[var(--accent)]/40"
              : "bg-[var(--bg-app)] hover:bg-[var(--accent)]/40 border-[var(--border-subtle)]"
        }`}
      >
        {isSnapped && (
          <span className="pointer-events-none select-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-30 px-1.5 py-0.5 rounded bg-[var(--accent)] text-white text-[10px] font-semibold shadow-sm">
            50%
          </span>
        )}
      </div>
    );
  };

  const stepPreviewEntry = useCallback((delta: -1 | 1) => {
    const store = useAppStore.getState();
    const target = store.previewTarget;
    if (!target) return;
    const tab = store.getActiveTab(target.paneId);
    const list = sortAndFilterEntries(
      store.paneRuntime[target.paneId].entries,
      tab.filter,
      tab.sortField,
      tab.sortDirection,
      store.foldersFirst,
      getDictionary(store.locale),
      store.locale
    ).filter((e) => !e.isDir);
    if (list.length === 0) return;
    const idx = list.findIndex((e) => e.path === target.entry.path);
    const nextIdx = Math.max(0, Math.min(list.length - 1, idx + delta));
    const nextEntry = list[nextIdx];
    store.setPreviewTarget({ paneId: target.paneId, entry: nextEntry });
    store.setSelection(target.paneId, [nextEntry.path], nextEntry.path, nextEntry.path);
  }, []);

  const handleCreateItem = async (name: string) => {
    const mode = newItemDialog;
    setNewItemDialog(null);
    if (!mode) return;
    const store = useAppStore.getState();
    const paneId = store.activePane;
    const tab = store.getActiveTab(paneId);
    if (!tab || isVirtualPath(tab.path) || !getPathCapabilities(tab.path).write) return;
    try {
      if (mode === "folder") {
        await api.createFolder(tab.path, name);
      } else {
        await api.createFile(tab.path, name);
      }
      await refreshBothPanes();
    } catch (err) {
      store.showToast(String(err), "error");
    }
  };

  return (
    <div
      onContextMenu={(e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest("input, textarea, [contenteditable='true']")) {
          return;
        }
        e.preventDefault();
      }}
      className="h-screen w-screen flex flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]"
    >
      <TitleBar onOpenSettings={onOpenSettings} />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <Sidebar />

        <div
          ref={containerRef}
          className={`flex-1 flex min-w-0 min-h-0 overflow-hidden ${
            paneLayout === "dual-vertical" || paneLayout === "grid"
              ? "flex-col"
              : "flex-row"
          }`}
        >
          {paneLayout === "single" && (
            <div className="flex-1 flex min-w-0 min-h-0">
              {renderPane("left")}
            </div>
          )}

          {paneLayout === "dual-horizontal" && (
            <>
              <div
                style={{ width: `calc(${activeSplitRatio * 100}% - 2.5px)` }}
                className="flex shrink-0 min-w-0 min-h-0"
              >
                {renderPane("left")}
              </div>
              {renderDivider("x")}
              <div className="flex-1 flex min-w-0 min-h-0">
                {renderPane("right")}
              </div>
            </>
          )}

          {paneLayout === "dual-vertical" && (
            <>
              <div
                style={{ height: `calc(${activeVerticalRatio * 100}% - 2.5px)` }}
                className="flex shrink-0 min-w-0 min-h-0"
              >
                {renderPane("left")}
              </div>
              {renderDivider("y")}
              <div className="flex-1 flex min-w-0 min-h-0">
                {renderPane("right")}
              </div>
            </>
          )}

          {paneLayout === "grid" && (
            <>
              <div
                style={{ height: `calc(${activeVerticalRatio * 100}% - 2.5px)` }}
                className="flex shrink-0 min-w-0 min-h-0"
              >
                <div
                  style={{ width: `calc(${activeSplitRatio * 100}% - 2.5px)` }}
                  className="flex shrink-0 min-w-0 min-h-0"
                >
                  {renderPane("left")}
                </div>
                {renderDivider("x")}
                <div className="flex-1 flex min-w-0 min-h-0">
                  {renderPane("right")}
                </div>
              </div>
              {renderDivider("y")}
              <div className="flex-1 flex min-w-0 min-h-0">
                <div
                  style={{ width: `calc(${activeSplitRatio * 100}% - 2.5px)` }}
                  className="flex shrink-0 min-w-0 min-h-0"
                >
                  {renderPane("bottomLeft")}
                </div>
                {renderDivider("x")}
                <div className="flex-1 flex min-w-0 min-h-0">
                  {renderPane("bottomRight")}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <ContextMenu
        onRequestNewFolder={onOpenNewFolder}
        onRequestNewFile={onOpenNewFile}
        onRequestPermanentDelete={onRequestPermanentDelete}
      />

      {previewTarget && (
        <Suspense fallback={null}>
          <QuickPreview onStepEntry={stepPreviewEntry} />
        </Suspense>
      )}

      {settingsTab !== null && (
        <Suspense fallback={null}>
          <SettingsModal
            open
            initialTab={settingsTab}
            onClose={() => setSettingsTab(null)}
          />
        </Suspense>
      )}

      <InputDialog
        open={newItemDialog !== null}
        title={
          newItemDialog === "folder" ? t.dialogs.newFolderTitle : t.dialogs.newFileTitle
        }
        placeholder={
          newItemDialog === "folder"
            ? t.dialogs.newFolderPlaceholder
            : t.dialogs.newFilePlaceholder
        }
        initialValue={
          newItemDialog === "folder" ? t.dialogs.defaultNewFolder : t.dialogs.defaultNewFile
        }
        confirmLabel={t.dialogs.create}
        cancelLabel={t.dialogs.cancel}
        onConfirm={(val) => void handleCreateItem(val)}
        onClose={() => setNewItemDialog(null)}
      />

      <ConfirmDialog
        open={permDeletePaths !== null}
        title={t.dialogs.confirmDeleteTitle}
        message={formatMessage(t.dialogs.confirmDeleteCountMsg, {
          count: permDeletePaths?.length ?? 0,
        })}
        confirmLabel={t.dialogs.confirm}
        cancelLabel={t.dialogs.cancel}
        onConfirm={() => {
          const targets = permDeletePaths ?? [];
          setPermDeletePaths(null);
          void deleteSelectedPaths(targets, true);
        }}
        onClose={() => setPermDeletePaths(null)}
      />

      <InputDialog
        open={pluginInputDialog !== null}
        title={pluginInputDialog?.title ?? ""}
        placeholder={pluginInputDialog?.placeholder ?? ""}
        initialValue={pluginInputDialog?.initialValue ?? ""}
        confirmLabel={t.dialogs.confirm}
        cancelLabel={t.dialogs.cancel}
        onConfirm={(val) => {
          const req = pluginInputDialog;
          setPluginInputDialog(null);
          req?.resolve(val);
        }}
        onClose={() => {
          const req = pluginInputDialog;
          setPluginInputDialog(null);
          req?.resolve(null);
        }}
      />

      <ConfirmDialog
        open={pluginConfirmDialog !== null}
        title={pluginConfirmDialog?.title ?? ""}
        message={pluginConfirmDialog?.message ?? ""}
        danger={pluginConfirmDialog?.danger ?? false}
        confirmLabel={t.dialogs.confirm}
        cancelLabel={t.dialogs.cancel}
        onConfirm={() => {
          const req = pluginConfirmDialog;
          setPluginConfirmDialog(null);
          req?.resolve(true);
        }}
        onClose={() => {
          const req = pluginConfirmDialog;
          setPluginConfirmDialog(null);
          req?.resolve(false);
        }}
      />

      <DragBadge />

      {toastMessage && (
        <div
          className={`fixed bottom-8 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg text-[12.5px] font-medium shadow-[var(--shadow-menu)] ${
            toastMessage.kind === "error"
              ? "bg-[var(--danger)] text-white"
              : "bg-[var(--bg-menu)] text-[var(--text-primary)]"
          }`}
        >
          {toastMessage.text}
        </div>
      )}
    </div>
  );
}

export default App;
