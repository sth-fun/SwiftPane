import React from "react";
import {
  ArrowUpFromLine,
  ClipboardCopy,
  Columns2,
  Info,
  MoreHorizontal,
  Pin,
  PinOff,
  RefreshCw,
  SquareArrowOutUpRight,
  Terminal,
  Trash2,
  Unplug,
  X,
} from "lucide-react";
import { formatMessage, getDictionary, getTerminalLabel } from "../../../i18n";
import { copyPathsToClipboard } from "../../../lib/fileActions";
import { isPathPinned } from "../../../lib/folderPrefs";
import { getTabTitle } from "../../../lib/format";
import { getOpenInOtherTarget } from "../../../lib/paneLayout";
import { api } from "../../../lib/tauri";
import { useAppStore } from "../../../stores/useAppStore";
import { ALL_PANE_IDS, VIRTUAL_HOME, type PaneId } from "../../../types";
import {
  PopupMenuContainer,
  PopupMenuDivider,
  PopupMenuItem,
} from "../../common/PopupMenu";

export interface SidebarContextMenuState {
  x: number;
  y: number;
  path: string | null;
  source: "pin" | "drive" | "network" | "wsl" | "recent" | "sidebar";
  driveType?: string;
}

interface SidebarContextMenuProps {
  menu: SidebarContextMenuState;
  activePane: PaneId;
  onClose: () => void;
  onOpenNewTab: (path: string) => void;
  onRefreshSidebarData: (targetPath?: string | null) => void;
  onOpenNativeMenu: (targetPath: string, clientX: number, clientY: number) => void;
}

