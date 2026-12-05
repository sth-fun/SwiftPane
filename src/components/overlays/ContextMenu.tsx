import React, { useEffect, useState } from "react";
import {
  AppWindow,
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
import { isPathPinned } from "../../lib/folderPrefs";
import { openNativeMenuFromClient } from "../../lib/nativeMenu";
import { getOpenInOtherTarget } from "../../lib/paneLayout";
import { api } from "../../lib/tauri";
import { collectMatchingContextActions } from "../../plugins/registry";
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

  useEffect(() => {
    if (!contextMenu) return;
    setShiftHeld(false);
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

  return (
    <PopupMenuContainer x={contextMenu.x} y={contextMenu.y}>
      {!isBlankArea && single && (
        <>
          <PopupMenuItem
            icon={<FolderOpen className="w-3.5 h-3.5" />}
            label={t.contextMenu.open}
            shortcut="Enter"
            onClick={() =>
              closeAndRun(() => {
                if (single.isDir) {
                  void navigatePane(paneId, single.path, true);
                } else {
                  void api.openItem(single.path).catch((e) => showToast(String(e), "error"));
                }
              })
            }
          />
          {!single.isDir && (
            <>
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
          <PopupMenuItem
            icon={<Scissors className="w-3.5 h-3.5" />}
            label={t.contextMenu.cut}
            shortcut="Ctrl+X"
            onClick={() => closeAndRun(() => setClipboardFiles(paths, true))}
          />
          <PopupMenuItem
            icon={<Copy className="w-3.5 h-3.5" />}
            label={t.contextMenu.copy}
            shortcut="Ctrl+C"
            onClick={() => closeAndRun(() => setClipboardFiles(paths, false))}
          />
        </>
      )}

      {isFolderTarget && (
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

      {isFolderTarget && (
        <>
          <PopupMenuDivider />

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

      {isBlankArea && (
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

      {!isBlankArea && entries.length > 0 && (
        <>
          <PopupMenuDivider />
          {single && (
            <PopupMenuItem
              icon={<Edit3 className="w-3.5 h-3.5" />}
              label={t.contextMenu.rename}
              shortcut="F2"
              onClick={() =>
                closeAndRun(() => setRenamingPath({ paneId, path: single.path }))
              }
            />
          )}
          <PopupMenuItem
            icon={<Trash2 className="w-3.5 h-3.5" />}
            label={shiftHeld ? t.contextMenu.deletePermanent : t.contextMenu.delete}
            shortcut={shiftHeld ? "Shift+Del" : "Del"}
            danger={shiftHeld}
            onClick={(e) => {
              const permanent = shiftHeld || e.shiftKey;
              closeAndRun(() =>
                permanent
                  ? onRequestPermanentDelete(paths)
                  : deleteSelectedPaths(paths, false)
              );
            }}
          />
        </>
      )}

      {(() => {
        const pluginActions = collectMatchingContextActions(pluginsOverview, {
          isBlankArea,
          entries,
          cwd,
        });
        if (pluginActions.length === 0) return null;
        return (
          <>
            <PopupMenuDivider />
            {pluginActions.map((item) => (
              <PopupMenuItem
                key={item.key}
                icon={<Puzzle className="w-3.5 h-3.5" />}
                label={item.action.title}
                onClick={() =>
                  closeAndRun(() =>
                    api
                      .executePluginAction(item.pluginId, item.action.id, {
                        cwd,
                        paths: targetPaths,
                        isBlankArea,
                      })
                      .then((res) => {
                        if (res.timedOut) {
                          showToast(t.plugins.actionTimedOut, "error");
                        } else if (res.exitCode !== null && res.exitCode !== 0) {
                          const detail = res.stderr.trim() || String(res.exitCode);
                          showToast(
                            formatMessage(t.plugins.actionFailed, { error: detail }),
                            "error"
                          );
                        }
                        return refreshBothPanes();
                      })
                      .catch((err) => showToast(String(err), "error"))
                  )
                }
              />
            ))}
          </>
        );
      })()}

      <PopupMenuDivider />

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
    </PopupMenuContainer>
  );
};
