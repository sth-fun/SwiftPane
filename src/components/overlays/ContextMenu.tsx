import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  AppWindow,
  Archive,
  ChevronRight,
  ClipboardCopy,
  ClipboardPaste,
  Columns2,
  Copy,
  Edit3,
  Eye,
  FilePlus,
  FolderOpen,
  FolderPlus,
  Info,
  Loader2,
  MoreHorizontal,
  Pin,
  PinOff,
  Puzzle,
  Scissors,
  SquareArrowOutUpRight,
  Terminal,
  Trash2,
} from "lucide-react";
import { formatMessage, getDictionary, getTerminalLabel } from "../../i18n";
import {
  copyPathsToClipboard,
  deleteSelectedPaths,
  performPaste,
  refreshBothPanes,
  setClipboardFiles,
} from "../../lib/fileActions";
import {
  buildArchiveUri,
  extractUriScheme,
  getPathCapabilities,
} from "../../lib/directoryProvider";
import {
  getPluginIdFromMenuItem,
  isPluginContextMenuItem,
  normalizeMenuEntries,
  resolveEffectiveContextMenuItems,
} from "../../lib/contextMenuItems";
import { isPathPinned } from "../../lib/folderPrefs";
import { openNativeMenuFromClient } from "../../lib/nativeMenu";
import { getOpenInOtherTarget } from "../../lib/paneLayout";
import { api } from "../../lib/tauri";
import {
  collectMatchingContextActions,
  getActiveContextMenuPlugins,
  groupContextMenuActions,
} from "../../plugins/registry";
import type {
  PluginContextMenuEntry,
  PluginDynamicSubmenuItem,
  ResolvedPluginAction,
} from "../../plugins/types";
import { runResolvedPluginAction } from "../../plugins/runAction";
import {
  getTrippedPluginIdsSnapshot,
  pluginWorkerHost,
  subscribeWorkerHost,
} from "../../plugins/workerHost";
import { useAppStore } from "../../stores/useAppStore";
import type { ContextMenuActionId } from "../../types";
import {
  PopupMenuContainer,
  PopupMenuDivider,
  PopupMenuItem,
} from "../common/PopupMenu";

interface ContextMenuProps {
  onRequestNewFolder: () => void;
  onRequestNewFile: () => void;
  onRequestPermanentDelete: (paths: string[]) => void;
}

type OpenPluginSubmenu =
  | {
      kind: "group";
      key: string;
      label: string;
      x: number;
      y: number;
      items: ResolvedPluginAction[];
    }
  | {
      kind: "dynamic";
      key: string;
      label: string;
      x: number;
      y: number;
      item: ResolvedPluginAction;
      loadingLabel: string | null;
      status: "loading" | "ready" | "timeout" | "error";
      items: PluginDynamicSubmenuItem[];
    };

