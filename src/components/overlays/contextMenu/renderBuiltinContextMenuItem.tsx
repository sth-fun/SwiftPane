import React from "react";
import {
  AppWindow,
  Archive,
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
  Scissors,
  SquareArrowOutUpRight,
  Terminal,
  Trash2,
} from "lucide-react";
import type { Translations } from "../../../i18n/en";
import { buildArchiveUri } from "../../../lib/directoryProvider";
import {
  copyPathsToClipboard,
  deleteSelectedPaths,
  performPaste,
  refreshBothPanes,
  setClipboardFiles,
} from "../../../lib/fileActions";
import { openNativeMenuFromClient } from "../../../lib/nativeMenu";
import { getOpenInOtherTarget } from "../../../lib/paneLayout";
import { api } from "../../../lib/tauri";
import type {
  ContextMenuActionId,
  FileEntry,
  PaneId,
  PaneLayout,
  ProviderCapabilities,
} from "../../../types";
import { PopupMenuItem } from "../../common/PopupMenu";

export interface BuiltinContextMenuRenderParams {
  t: Translations;
  paneId: PaneId;
  cwd: string;
  menuX: number;
  menuY: number;
  entries: FileEntry[];
  single: FileEntry | null;
  isBlankArea: boolean;
  isFolderTarget: boolean;
  folderTargetPath: string;
  paths: string[];
  targetPaths: string[];
  cwdCaps: ProviderCapabilities;
  folderCaps: ProviderCapabilities;
  targetCaps: ProviderCapabilities;
  singleCaps: ProviderCapabilities | null;
  canRemoveTargets: boolean;
  canBrowseZip: boolean;
  isPinned: boolean;
  shiftHeld: boolean;
  defaultTerminal: string;
  openTerminalLabel: string;
  closeAndRun: (fn: () => void | Promise<void>) => void;
  navigatePane: (paneId: PaneId, path: string, addHistory?: boolean) => void;
  openNewTab: (paneId: PaneId, path: string, activate?: boolean) => void;
  getPaneLayout: () => PaneLayout;
  setPaneLayout: (layout: PaneLayout) => void;
  pinFolder: (name: string, path: string) => void;
  unpinFolder: (path: string) => void;
  setRenamingPath: (target: { paneId: PaneId; path: string } | null) => void;
  setPreviewTarget: (target: { paneId: PaneId; entry: FileEntry } | null) => void;
  showToast: (text: string, kind?: "info" | "error") => void;
  onRequestNewFolder: () => void;
  onRequestNewFile: () => void;
  onRequestPermanentDelete: (paths: string[]) => void;
}

export function renderBuiltinContextMenuItem(
  id: ContextMenuActionId,
  p: BuiltinContextMenuRenderParams
): React.ReactNode | null {
  const {
    t,
    paneId,
    menuX,
    menuY,
    entries,
    single,
    isBlankArea,
    isFolderTarget,
    folderTargetPath,
    paths,
    targetPaths,
    cwdCaps,
    folderCaps,
    targetCaps,
    singleCaps,
    canRemoveTargets,
    canBrowseZip,
    isPinned,
    shiftHeld,
    defaultTerminal,
    openTerminalLabel,
    closeAndRun,
    navigatePane,
    openNewTab,
    getPaneLayout,
    setPaneLayout,
    pinFolder,
    unpinFolder,
    setRenamingPath,
    setPreviewTarget,
    showToast,
    onRequestNewFolder,
    onRequestNewFile,
    onRequestPermanentDelete,
  } = p;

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
              const currentLayout = getPaneLayout();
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
          onClick={() =>
            closeAndRun(() =>
              openNativeMenuFromClient(targetPaths, menuX, menuY, refreshBothPanes)
            )
          }
        />
      );
  }
}