export const SidebarContextMenu: React.FC<SidebarContextMenuProps> = ({
  menu,
  activePane,
  onClose,
  onOpenNewTab,
  onRefreshSidebarData,
  onOpenNativeMenu,
}) => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const knownFolders = useAppStore((s) => s.knownFolders);
  const customPinned = useAppStore((s) => s.customPinned);
  const hiddenKnownIds = useAppStore((s) => s.hiddenKnownIds);
  const defaultTerminal = useAppStore((s) => s.defaultTerminal);
  const availableTerminals = useAppStore((s) => s.availableTerminals);

  const navigatePane = useAppStore((s) => s.navigatePane);
  const refreshDrives = useAppStore((s) => s.refreshDrives);
  const pinFolder = useAppStore((s) => s.pinFolder);
  const unpinFolder = useAppStore((s) => s.unpinFolder);
  const removeRecentPath = useAppStore((s) => s.removeRecentPath);
  const clearRecentPaths = useAppStore((s) => s.clearRecentPaths);
  const showToast = useAppStore((s) => s.showToast);

  const menuPath = menu.path;
  const isDriveRoot = Boolean(menuPath && /^[a-zA-Z]:\\?$/.test(menuPath));
  const canEject =
    menu.source === "drive" &&
    isDriveRoot &&
    (menu.driveType === "cdrom" || menu.driveType === "removable");
  const canDisconnect = menu.source === "network" && isDriveRoot;
  const menuIsPinned = Boolean(
    menuPath &&
      (menu.source === "pin" ||
        isPathPinned(menuPath, knownFolders, hiddenKnownIds, customPinned))
  );
  const canPin = Boolean(
    menuPath &&
      !menuIsPinned &&
      !isDriveRoot &&
      menu.source !== "network" &&
      menu.source !== "wsl"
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
    onClose();
    void fn();
  };

  const leaveDriveIfActive = async (drivePath: string) => {
    const drivePrefix = `${drivePath.slice(0, 2).toLowerCase()}\\`;
    const state = useAppStore.getState();
    for (const p of ALL_PANE_IDS) {
      const tab = state.getActiveTab(p);
      if (tab && tab.path.toLowerCase().startsWith(drivePrefix)) {
        await navigatePane(p, VIRTUAL_HOME, true);
      }
    }
  };

  const handleDriveDetach = (
    action: (drivePath: string) => Promise<void>,
    toastTemplate: string,
    drivePath: string
  ) =>
    closeAndRun(async () => {
      try {
        await leaveDriveIfActive(drivePath);
        await action(drivePath);
        void refreshDrives();
        showToast(
          formatMessage(toastTemplate, {
            drive: drivePath.slice(0, 2).toUpperCase(),
          })
        );
      } catch (err) {
        showToast(String(err), "error");
      }
    });

  return (
    <PopupMenuContainer
      x={menu.x}
      y={menu.y}
      widthClass={menuPath ? "w-[238px]" : "w-[180px]"}
    >
      {menuPath ? (
        <>
          <PopupMenuItem
            icon={<Columns2 className="w-3.5 h-3.5" />}
            label={t.sidebar.openOtherPane}
            onClick={() =>
              closeAndRun(() => {
                const state = useAppStore.getState();
                const { nextLayout, targetPane } = getOpenInOtherTarget(
                  state.paneLayout,
                  activePane
                );
                if (state.paneLayout !== nextLayout) {
                  state.setPaneLayout(nextLayout);
                }
                void navigatePane(targetPane, menuPath, true);
              })
            }
          />
          <PopupMenuItem
            icon={<SquareArrowOutUpRight className="w-3.5 h-3.5" />}
            label={t.sidebar.openNewTab}
            onClick={() => closeAndRun(() => onOpenNewTab(menuPath))}
          />

          <PopupMenuDivider />

          <PopupMenuItem
            icon={<ClipboardCopy className="w-3.5 h-3.5" />}
            label={t.contextMenu.copyPath}
            onClick={() => closeAndRun(() => copyPathsToClipboard([menuPath]))}
          />
          <PopupMenuItem
            icon={<Terminal className="w-3.5 h-3.5" />}
            label={openTerminalLabel}
            onClick={() =>
              closeAndRun(() =>
                api
                  .openInTerminal(menuPath, defaultTerminal)
                  .catch((e) => showToast(String(e), "error"))
              )
            }
          />

          <PopupMenuDivider />

          {canEject && (
            <PopupMenuItem
              icon={<ArrowUpFromLine className="w-3.5 h-3.5" />}
              label={t.sidebar.eject}
              onClick={() =>
                handleDriveDetach(api.ejectDrive, t.toasts.ejectedDrive, menuPath)
              }
            />
          )}
          {canDisconnect && (
            <PopupMenuItem
              icon={<Unplug className="w-3.5 h-3.5" />}
              label={t.sidebar.disconnect}
              danger
              onClick={() =>
                handleDriveDetach(
                  api.disconnectNetworkDrive,
                  t.toasts.disconnectedDrive,
                  menuPath
                )
              }
            />
          )}
          {canPin && (
            <PopupMenuItem
              icon={<Pin className="w-3.5 h-3.5" />}
              label={t.sidebar.pinFolder}
              onClick={() =>
                closeAndRun(() => {
                  pinFolder(getTabTitle(menuPath, t), menuPath);
                })
              }
            />
          )}
          {menuIsPinned && (
            <PopupMenuItem
              icon={<PinOff className="w-3.5 h-3.5" />}
              label={t.sidebar.unpin}
              danger
              onClick={() => closeAndRun(() => unpinFolder(menuPath))}
            />
          )}
          {menu.source === "recent" && (
            <>
              <PopupMenuItem
                icon={<X className="w-3.5 h-3.5" />}
                label={t.sidebar.removeRecent}
                onClick={() => closeAndRun(() => removeRecentPath(menuPath))}
              />
              <PopupMenuItem
                icon={<Trash2 className="w-3.5 h-3.5" />}
                label={t.sidebar.clearRecent}
                danger
                onClick={() => closeAndRun(() => clearRecentPaths())}
              />
            </>
          )}
          <PopupMenuItem
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            label={t.sidebar.refresh}
            onClick={() => closeAndRun(() => onRefreshSidebarData(menuPath))}
          />

          <PopupMenuDivider />

          <PopupMenuItem
            icon={<Info className="w-3.5 h-3.5" />}
            label={t.contextMenu.properties}
            onClick={() =>
              closeAndRun(() =>
                api
                  .showProperties([menuPath])
                  .catch((e) => showToast(String(e), "error"))
              )
            }
          />
          <PopupMenuItem
            icon={<MoreHorizontal className="w-3.5 h-3.5" />}
            label={t.contextMenu.showMoreOptions}
            shortcut={t.contextMenu.shiftRightClick}
            onClick={() => {
              const cx = menu.x;
              const cy = menu.y;
              closeAndRun(() => onOpenNativeMenu(menuPath, cx, cy));
            }}
          />
        </>
      ) : (
        <PopupMenuItem
          icon={<RefreshCw className="w-3.5 h-3.5" />}
          label={t.sidebar.refresh}
          onClick={() => closeAndRun(() => onRefreshSidebarData(null))}
        />
      )}
    </PopupMenuContainer>
  );
};