export const ContextMenu: React.FC<ContextMenuProps> = ({
  onRequestNewFolder,
  onRequestNewFile,
  onRequestPermanentDelete,
}) => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const contextMenu = useAppStore((s) => s.contextMenu);
  const setContextMenu = useAppStore((s) => s.setContextMenu);
  const knownFolders = useAppStore((s) => s.knownFolders);
  const hiddenKnownIds = useAppStore((s) => s.hiddenKnownIds);
  const customPinned = useAppStore((s) => s.customPinned);
  const navigatePane = useAppStore((s) => s.navigatePane);
  const openNewTab = useAppStore((s) => s.openNewTab);
  const setPaneLayout = useAppStore((s) => s.setPaneLayout);
  const pinFolder = useAppStore((s) => s.pinFolder);
  const unpinFolder = useAppStore((s) => s.unpinFolder);
  const setRenamingPath = useAppStore((s) => s.setRenamingPath);
  const setPreviewTarget = useAppStore((s) => s.setPreviewTarget);
  const defaultTerminal = useAppStore((s) => s.defaultTerminal);
  const availableTerminals = useAppStore((s) => s.availableTerminals);
  const pluginsOverview = useAppStore((s) => s.pluginsOverview);
  const contextMenuItems = useAppStore((s) => s.contextMenuItems);
  const hiddenContextMenuPlugins = useAppStore(
    (s) => s.hiddenContextMenuPlugins
  );
  const showToast = useAppStore((s) => s.showToast);

  const [shiftHeld, setShiftHeld] = useState(false);
  const [openSubmenu, setOpenSubmenu] = useState<OpenPluginSubmenu | null>(null);
  const submenuCloseTimerRef = useRef<number | null>(null);
  const dynamicSubmenuAbortRef = useRef<AbortController | null>(null);
  const dynamicSubmenuSeqRef = useRef(0);
  const dynamicSubmenuCacheRef = useRef<Map<string, PluginDynamicSubmenuItem[]>>(
    new Map()
  );

  const abortDynamicSubmenuLoad = () => {
    dynamicSubmenuSeqRef.current += 1;
    if (dynamicSubmenuAbortRef.current) {
      dynamicSubmenuAbortRef.current.abort();
      dynamicSubmenuAbortRef.current = null;
    }
  };

  const cancelSubmenuClose = () => {
    if (submenuCloseTimerRef.current !== null) {
      window.clearTimeout(submenuCloseTimerRef.current);
      submenuCloseTimerRef.current = null;
    }
  };

  const scheduleSubmenuClose = () => {
    cancelSubmenuClose();
    submenuCloseTimerRef.current = window.setTimeout(() => {
      submenuCloseTimerRef.current = null;
      abortDynamicSubmenuLoad();
      setOpenSubmenu(null);
    }, 120);
  };

  useEffect(() => {
    if (!contextMenu) {
      cancelSubmenuClose();
      abortDynamicSubmenuLoad();
      dynamicSubmenuCacheRef.current.clear();
      setOpenSubmenu(null);
      return;
    }
    setShiftHeld(false);
    cancelSubmenuClose();
    abortDynamicSubmenuLoad();
    dynamicSubmenuCacheRef.current.clear();
    setOpenSubmenu(null);
    const close = () => setContextMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "Shift") setShiftHeld(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Shift") setShiftHeld(false);
    };
    const onBlur = () => setShiftHeld(false);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    window.addEventListener("resize", close);
    return () => {
      cancelSubmenuClose();
      abortDynamicSubmenuLoad();
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("resize", close);
    };
  }, [contextMenu, setContextMenu]);

  useEffect(() => {
    dynamicSubmenuCacheRef.current.clear();
    abortDynamicSubmenuLoad();
    setOpenSubmenu((prev) => (prev?.kind === "dynamic" ? null : prev));
  }, [locale, pluginsOverview]);

  const trippedIds = useSyncExternalStore(
    subscribeWorkerHost,
    getTrippedPluginIdsSnapshot
  );

  if (!contextMenu) return null;

  const { paneId, cwd, entries, isBlankArea } = contextMenu;
  const single = entries.length === 1 ? entries[0] : null;
  const isFolderTarget = isBlankArea || Boolean(single?.isDir);
  const folderTargetPath = single?.isDir ? single.path : cwd;
  const paths = entries.map((e) => e.path);
  const targetPaths = paths.length > 0 ? paths : [cwd];
  const cwdCaps = getPathCapabilities(cwd);
  const folderCaps = getPathCapabilities(folderTargetPath);
  const targetCaps = getPathCapabilities(single ? single.path : cwd);
  const canRemoveTargets = targetCaps.delete || targetCaps.trash;
  const isPinned = Boolean(
    single?.isDir &&
      isPathPinned(single.path, knownFolders, hiddenKnownIds, customPinned)
  );
  const activeTerminal = availableTerminals.find(
    (item) => item.id === defaultTerminal
  );
  const openTerminalLabel = activeTerminal
    ? formatMessage(t.contextMenu.openTerminalTemplate, {
        terminal: getTerminalLabel(activeTerminal, t),
      })
    : t.contextMenu.openTerminal;

  const closeAndRun = (fn: () => void | Promise<void>) => {
    setContextMenu(null);
    void fn();
  };

  const runPluginAction = (
    item: ResolvedPluginAction,
    extra?: { submenuItemId?: string; payload?: unknown }
  ) => {
    const actionCtx = {
      cwd,
      paths: targetPaths,
      isBlankArea,
      ...(extra ?? {}),
    };
    const pluginRecord = pluginsOverview?.plugins.find(
      (p) => p.id === item.pluginId
    );
    return closeAndRun(() =>
      runResolvedPluginAction(item, pluginRecord, actionCtx, t, showToast)
    );
  };

  const singleCaps = single ? getPathCapabilities(single.path) : null;
  const canBrowseZip = Boolean(
    !isBlankArea &&
      single &&
      !single.isDir &&
      single.extension.toLowerCase() === "zip" &&
      extractUriScheme(single.path) === null
  );

  const pluginEntries = groupContextMenuActions(
    collectMatchingContextActions(
      pluginsOverview,
      {
        isBlankArea,
        entries,
        cwd,
      },
      trippedIds,
      locale
    )
  );

  const computeSubmenuPosition = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const subWidth = 224;
    const x =
      rect.right + subWidth + 8 <= window.innerWidth
        ? rect.right - 2
        : Math.max(8, rect.left - subWidth + 2);
    return { x, y: rect.top - 4 };
  };

  const openGroupSubmenu = (
    groupEntry: Extract<PluginContextMenuEntry, { kind: "group" }>,
    el: HTMLElement
  ) => {
    cancelSubmenuClose();
    abortDynamicSubmenuLoad();
    const { x, y } = computeSubmenuPosition(el);
    setOpenSubmenu({
      kind: "group",
      key: groupEntry.key,
      label: groupEntry.label,
      x,
      y,
      items: groupEntry.items,
    });
  };

  const openDynamicSubmenu = (
    entry: Extract<PluginContextMenuEntry, { kind: "dynamic-submenu" }>,
    el: HTMLElement
  ) => {
    cancelSubmenuClose();
    if (
      openSubmenu?.kind === "dynamic" &&
      openSubmenu.key === entry.key &&
      (openSubmenu.status === "loading" || openSubmenu.status === "ready")
    ) {
      return;
    }

    const { x, y } = computeSubmenuPosition(el);
    const cached = dynamicSubmenuCacheRef.current.get(entry.key);
    if (cached) {
      abortDynamicSubmenuLoad();
      setOpenSubmenu({
        kind: "dynamic",
        key: entry.key,
        label: entry.label,
        x,
        y,
        item: entry.item,
        loadingLabel: entry.loadingLabel,
        status: "ready",
        items: cached,
      });
      return;
    }

    const pluginRecord = pluginsOverview?.plugins.find(
      (p) => p.id === entry.item.pluginId
    );
    if (!pluginRecord) {
      abortDynamicSubmenuLoad();
      setOpenSubmenu({
        kind: "dynamic",
        key: entry.key,
        label: entry.label,
        x,
        y,
        item: entry.item,
        loadingLabel: entry.loadingLabel,
        status: "error",
        items: [],
      });
      return;
    }

    abortDynamicSubmenuLoad();
    const seq = dynamicSubmenuSeqRef.current;
    const controller = new AbortController();
    dynamicSubmenuAbortRef.current = controller;

    setOpenSubmenu({
      kind: "dynamic",
      key: entry.key,
      label: entry.label,
      x,
      y,
      item: entry.item,
      loadingLabel: entry.loadingLabel,
      status: "loading",
      items: [],
    });

    const actionCtx = {
      cwd,
      paths: targetPaths,
      isBlankArea,
    };

    void pluginWorkerHost
      .invokeSubmenu(
        pluginRecord,
        entry.item.action.id,
        actionCtx,
        entry.timeoutMs ?? undefined,
        controller.signal
      )
      .then((items) => {
        if (seq !== dynamicSubmenuSeqRef.current || controller.signal.aborted) {
          return;
        }
        dynamicSubmenuCacheRef.current.set(entry.key, items);
        setOpenSubmenu({
          kind: "dynamic",
          key: entry.key,
          label: entry.label,
          x,
          y,
          item: entry.item,
          loadingLabel: entry.loadingLabel,
          status: "ready",
          items,
        });
      })
      .catch((err) => {
        if (seq !== dynamicSubmenuSeqRef.current || controller.signal.aborted) {
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        const isTimeout = /timed out/i.test(msg);
        setOpenSubmenu({
          kind: "dynamic",
          key: entry.key,
          label: entry.label,
          x,
          y,
          item: entry.item,
          loadingLabel: entry.loadingLabel,
          status: isTimeout ? "timeout" : "error",
          items: [],
        });
      });
  };

  const renderPluginEntry = (entry: PluginContextMenuEntry) => {
    if (entry.kind === "action") {
      return (
        <PopupMenuItem
          key={entry.key}
          icon={<Puzzle className="w-3.5 h-3.5" />}
          label={entry.item.action.title}
          onClick={() => runPluginAction(entry.item)}
        />
      );
    }

    const isExpanded =
      openSubmenu?.key === entry.key &&
      (openSubmenu.kind === "group" ||
        openSubmenu.status !== "loading" ||
        Boolean(openSubmenu.loadingLabel));

    const handleOpen = (el: HTMLElement) => {
      if (entry.kind === "group") {
        openGroupSubmenu(entry, el);
      } else {
        openDynamicSubmenu(entry, el);
      }
    };

    return (
      <button
        key={entry.key}
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={isExpanded}
        onMouseEnter={(e) => handleOpen(e.currentTarget)}
        onMouseLeave={scheduleSubmenuClose}
        onClick={(e) => {
          e.stopPropagation();
          handleOpen(e.currentTarget);
        }}
        className={`w-full flex items-center justify-between gap-4 px-2.5 py-1.5 rounded-[5px] text-[12.5px] transition-colors text-[var(--text-primary)] ${
          isExpanded ? "bg-[var(--bg-hover)]" : "hover:bg-[var(--bg-hover)]"
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <span className="w-4 h-4 flex items-center justify-center shrink-0 text-[var(--text-secondary)]">
            <Puzzle className="w-3.5 h-3.5" />
          </span>
          <span className="truncate">{entry.label}</span>
        </span>
        <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
      </button>
    );
  };

  const renderBuiltinItem = (id: ContextMenuActionId): React.ReactNode | null => {
    switch (id) {
      case "open":
        if (isBlankArea || !single || !singleCaps) return null;
        return (
          <PopupMenuItem
            key="open"
            icon={<FolderOpen className="w-3.5 h-3.5" />}
            label={t.contextMenu.open}
            shortcut="Enter"
            onClick={() =>
              closeAndRun(() => {
                if (single.isDir) {
                  void navigatePane(paneId, single.path, true);
                } else if (!singleCaps.openExternal) {
                  setPreviewTarget({ paneId, entry: single });
                } else {
                  void api
                    .openItem(single.path)
                    .catch((e) => showToast(String(e), "error"));
                }
              })
            }
          />
        );
      case "browse-archive":
        if (!canBrowseZip || !single) return null;
        return (
          <PopupMenuItem
            key="browse-archive"
            icon={<Archive className="w-3.5 h-3.5" />}
            label={t.contextMenu.browseArchive}
            onClick={() =>
              closeAndRun(
                () => void navigatePane(paneId, buildArchiveUri(single.path), true)
              )
            }
          />
        );
      case "open-with":
        if (isBlankArea || !single || single.isDir || !singleCaps?.openExternal) {
          return null;
        }
        return (
          <PopupMenuItem
            key="open-with"
            icon={<AppWindow className="w-3.5 h-3.5" />}
            label={t.contextMenu.openWith}
            onClick={() =>
              closeAndRun(() => {
                void api
                  .openWith(single.path)
                  .catch((e) => showToast(String(e), "error"));
              })
            }
          />
        );
      case "quick-preview":
        if (isBlankArea || !single || single.isDir) return null;
        return (
          <PopupMenuItem
            key="quick-preview"
            icon={<Eye className="w-3.5 h-3.5" />}
            label={t.contextMenu.quickPreview}
            shortcut="Space"
            onClick={() =>
              closeAndRun(() => setPreviewTarget({ paneId, entry: single }))
            }
          />
        );
      case "open-other-pane":
        if (isBlankArea || !single?.isDir) return null;
        return (
          <PopupMenuItem
            key="open-other-pane"
            icon={<Columns2 className="w-3.5 h-3.5" />}
            label={t.contextMenu.openOtherPane}
            onClick={() =>
              closeAndRun(() => {
                const currentLayout = useAppStore.getState().paneLayout;
                const { nextLayout, targetPane } = getOpenInOtherTarget(
                  currentLayout,
                  paneId
                );
                if (currentLayout !== nextLayout) {
                  setPaneLayout(nextLayout);
                }
                void navigatePane(targetPane, single.path, true);
              })
            }
          />
        );
      case "open-new-tab":
        if (isBlankArea || !single?.isDir) return null;
        return (
          <PopupMenuItem
            key="open-new-tab"
            icon={<SquareArrowOutUpRight className="w-3.5 h-3.5" />}
            label={t.contextMenu.openNewTab}
            onClick={() =>
              closeAndRun(() => openNewTab(paneId, single.path, true))
            }
          />
        );
      case "cut":
        if (isBlankArea || entries.length === 0 || !canRemoveTargets) return null;
        return (
          <PopupMenuItem
            key="cut"
            icon={<Scissors className="w-3.5 h-3.5" />}
            label={t.contextMenu.cut}
            shortcut="Ctrl+X"
            onClick={() => closeAndRun(() => setClipboardFiles(paths, true))}
          />
        );
      case "copy":
        if (isBlankArea || entries.length === 0) return null;
        return (
          <PopupMenuItem
            key="copy"
            icon={<Copy className="w-3.5 h-3.5" />}
            label={t.contextMenu.copy}
            shortcut="Ctrl+C"
            onClick={() => closeAndRun(() => setClipboardFiles(paths, false))}
          />
        );
      case "paste":
        if (!isFolderTarget || !folderCaps.write) return null;
        return (
          <PopupMenuItem
            key="paste"
            icon={<ClipboardPaste className="w-3.5 h-3.5" />}
            label={t.contextMenu.paste}
            shortcut="Ctrl+V"
            onClick={() => closeAndRun(() => performPaste(folderTargetPath))}
          />
        );
      case "copy-path":
        return (
          <PopupMenuItem
            key="copy-path"
            icon={<ClipboardCopy className="w-3.5 h-3.5" />}
            label={t.contextMenu.copyPath}
            shortcut="Ctrl+Shift+C"
            onClick={() => closeAndRun(() => copyPathsToClipboard(targetPaths))}
          />
        );
      case "open-terminal":
        if (!isFolderTarget || !folderCaps.openTerminal) return null;
        return (
          <PopupMenuItem
            key="open-terminal"
            icon={<Terminal className="w-3.5 h-3.5" />}
            label={openTerminalLabel}
            onClick={() =>
              closeAndRun(() =>
                api
                  .openInTerminal(folderTargetPath, defaultTerminal)
                  .catch((err) => showToast(String(err), "error"))
              )
            }
          />
        );
      case "pin-sidebar":
        if (!isFolderTarget || !single?.isDir) return null;
        return (
          <PopupMenuItem
            key="pin-sidebar"
            icon={
              isPinned ? (
                <PinOff className="w-3.5 h-3.5" />
              ) : (
                <Pin className="w-3.5 h-3.5" />
              )
            }
            label={
              isPinned
                ? t.contextMenu.unpinFromSidebar
                : t.contextMenu.pinToSidebar
            }
            onClick={() =>
              closeAndRun(() => {
                if (isPinned) unpinFolder(single.path);
                else pinFolder(single.name, single.path);
              })
            }
          />
        );
      case "new-folder":
        if (!isBlankArea || !cwdCaps.write) return null;
        return (
          <PopupMenuItem
            key="new-folder"
            icon={<FolderPlus className="w-3.5 h-3.5" />}
            label={t.contextMenu.newFolder}
            shortcut="Ctrl+Shift+N"
            onClick={() => closeAndRun(onRequestNewFolder)}
          />
        );
      case "new-file":
        if (!isBlankArea || !cwdCaps.write) return null;
        return (
          <PopupMenuItem
            key="new-file"
            icon={<FilePlus className="w-3.5 h-3.5" />}
            label={t.contextMenu.newFile}
            onClick={() => closeAndRun(onRequestNewFile)}
          />
        );
      case "rename":
        if (isBlankArea || entries.length === 0 || !single || !targetCaps.rename) {
          return null;
        }
        return (
          <PopupMenuItem
            key="rename"
            icon={<Edit3 className="w-3.5 h-3.5" />}
            label={t.contextMenu.rename}
            shortcut="F2"
            onClick={() =>
              closeAndRun(() => setRenamingPath({ paneId, path: single.path }))
            }
          />
        );
      case "delete":
        if (
          isBlankArea ||
          entries.length === 0 ||
          !canRemoveTargets ||
          !(targetCaps.delete || !shiftHeld)
        ) {
          return null;
        }
        return (
          <PopupMenuItem
            key="delete"
            icon={<Trash2 className="w-3.5 h-3.5" />}
            label={
              shiftHeld && targetCaps.delete
                ? t.contextMenu.deletePermanent
                : t.contextMenu.delete
            }
            shortcut={shiftHeld && targetCaps.delete ? "Shift+Del" : "Del"}
            danger={shiftHeld && targetCaps.delete}
            onClick={(e) => {
              const permanent = (shiftHeld || e.shiftKey) && targetCaps.delete;
              closeAndRun(() =>
                permanent
                  ? onRequestPermanentDelete(paths)
                  : deleteSelectedPaths(paths, false)
              );
            }}
          />
        );
      case "properties":
        if (!targetCaps.properties) return null;
        return (
          <PopupMenuItem
            key="properties"
            icon={<Info className="w-3.5 h-3.5" />}
            label={t.contextMenu.properties}
            shortcut="Alt+Enter"
            onClick={() =>
              closeAndRun(() =>
                api
                  .showProperties(targetPaths)
                  .then(refreshBothPanes)
                  .catch((err) => showToast(String(err), "error"))
              )
            }
          />
        );
      case "show-more-options":
        if (!targetCaps.nativeContextMenu) return null;
        return (
          <PopupMenuItem
            key="show-more-options"
            icon={<MoreHorizontal className="w-3.5 h-3.5" />}
            label={t.contextMenu.showMoreOptions}
            shortcut={t.contextMenu.shiftRightClick}
            onClick={() => {
              const cx = contextMenu.x;
              const cy = contextMenu.y;
              closeAndRun(() =>
                openNativeMenuFromClient(targetPaths, cx, cy, refreshBothPanes)
              );
            }}
          />
        );
    }
  };

  const getEntryPluginId = (entry: PluginContextMenuEntry): string =>
    (entry.kind === "action" || entry.kind === "dynamic-submenu"
      ? entry.item.pluginId
      : entry.items[0]?.pluginId ?? ""
    ).toLowerCase();

  const activeContextPluginIds = getActiveContextMenuPlugins(
    pluginsOverview,
    trippedIds
  ).map((p) => p.id);

  const effectiveItems = resolveEffectiveContextMenuItems(
    contextMenuItems,
    hiddenContextMenuPlugins,
    activeContextPluginIds
  );

  type RenderableEntry =
    | { kind: "separator"; key: string }
    | { kind: "item"; key: string; node: React.ReactNode };

  const rawEntries: RenderableEntry[] = [];
  for (let i = 0; i < effectiveItems.length; i += 1) {
    const item = effectiveItems[i];
    if (item === "separator") {
      rawEntries.push({ kind: "separator", key: `sep-${i}` });
      continue;
    }
    if (isPluginContextMenuItem(item)) {
      const targetPluginId = getPluginIdFromMenuItem(item).toLowerCase();
      const matched = pluginEntries.filter(
        (entry) => getEntryPluginId(entry) === targetPluginId
      );
      if (matched.length > 0) {
        rawEntries.push({
          kind: "item",
          key: `plugin-${targetPluginId}-${i}`,
          node: (
            <React.Fragment key={`plugin-${targetPluginId}-${i}`}>
              {matched.map(renderPluginEntry)}
            </React.Fragment>
          ),
        });
      }
      continue;
    }
    const node = renderBuiltinItem(item);
    if (node) {
      rawEntries.push({ kind: "item", key: `${item}-${i}`, node });
    }
  }

  const normalizedEntries = normalizeMenuEntries(rawEntries);
  if (normalizedEntries.length === 0) return null;

  const readyDynamicEntries =
    openSubmenu?.kind === "dynamic" && openSubmenu.status === "ready"
      ? normalizeMenuEntries(
          openSubmenu.items.map((sub, idx) =>
            sub.kind === "divider"
              ? { kind: "separator" as const, key: `sub-div-${idx}` }
              : { kind: "item" as const, key: `${sub.id}-${idx}`, sub }
          )
        )
      : null;

  return (
    <>
      <PopupMenuContainer x={contextMenu.x} y={contextMenu.y}>
        {normalizedEntries.map((entry) =>
          entry.kind === "separator" ? (
            <PopupMenuDivider key={entry.key} />
          ) : (
            entry.node
          )
        )}
      </PopupMenuContainer>

      {openSubmenu &&
        !(
          openSubmenu.kind === "dynamic" &&
          openSubmenu.status === "loading" &&
          !openSubmenu.loadingLabel
        ) && (
          <PopupMenuContainer
            x={openSubmenu.x}
            y={openSubmenu.y}
            widthClass="w-[224px]"
            ariaLabel={openSubmenu.label}
            onMouseEnter={cancelSubmenuClose}
            onMouseLeave={scheduleSubmenuClose}
          >
            {openSubmenu.kind === "group" ? (
              openSubmenu.items.map((item) => (
                <PopupMenuItem
                  key={item.key}
                  icon={<Puzzle className="w-3.5 h-3.5" />}
                  label={item.action.title}
                  onClick={() => runPluginAction(item)}
                />
              ))
            ) : openSubmenu.status === "loading" ? (
              <PopupMenuItem
                icon={<Loader2 className="w-3.5 h-3.5 animate-spin" />}
                label={openSubmenu.loadingLabel ?? ""}
                disabled
                onClick={() => {}}
              />
            ) : openSubmenu.status === "timeout" ? (
              <PopupMenuItem
                icon={<Puzzle className="w-3.5 h-3.5" />}
                label={t.contextMenu.submenuTimeout}
                disabled
                onClick={() => {}}
              />
            ) : openSubmenu.status === "error" ? (
              <PopupMenuItem
                icon={<Puzzle className="w-3.5 h-3.5" />}
                label={t.contextMenu.submenuError}
                disabled
                onClick={() => {}}
              />
            ) : !readyDynamicEntries || readyDynamicEntries.length === 0 ? (
              <PopupMenuItem
                icon={<Puzzle className="w-3.5 h-3.5" />}
                label={t.contextMenu.submenuEmpty}
                disabled
                onClick={() => {}}
              />
            ) : (
              readyDynamicEntries.map((subEntry) =>
                subEntry.kind === "separator" ? (
                  <PopupMenuDivider key={subEntry.key} />
                ) : (
                  <PopupMenuItem
                    key={subEntry.key}
                    icon={<Puzzle className="w-3.5 h-3.5" />}
                    label={subEntry.sub.title}
                    shortcut={subEntry.sub.shortcut}
                    danger={subEntry.sub.danger}
                    disabled={subEntry.sub.disabled}
                    onClick={() =>
                      runPluginAction(openSubmenu.item, {
                        submenuItemId: subEntry.sub.id,
                        payload: subEntry.sub.payload,
                      })
                    }
                  />
                )
              )
            )}
          </PopupMenuContainer>
        )}
    </>
  );
};
