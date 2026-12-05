import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ArrowRightLeft,
  ClipboardCopy,
  ClipboardPaste,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  FilePlus,
  FolderPlus,
  Info,
  MoreHorizontal,
  MoveRight,
  Puzzle,
  Scissors,
  SlidersHorizontal,
  Terminal,
  Trash2,
} from "lucide-react";
import { getDictionary, getTerminalLabel } from "../../i18n";
import { getPathCapabilities } from "../../lib/directoryProvider";
import {
  copyPathsToClipboard,
  deleteSelectedPaths,
  performPaste,
  refreshBothPanes,
  setClipboardFiles,
  transferToOtherPane,
} from "../../lib/fileActions";
import { isVirtualPath } from "../../lib/folderPrefs";
import { getTransferTargetPane } from "../../lib/paneLayout";
import { api } from "../../lib/tauri";
import { TOOLBAR_ACTION_MAP, type ToolbarActionMeta } from "../../lib/toolbarActions";
import { collectMatchingToolbarActions } from "../../plugins/registry";
import { runResolvedPluginAction } from "../../plugins/runAction";
import { pluginWorkerHost } from "../../plugins/workerHost";
import { useAppStore } from "../../stores/useAppStore";
import type { PaneId, ToolbarActionId, ToolbarItem } from "../../types";
import { PopupMenuContainer } from "../common/PopupMenu";

export const ToolbarActionIcon: React.FC<{
  id: ToolbarActionId;
  showHidden?: boolean;
  className?: string;
}> = ({ id, showHidden = false, className = "w-3.5 h-3.5 shrink-0" }) => {
  switch (id) {
    case "new-folder":
      return <FolderPlus className={className} />;
    case "new-file":
      return <FilePlus className={className} />;
    case "cut":
      return <Scissors className={className} />;
    case "copy":
      return <Copy className={className} />;
    case "paste":
      return <ClipboardPaste className={className} />;
    case "rename":
      return <Edit3 className={className} />;
    case "delete":
      return <Trash2 className={className} />;
    case "copy-to-other":
      return <ArrowRightLeft className={className} />;
    case "move-to-other":
      return <MoveRight className={className} />;
    case "preview":
      return <Eye className={className} />;
    case "copy-path":
      return <ClipboardCopy className={className} />;
    case "open-terminal":
      return <Terminal className={className} />;
    case "toggle-hidden":
      return showHidden ? <Eye className={className} /> : <EyeOff className={className} />;
    case "properties":
      return <Info className={className} />;
  }
};

interface PaneToolbarProps {
  paneId: PaneId;
  cwd: string;
  onRequestNewFolder: () => void;
  onRequestNewFile: () => void;
  onRequestPermanentDelete: (paths: string[]) => void;
  onCustomizeToolbar: () => void;
}

function normalizeOverflowItems(items: ToolbarItem[]): ToolbarItem[] {
  const cleaned: ToolbarItem[] = [];
  for (const item of items) {
    if (item === "separator") {
      if (cleaned.length === 0 || cleaned[cleaned.length - 1] === "separator") {
        continue;
      }
      cleaned.push(item);
    } else if (TOOLBAR_ACTION_MAP[item]) {
      cleaned.push(item);
    }
  }
  while (cleaned.length > 0 && cleaned[cleaned.length - 1] === "separator") {
    cleaned.pop();
  }
  return cleaned;
}

