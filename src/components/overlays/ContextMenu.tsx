import React, { useEffect, useRef, useState } from "react";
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
import { isPathPinned } from "../../lib/folderPrefs";
import { openNativeMenuFromClient } from "../../lib/nativeMenu";
import { getOpenInOtherTarget } from "../../lib/paneLayout";
import { api } from "../../lib/tauri";
import {
  collectMatchingContextActions,
  groupContextMenuActions,
} from "../../plugins/registry";
import type { ResolvedPluginAction } from "../../plugins/types";
import { runResolvedPluginAction } from "../../plugins/runAction";
import { pluginWorkerHost } from "../../plugins/workerHost";
import { useAppStore } from "../../stores/useAppStore";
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
  const showToast = useAppStore((s) => s.showToast);

  const [shiftHeld, setShiftHeld] = useState(false);
  const [openPluginGroup, setOpenPluginGroup] = useState<{
    key: string;
    label: string;
    x: number;
    y: number;
    items: ResolvedPluginAction[];
  } | null>(null);
  const submenuCloseTimerRef = useRef<number | null>(null);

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
      setOpenPluginGroup(null);
    }, 120);
  };

  useEffect(() => {
    if (!contextMenu) {
      cancelSubmenuClose();
      setOpenPluginGroup(null);
      return;
    }
    setShiftHeld(false);
    cancelSubmenuClose();
    setOpenPluginGroup(null);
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
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("resize", close);
    };
  }, [contextMenu, setContextMenu]);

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

  const runPluginAction = (item: ResolvedPluginAction) => {
    const actionCtx = {
      cwd,
      paths: targetPaths,
      isBlankArea,
    };
    const pluginRecord = pluginsOverview?.plugins.find(
      (p) => p.id === item.pluginId
    );
    return closeAndRun(() =>
      runResolvedPluginAction(item, pluginRecord, actionCtx, t, showToast)
    );
  };

  return (
    <>
    <PopupMenuContainer x={contextMenu.x} y={contextMenu.y}>
      {!isBlankArea && single && (
        <>
          {(() => {
            const singleCaps = getPathCapabilities(single.path);
            const canBrowseZip =
              !single.isDir &&
              single.extension.toLowerCase() === "zip" &&
              extractUriScheme(single.path) === null;
            return (
              <>
                <PopupMenuItem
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
                        void api.openItem(single.path).catch((e) => showToast(String(e), "error"));
                      }
                    })
                  }
                />
                {canBrowseZip && (
                  <PopupMenuItem
                    icon={<Archive className="w-3.5 h-3.5" />}
                    label={t.contextMenu.browseArchive}
                    onClick={() =>
                      closeAndRun(() =>
                        void navigatePane(paneId, buildArchiveUri(single.path), true)
                      )
                    }
                  />
                )}
                {!single.isDir && (
                  <>
                    {singleCaps.openExternal && (
                      <PopupMenuItem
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
                    )}
                    <PopupMenuItem
                      icon={<Eye className="w-3.5 h-3.5" />}
                      label={t.contextMenu.quickPreview}
                      shortcut="Space"
                      onClick={() =>
                        closeAndRun(() => setPreviewTarget({ paneId, entry: single }))
                      }
                    />
                  </>
                )}
              </>
            );
          })()}
          {single.isDir && (
            <>
              <PopupMenuItem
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
              <PopupMenuItem
                icon={<SquareArrowOutUpRight className="w-3.5 h-3.5" />}
                label={t.contextMenu.openNewTab}
                onClick={() => closeAndRun(() => openNewTab(paneId, single.path, true))}
              />
            </>
          )}
          <PopupMenuDivider />
        </>
      )}

      {!isBlankArea && entries.length > 0 && (
        <>
          {canRemoveTargets && (
            <PopupMenuItem
              icon={<Scissors className="w-3.5 h-3.5" />}
              label={t.contextMenu.cut}
              shortcut="Ctrl+X"
              onClick={() => closeAndRun(() => setClipboardFiles(paths, true))}
            />
          )}
          <PopupMenuItem
            icon={<Copy className="w-3.5 h-3.5" />}
            label={t.contextMenu.copy}
            shortcut="Ctrl+C"
            onClick={() => closeAndRun(() => setClipboardFiles(paths, false))}
          />
        </>
      )}

      {isFolderTarget && folderCaps.write && (
        <PopupMenuItem
          icon={<ClipboardPaste className="w-3.5 h-3.5" />}
          label={t.contextMenu.paste}
          shortcut="Ctrl+V"
          onClick={() => closeAndRun(() => performPaste(folderTargetPath))}
        />
      )}

      <PopupMenuItem
        icon={<ClipboardCopy className="w-3.5 h-3.5" />}
        label={t.contextMenu.copyPath}
        shortcut="Ctrl+Shift+C"
        onClick={() => closeAndRun(() => copyPathsToClipboard(targetPaths))}
      />

      {isFolderTarget && (folderCaps.openTerminal || Boolean(single?.isDir)) && (
        <>
          <PopupMenuDivider />

          {folderCaps.openTerminal && (
            <PopupMenuItem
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
          )}

          {single?.isDir && (
            <PopupMenuItem
              icon={isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
              label={isPinned ? t.contextMenu.unpinFromSidebar : t.contextMenu.pinToSidebar}
              onClick={() =>
                closeAndRun(() => {
                  if (isPinned) unpinFolder(single.path);
                  else pinFolder(single.name, single.path);
                })
              }
            />
          )}
        </>
      )}

      {isBlankArea && cwdCaps.write && (
        <>
          <PopupMenuDivider />
          <PopupMenuItem
            icon={<FolderPlus className="w-3.5 h-3.5" />}
            label={t.contextMenu.newFolder}
            shortcut="Ctrl+Shift+N"
            onClick={() => closeAndRun(onRequestNewFolder)}
          />
          <PopupMenuItem
            icon={<FilePlus className="w-3.5 h-3.5" />}
            label={t.contextMenu.newFile}
            onClick={() => closeAndRun(onRequestNewFile)}
          />
        </>
      )}

      {!isBlankArea && entries.length > 0 && (targetCaps.rename || canRemoveTargets) && (
        <>
          <PopupMenuDivider />
          {single && targetCaps.rename && (
            <PopupMenuItem
              icon={<Edit3 className="w-3.5 h-3.5" />}
              label={t.contextMenu.rename}
              shortcut="F2"
              onClick={() =>
                closeAndRun(() => setRenamingPath({ paneId, path: single.path }))
              }
            />
          )}
          {canRemoveTargets && (targetCaps.delete || !shiftHeld) && (
            <PopupMenuItem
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
          )}
        </>
      )}

      {(() => {
        const pluginEntries = groupContextMenuActions(
          collectMatchingContextActions(
            pluginsOverview,
            {
              isBlankArea,
              entries,
              cwd,
            },
            pluginWorkerHost.getTrippedIds(),
            locale
          )
        );
        if (pluginEntries.length === 0) return null;

        const openGroupSubmenu = (
          groupEntry: Extract<(typeof pluginEntries)[number], { kind: "group" }>,
          el: HTMLElement
        ) => {
          cancelSubmenuClose();
          const rect = el.getBoundingClientRect();
          const subWidth = 224;
          const x =
            rect.right + subWidth + 8 <= window.innerWidth
              ? rect.right - 2
              : Math.max(8, rect.left - subWidth + 2);
          setOpenPluginGroup({
            key: groupEntry.key,
            label: groupEntry.label,
            x,
            y: rect.top - 4,
            items: groupEntry.items,
          });
        };

        return (
          <>
            <PopupMenuDivider />
            {pluginEntries.map((entry) =>
              entry.kind === "action" ? (
                <PopupMenuItem
                  key={entry.key}
                  icon={<Puzzle className="w-3.5 h-3.5" />}
                  label={entry.item.action.title}
                  onClick={() => runPluginAction(entry.item)}
                />
              ) : (
                <button
                  key={entry.key}
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={openPluginGroup?.key === entry.key}
                  onMouseEnter={(e) => openGroupSubmenu(entry, e.currentTarget)}
                  onMouseLeave={scheduleSubmenuClose}
                  onClick={(e) => {
                    e.stopPropagation();
                    openGroupSubmenu(entry, e.currentTarget);
                  }}
                  className={`w-full flex items-center justify-between gap-4 px-2.5 py-1.5 rounded-[5px] text-[12.5px] transition-colors text-[var(--text-primary)] ${
                    openPluginGroup?.key === entry.key
                      ? "bg-[var(--bg-hover)]"
                      : "hover:bg-[var(--bg-hover)]"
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
              )
            )}
          </>
        );
      })()}

      {(targetCaps.properties || targetCaps.nativeContextMenu) && (
        <>
          <PopupMenuDivider />

          {targetCaps.properties && (
            <PopupMenuItem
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
          )}

          {targetCaps.nativeContextMenu && (
            <PopupMenuItem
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
          )}
        </>
      )}
    </PopupMenuContainer>

    {openPluginGroup && (
      <PopupMenuContainer
        x={openPluginGroup.x}
        y={openPluginGroup.y}
        widthClass="w-[224px]"
        ariaLabel={openPluginGroup.label}
        onMouseEnter={cancelSubmenuClose}
        onMouseLeave={scheduleSubmenuClose}
      >
        {openPluginGroup.items.map((item) => (
          <PopupMenuItem
            key={item.key}
            icon={<Puzzle className="w-3.5 h-3.5" />}
            label={item.action.title}
            onClick={() => runPluginAction(item)}
          />
        ))}
      </PopupMenuContainer>
    )}
    </>
  );
};