export const PaneToolbar: React.FC<PaneToolbarProps> = ({
  paneId,
  cwd,
  onRequestNewFolder,
  onRequestNewFile,
  onRequestPermanentDelete,
  onCustomizeToolbar,
}) => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const toolbarDisplayMode = useAppStore((s) => s.toolbarDisplayMode);
  const toolbarItems = useAppStore((s) => s.toolbarItems);
  const showHidden = useAppStore((s) => s.showHidden);
  const runtime = useAppStore((s) => s.paneRuntime[paneId]);

  const canTransferOther = useAppStore((s) => {
    const targetPane = getTransferTargetPane(s.paneLayout, paneId, (candidate) => {
      const list = s.tabs[candidate];
      const id = s.activeTabId[candidate];
      const tab = list.find((tb) => tb.id === id) ?? list[0];
      return Boolean(tab) && !isVirtualPath(tab.path) && getPathCapabilities(tab.path).write;
    });
    if (!targetPane) return false;
    const list = s.tabs[targetPane];
    const id = s.activeTabId[targetPane];
    const tab = list.find((tb) => tb.id === id) ?? list[0];
    return Boolean(tab) && !isVirtualPath(tab.path) && getPathCapabilities(tab.path).write;
  });

  const setActivePane = useAppStore((s) => s.setActivePane);
  const setRenamingPath = useAppStore((s) => s.setRenamingPath);
  const setPreviewTarget = useAppStore((s) => s.setPreviewTarget);
  const setShowHidden = useAppStore((s) => s.setShowHidden);
  const setToolbarEnabled = useAppStore((s) => s.setToolbarEnabled);
  const defaultTerminal = useAppStore((s) => s.defaultTerminal);
  const availableTerminals = useAppStore((s) => s.availableTerminals);
  const pluginsOverview = useAppStore((s) => s.pluginsOverview);
  const showToast = useAppStore((s) => s.showToast);

  const workerStats = useSyncExternalStore(
    (cb) => pluginWorkerHost.subscribe(cb),
    () => pluginWorkerHost.getSnapshot()
  );
  const trippedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const [id, st] of Object.entries(workerStats)) {
      if (st.status === "tripped") ids.add(id);
    }
    return ids;
  }, [workerStats]);

  const containerRef = useRef<HTMLDivElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const overflowMenuRef = useRef<HTMLDivElement>(null);
  const measureCtxRef = useRef<CanvasRenderingContext2D | null>(null);

  const [containerWidth, setContainerWidth] = useState(0);
  const [overflowPos, setOverflowPos] = useState<{ top: number; right: number } | null>(null);
  const [barMenuPos, setBarMenuPos] = useState<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setContainerWidth(Math.floor(el.clientWidth));
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(Math.floor(entry.contentRect.width));
      }
      setOverflowPos(null);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!overflowPos && !barMenuPos) return;
    const closeAll = () => {
      setOverflowPos(null);
      setBarMenuPos(null);
    };
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        overflowMenuRef.current?.contains(target) ||
        moreBtnRef.current?.contains(target)
      ) {
        return;
      }
      closeAll();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAll();
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", closeAll);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", closeAll);
    };
  }, [overflowPos, barMenuPos]);

  const safeItems = useMemo<ToolbarItem[]>(() => {
    if (!Array.isArray(toolbarItems)) return [];
    return toolbarItems.filter(
      (item): item is ToolbarItem => item === "separator" || Boolean(TOOLBAR_ACTION_MAP[item])
    );
  }, [toolbarItems]);

  const selectedEntries = useMemo(() => {
    if (runtime.selectedPaths.length === 0) return [];
    const set = new Set(runtime.selectedPaths);
    return runtime.entries.filter((e) => set.has(e.path));
  }, [runtime.entries, runtime.selectedPaths]);

  const single = selectedEntries.length === 1 ? selectedEntries[0] : null;
  const activeTerminal = availableTerminals.find(
    (item) => item.id === defaultTerminal
  );
  const activeTerminalLabel = activeTerminal
    ? getTerminalLabel(activeTerminal, t)
    : t.toolbarActions.openTerminal;

  const cwdCaps = getPathCapabilities(cwd);
  const targetCaps = single ? getPathCapabilities(single.path) : cwdCaps;
  const folderCaps = single?.isDir ? targetCaps : cwdCaps;
  const canRemoveTarget = targetCaps.delete || targetCaps.trash;

  const isActionDisabled = (meta: ToolbarActionMeta): boolean => {
    if (meta.requiresSelection && runtime.selectedPaths.length === 0) return true;
    if (meta.requiresSingleSelection && selectedEntries.length !== 1) return true;
    if (meta.requiresSingleFile && (!single || single.isDir)) return true;
    if (meta.requiresDualPane && !canTransferOther) return true;
    switch (meta.id) {
      case "new-folder":
      case "new-file":
        return !cwdCaps.write;
      case "paste":
        return !folderCaps.write;
      case "rename":
        return !targetCaps.rename;
      case "cut":
      case "delete":
      case "move-to-other":
        return !canRemoveTarget;
      case "open-terminal":
        return !folderCaps.openTerminal;
      case "properties":
        return !targetCaps.properties;
      default:
        return false;
    }
  };

  const estimateItemWidth = (item: ToolbarItem): number => {
    if (item === "separator") return 11;
    if (toolbarDisplayMode === "icons") return 30;
    const meta = TOOLBAR_ACTION_MAP[item];
    const label = t.toolbarActions[meta.labelKey];
    if (!measureCtxRef.current) {
      try {
        measureCtxRef.current = document.createElement("canvas").getContext("2d");
      } catch {
        measureCtxRef.current = null;
      }
    }
    const ctx = measureCtxRef.current;
    if (ctx) {
      ctx.font = '400 11.5px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
      return Math.max(76, Math.ceil(ctx.measureText(label).width + 36));
    }
    return Math.max(76, Math.ceil(label.length * 7.5 + 36));
  };

  const pluginToolbarActions = useMemo(
    () =>
      collectMatchingToolbarActions(
        pluginsOverview,
        {
          isBlankArea: selectedEntries.length === 0,
          entries: selectedEntries,
          cwd,
        },
        trippedIds
      ),
    [pluginsOverview, selectedEntries, cwd, trippedIds]
  );

  const pluginReserveWidth = useMemo(() => {
    if (pluginToolbarActions.length === 0) return 0;
    const perItem = toolbarDisplayMode === "icons" ? 30 : 96;
    return 12 + pluginToolbarActions.length * perItem;
  }, [pluginToolbarActions.length, toolbarDisplayMode]);

  const { visibleItems, overflowItems } = useMemo(() => {
    if (safeItems.length === 0 || containerWidth <= 0) {
      return { visibleItems: safeItems, overflowItems: [] as ToolbarItem[] };
    }
    const available = Math.max(0, containerWidth - 16 - pluginReserveWidth);
    const total = safeItems.reduce((sum, item) => sum + estimateItemWidth(item), 0);
    if (total <= available) {
      return { visibleItems: safeItems, overflowItems: [] as ToolbarItem[] };
    }

    const budget = Math.max(0, available - 34);
    let cutoff = 0;
    let used = 0;
    for (let i = 0; i < safeItems.length; i++) {
      const w = estimateItemWidth(safeItems[i]);
      if (used + w > budget) break;
      used += w;
      cutoff = i + 1;
    }

    const rawVisible = safeItems.slice(0, cutoff);
    while (rawVisible.length > 0 && rawVisible[rawVisible.length - 1] === "separator") {
      rawVisible.pop();
    }
    const cleanedOverflow = normalizeOverflowItems(safeItems.slice(cutoff));
    return {
      visibleItems: cleanedOverflow.length === 0 ? safeItems : rawVisible,
      overflowItems: cleanedOverflow,
    };
  }, [safeItems, containerWidth, toolbarDisplayMode, t, pluginReserveWidth]);

  const executeAction = async (id: ToolbarActionId, shiftKey = false) => {
    setActivePane(paneId);
    setOverflowPos(null);
    try {
      switch (id) {
        case "new-folder":
          onRequestNewFolder();
          break;
        case "new-file":
          onRequestNewFile();
          break;
        case "cut":
          await setClipboardFiles(runtime.selectedPaths, true);
          break;
        case "copy":
          await setClipboardFiles(runtime.selectedPaths, false);
          break;
        case "paste":
          await performPaste(single?.isDir ? single.path : cwd);
          break;
        case "rename":
          if (single) {
            setRenamingPath({ paneId, path: single.path });
          }
          break;
        case "delete":
          if (runtime.selectedPaths.length > 0) {
            if (shiftKey) {
              onRequestPermanentDelete(runtime.selectedPaths);
            } else {
              await deleteSelectedPaths(runtime.selectedPaths, false);
            }
          }
          break;
        case "copy-to-other":
          await transferToOtherPane(paneId, "copy");
          break;
        case "move-to-other":
          await transferToOtherPane(paneId, "move");
          break;
        case "preview":
          if (single && !single.isDir) {
            setPreviewTarget({ paneId, entry: single });
          }
          break;
        case "copy-path": {
          const targets = runtime.selectedPaths.length > 0 ? runtime.selectedPaths : [cwd];
          await copyPathsToClipboard(targets);
          break;
        }
        case "open-terminal":
          await api.openInTerminal(
            single?.isDir ? single.path : cwd,
            defaultTerminal
          );
          break;
        case "toggle-hidden":
          setShowHidden(!showHidden);
          break;
        case "properties": {
          const targets = runtime.selectedPaths.length > 0 ? runtime.selectedPaths : [cwd];
          await api.showProperties(targets);
          await refreshBothPanes();
          break;
        }
      }
    } catch (err) {
      showToast(String(err), "error");
    }
  };

  const openOverflowMenu = () => {
    setBarMenuPos(null);
    if (overflowPos) {
      setOverflowPos(null);
      return;
    }
    const rect = moreBtnRef.current?.getBoundingClientRect();
    if (!rect) return;
    setOverflowPos({
      top: rect.bottom + 4,
      right: Math.max(8, window.innerWidth - rect.right),
    });
  };

  useLayoutEffect(() => {
    if (!overflowPos || !overflowMenuRef.current) return;
    const rect = overflowMenuRef.current.getBoundingClientRect();
    const clampedTop = Math.max(8, Math.min(overflowPos.top, window.innerHeight - rect.height - 8));
    if (clampedTop !== overflowPos.top) {
      setOverflowPos((prev) => (prev ? { ...prev, top: clampedTop } : prev));
    }
  }, [overflowPos, overflowItems.length]);

  const onBarContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setOverflowPos(null);
    setBarMenuPos({ x: e.clientX, y: e.clientY });
  };

  return (
    <div
      ref={containerRef}
      onContextMenu={onBarContextMenu}
      className="h-[32px] px-2 flex items-center gap-0.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] shrink-0 select-none overflow-hidden"
    >
      {visibleItems.length === 0 ? (
        <button
          type="button"
          onClick={() => onCustomizeToolbar()}
          className="text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] px-1.5 py-0.5 rounded hover:bg-[var(--bg-hover)] transition-colors"
        >
          {t.toolbarActions.customizeToolbar}
        </button>
      ) : (
        <div className="flex items-center gap-0.5 min-w-0 flex-1 overflow-hidden">
          {visibleItems.map((item, idx) => {
            if (item === "separator") {
              return (
                <div
                  key={`sep-${idx}`}
                  className="w-[1px] h-3.5 bg-[var(--border-strong)] mx-1 shrink-0"
                />
              );
            }
            const meta = TOOLBAR_ACTION_MAP[item];
            if (!meta) return null;
            const disabled = isActionDisabled(meta);
            const label = t.toolbarActions[meta.labelKey];
            const tooltip =
              meta.id === "open-terminal"
                ? `${label} (${activeTerminalLabel})`
                : meta.shortcut
                ? `${label} (${meta.shortcut})`
                : label;
            const isToggled = meta.id === "toggle-hidden" && showHidden;

            return (
              <button
                key={`${meta.id}-${idx}`}
                type="button"
                disabled={disabled}
                title={tooltip}
                onClick={(e) => void executeAction(meta.id, e.shiftKey)}
                className={`h-[24px] rounded-[5px] flex items-center justify-center gap-1.5 text-[11.5px] whitespace-nowrap shrink-0 transition-colors ${
                  toolbarDisplayMode === "icons-labels" ? "px-2" : "w-[28px]"
                } ${
                  isToggled
                    ? "bg-[var(--bg-active)] text-[var(--accent)] font-medium"
                    : meta.danger
                    ? "text-[var(--text-secondary)] hover:bg-red-500/10 hover:text-[var(--danger)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                } disabled:opacity-35 disabled:pointer-events-none`}
              >
                <ToolbarActionIcon id={meta.id} showHidden={showHidden} />
                {toolbarDisplayMode === "icons-labels" && <span>{label}</span>}
              </button>
            );
          })}
          {pluginToolbarActions.length > 0 && (
            <>
              <div className="w-[1px] h-3.5 bg-[var(--border-strong)] mx-1 shrink-0" />
              {pluginToolbarActions.map((item) => {
                const targetPaths =
                  runtime.selectedPaths.length > 0 ? runtime.selectedPaths : [cwd];
                const pluginRecord = pluginsOverview?.plugins.find(
                  (p) => p.id === item.pluginId
                );
                return (
                  <button
                    key={item.key}
                    type="button"
                    title={`${item.pluginName}: ${item.action.title}`}
                    onClick={() => {
                      setActivePane(paneId);
                      setOverflowPos(null);
                      void runResolvedPluginAction(
                        item,
                        pluginRecord,
                        {
                          cwd,
                          paths: targetPaths,
                          isBlankArea: selectedEntries.length === 0,
                        },
                        t,
                        showToast
                      );
                    }}
                    className={`h-[24px] rounded-[5px] flex items-center justify-center gap-1.5 text-[11.5px] whitespace-nowrap shrink-0 transition-colors text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] ${
                      toolbarDisplayMode === "icons-labels" ? "px-2" : "w-[28px]"
                    }`}
                  >
                    <Puzzle className="w-3.5 h-3.5 shrink-0" />
                    {toolbarDisplayMode === "icons-labels" && (
                      <span>{item.action.title}</span>
                    )}
                  </button>
                );
              })}
            </>
          )}
        </div>
      )}

      {overflowItems.length > 0 && (
        <button
          ref={moreBtnRef}
          type="button"
          title={t.toolbarActions.moreActions}
          onClick={openOverflowMenu}
          className={`w-[28px] h-[24px] rounded-[5px] flex items-center justify-center shrink-0 transition-colors ${
            overflowPos
              ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <MoreHorizontal className="w-3.5 h-3.5" />
        </button>
      )}

      {overflowPos && overflowItems.length > 0 && (
        <div
          ref={overflowMenuRef}
          role="menu"
          style={{ top: overflowPos.top, right: overflowPos.right }}
          className="fixed z-50 w-[220px] max-h-[calc(100vh-16px)] overflow-y-auto py-1.5 rounded-lg bg-[var(--bg-menu)] backdrop-blur-xl border border-[var(--border-strong)] shadow-[var(--shadow-menu)] select-none"
        >
          {overflowItems.map((item, idx) => {
            if (item === "separator") {
              return <div key={`ov-sep-${idx}`} className="my-1 border-t border-[var(--border-subtle)]" />;
            }
            const meta = TOOLBAR_ACTION_MAP[item];
            if (!meta) return null;
            const disabled = isActionDisabled(meta);
            const label = t.toolbarActions[meta.labelKey];
            const isToggled = meta.id === "toggle-hidden" && showHidden;

            return (
              <button
                key={`ov-${meta.id}-${idx}`}
                type="button"
                disabled={disabled}
                onClick={(e) => void executeAction(meta.id, e.shiftKey)}
                className={`w-full flex items-center justify-between px-3 py-1.5 text-[12.5px] transition-colors ${
                  meta.danger
                    ? "text-[var(--danger)] hover:bg-red-500/10"
                    : isToggled
                    ? "text-[var(--accent)] hover:bg-[var(--bg-hover)] font-medium"
                    : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                } disabled:opacity-40 disabled:pointer-events-none`}
              >
                <span className="flex items-center gap-2.5">
                  <ToolbarActionIcon id={meta.id} showHidden={showHidden} />
                  <span>{label}</span>
                </span>
                {meta.shortcut && (
                  <span className="text-[11px] text-[var(--text-muted)] ml-3">{meta.shortcut}</span>
                )}
              </button>
            );
          })}
          {pluginToolbarActions.length > 0 && (
            <>
              <div className="w-[1px] h-3.5 bg-[var(--border-strong)] mx-1 shrink-0" />
              {pluginToolbarActions.map((item) => {
                const targetPaths =
                  runtime.selectedPaths.length > 0 ? runtime.selectedPaths : [cwd];
                const pluginRecord = pluginsOverview?.plugins.find(
                  (p) => p.id === item.pluginId
                );
                return (
                  <button
                    key={item.key}
                    type="button"
                    title={`${item.pluginName}: ${item.action.title}`}
                    onClick={() => {
                      setActivePane(paneId);
                      setOverflowPos(null);
                      void runResolvedPluginAction(
                        item,
                        pluginRecord,
                        {
                          cwd,
                          paths: targetPaths,
                          isBlankArea: selectedEntries.length === 0,
                        },
                        t,
                        showToast
                      );
                    }}
                    className={`h-[24px] rounded-[5px] flex items-center justify-center gap-1.5 text-[11.5px] whitespace-nowrap shrink-0 transition-colors text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] ${
                      toolbarDisplayMode === "icons-labels" ? "px-2" : "w-[28px]"
                    }`}
                  >
                    <Puzzle className="w-3.5 h-3.5 shrink-0" />
                    {toolbarDisplayMode === "icons-labels" && (
                      <span>{item.action.title}</span>
                    )}
                  </button>
                );
              })}
            </>
          )}
        </div>
      )}

      {barMenuPos && (
        <PopupMenuContainer x={barMenuPos.x} y={barMenuPos.y} widthClass="w-[188px]">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setBarMenuPos(null);
              onCustomizeToolbar();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-[5px] text-[12.5px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{t.toolbarActions.customizeToolbar}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setBarMenuPos(null);
              setToolbarEnabled(false);
              showToast(t.settings.toolbarHiddenToast);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-[5px] text-[12.5px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <EyeOff className="w-3.5 h-3.5" />
            <span>{t.toolbarActions.hideToolbar}</span>
          </button>
        </PopupMenuContainer>
      )}
    </div>
  );
};
