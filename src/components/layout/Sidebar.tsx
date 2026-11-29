import React, { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { getDictionary } from "../../i18n";
import { findKnownFolderByPath, normalizeFolderKey } from "../../lib/folderPrefs";
import { getTabTitle } from "../../lib/format";
import { openNativeMenuFromClient } from "../../lib/nativeMenu";
import { api } from "../../lib/tauri";
import { useAppStore } from "../../stores/useAppStore";
import { VIRTUAL_HOME, VIRTUAL_RECYCLE_BIN } from "../../types";
import {
  CustomPinFolderIcon,
  DriveFluentIcon,
  DrivesGroupFluentIcon,
  FolderFluentIcon,
  HomeFluentIcon,
  KnownFolderFluentIcon,
  NetworkFluentIcon,
  PinFluentIcon,
  RecentFluentIcon,
  RecycleBinFluentIcon,
  WslFluentIcon,
} from "../icons/FluentIcons";
import {
  SidebarContextMenu,
  type SidebarContextMenuState,
} from "./sidebar/SidebarContextMenu";
import { SidebarRow } from "./sidebar/SidebarRow";
import { TreeBranch } from "./sidebar/SidebarTreeBranch";

export const Sidebar: React.FC = () => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const sidebarWidth = useAppStore((s) => s.sidebarWidth);
  const activePane = useAppStore((s) => s.activePane);
  const activePath = useAppStore((s) => {
    const list = s.tabs[s.activePane];
    const id = s.activeTabId[s.activePane];
    return (list.find((tb) => tb.id === id) ?? list[0])?.path ?? VIRTUAL_HOME;
  });
  const knownFolders = useAppStore((s) => s.knownFolders);
  const drives = useAppStore((s) => s.drives);
  const wslDistros = useAppStore((s) => s.wslDistros);
  const networkEntries = useAppStore((s) => s.networkEntries);
  const customPinned = useAppStore((s) => s.customPinned);
  const hiddenKnownIds = useAppStore((s) => s.hiddenKnownIds);
  const recentEnabled = useAppStore((s) => s.recentEnabled);
  const recentLimit = useAppStore((s) => s.recentLimit);
  const recentPaths = useAppStore((s) => s.recentPaths);
  const isHoverPinDrop = useAppStore((s) =>
    Boolean(s.dragState?.active && s.dragState.hoverPinSection)
  );

  const navigatePane = useAppStore((s) => s.navigatePane);
  const openNewTab = useAppStore((s) => s.openNewTab);
  const refreshDrives = useAppStore((s) => s.refreshDrives);
  const notifyFsChanged = useAppStore((s) => s.notifyFsChanged);

  const [pinnedOpen, setPinnedOpen] = useState(true);
  const [drivesOpen, setDrivesOpen] = useState(true);
  const [networkOpen, setNetworkOpen] = useState(false);
  const [wslOpen, setWslOpen] = useState(false);
  const [recentOpen, setRecentOpen] = useState(true);
  const [pinContextMenu, setPinContextMenu] =
    useState<SidebarContextMenuState | null>(null);

  useEffect(() => {
    if (!pinContextMenu) return;
    const close = () => setPinContextMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [pinContextMenu]);

  const navigateActive = useCallback(
    (path: string) => {
      void navigatePane(useAppStore.getState().activePane, path, true);
    },
    [navigatePane]
  );

  const openInNewTabActive = useCallback(
    (path: string) => {
      void openNewTab(useAppStore.getState().activePane, path, true);
    },
    [openNewTab]
  );

  const refreshSidebarData = useCallback(
    (targetPath?: string | null) => {
      void refreshDrives();
      void api
        .getWslDistros()
        .then((list) => useAppStore.setState({ wslDistros: list }))
        .catch(() => {});
      notifyFsChanged(targetPath ?? null);
    },
    [notifyFsChanged, refreshDrives]
  );

  const openSidebarNativeMenu = useCallback(
    (targetPath: string, clientX: number, clientY: number) => {
      openNativeMenuFromClient([targetPath], clientX, clientY, () =>
        refreshSidebarData(targetPath)
      );
    },
    [refreshSidebarData]
  );

  const openSidebarContextMenu = useCallback(
    (e: React.MouseEvent, payload: Omit<SidebarContextMenuState, "x" | "y">) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey && payload.path) {
        setPinContextMenu(null);
        openSidebarNativeMenu(payload.path, e.clientX, e.clientY);
        return;
      }
      setPinContextMenu({
        x: e.clientX,
        y: e.clientY,
        path: payload.path,
        source: payload.source,
        driveType: payload.driveType,
      });
    },
    [openSidebarNativeMenu]
  );

  const handleDriveRightClick = useCallback(
    (e: React.MouseEvent, path: string, driveType: string) => {
      openSidebarContextMenu(e, {
        path,
        source: "drive",
        driveType: /^[a-zA-Z]:\\?$/.test(path) ? driveType : undefined,
      });
    },
    [openSidebarContextMenu]
  );

  const handleNetworkRightClick = useCallback(
    (e: React.MouseEvent, path: string) => {
      openSidebarContextMenu(e, { path, source: "network" });
    },
    [openSidebarContextMenu]
  );

  const handleWslRightClick = useCallback(
    (e: React.MouseEvent, path: string) => {
      openSidebarContextMenu(e, { path, source: "wsl" });
    },
    [openSidebarContextMenu]
  );

  const knownLabel = (id: string, fallback: string) => {
    switch (id) {
      case "desktop":
        return t.sidebar.desktop;
      case "downloads":
        return t.sidebar.downloads;
      case "documents":
        return t.sidebar.documents;
      case "pictures":
        return t.sidebar.pictures;
      case "music":
        return t.sidebar.music;
      case "videos":
        return t.sidebar.videos;
      default:
        return fallback;
    }
  };

  const activePathKey = normalizeFolderKey(activePath);

  return (
    <aside
      style={{ width: `${sidebarWidth}px` }}
      onClick={() => setPinContextMenu(null)}
      onContextMenu={(e) =>
        openSidebarContextMenu(e, { path: null, source: "sidebar" })
      }
      className="shrink-0 h-full bg-[var(--bg-sidebar)] border-r border-[var(--border-subtle)] overflow-y-auto px-2 py-2.5 flex flex-col gap-2 select-none"
    >
      {/* Home */}
      <div>
        <SidebarRow
          label={t.sidebar.home}
          icon={<HomeFluentIcon className="w-[17px] h-[17px]" />}
          active={activePath === VIRTUAL_HOME}
          indent={false}
          onClick={() => navigateActive(VIRTUAL_HOME)}
          onMiddleClick={() => openInNewTabActive(VIRTUAL_HOME)}
        />
      </div>

      {/* Pinned Section */}
      <div
        data-drop-pinned="true"
        className={`rounded-lg transition-colors ${
          isHoverPinDrop ? "ring-2 ring-[var(--accent)] bg-[var(--accent-soft)]" : ""
        }`}
      >
        <button
          type="button"
          onClick={() => setPinnedOpen((v) => !v)}
          className="w-full flex items-center gap-2 px-1.5 h-[30px] rounded-[6px] hover:bg-[var(--bg-hover)] text-[13px] font-medium text-[var(--text-primary)]"
        >
          <span className="w-4 h-4 flex items-center justify-center text-[var(--text-muted)]">
            {pinnedOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </span>
          <PinFluentIcon className="w-[17px] h-[17px]" />
          <span>{t.sidebar.pinned}</span>
        </button>

        {pinnedOpen && (
          <div className="mt-0.5 space-y-0.5">
            {knownFolders
              .filter((kf) => !hiddenKnownIds.includes(kf.id))
              .map((kf) => (
                <SidebarRow
                  key={kf.id}
                  label={knownLabel(kf.id, kf.name)}
                  icon={<KnownFolderFluentIcon id={kf.id} className="w-[17px] h-[17px]" />}
                  active={activePathKey === normalizeFolderKey(kf.path)}
                  onClick={() => navigateActive(kf.path)}
                  onMiddleClick={() => openInNewTabActive(kf.path)}
                  onContextMenu={(e) =>
                    openSidebarContextMenu(e, { path: kf.path, source: "pin" })
                  }
                />
              ))}

            {customPinned.map((cp) => (
              <SidebarRow
                key={cp.id}
                label={cp.name}
                icon={<CustomPinFolderIcon className="w-[17px] h-[17px]" />}
                active={activePathKey === normalizeFolderKey(cp.path)}
                onClick={() => navigateActive(cp.path)}
                onMiddleClick={() => openInNewTabActive(cp.path)}
                onContextMenu={(e) =>
                  openSidebarContextMenu(e, { path: cp.path, source: "pin" })
                }
              />
            ))}

            <SidebarRow
              label={t.sidebar.recycleBin}
              icon={<RecycleBinFluentIcon className="w-[17px] h-[17px]" />}
              active={activePath === VIRTUAL_RECYCLE_BIN}
              onClick={() => navigateActive(VIRTUAL_RECYCLE_BIN)}
              onMiddleClick={() => openInNewTabActive(VIRTUAL_RECYCLE_BIN)}
            />
          </div>
        )}
      </div>

      {/* Drives Section */}
      <div>
        <button
          type="button"
          onClick={() => setDrivesOpen((v) => !v)}
          className="w-full flex items-center gap-2 px-1.5 h-[30px] rounded-[6px] hover:bg-[var(--bg-hover)] text-[13px] font-medium text-[var(--text-primary)]"
        >
          <span className="w-4 h-4 flex items-center justify-center text-[var(--text-muted)]">
            {drivesOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </span>
          <DrivesGroupFluentIcon className="w-[17px] h-[17px]" />
          <span>{t.sidebar.drives}</span>
        </button>

        {drivesOpen && (
          <div className="mt-0.5 space-y-0.5">
            {drives
              .filter((d) => d.driveType !== "network")
              .map((drive) => (
                <TreeBranch
                  key={drive.path}
                  path={drive.path}
                  label={drive.displayName}
                  depth={1}
                  icon={<DriveFluentIcon className="w-[17px] h-[17px]" isSystem={drive.isSystem} />}
                  activePath={activePath}
                  activePathKey={activePathKey}
                  onSelect={navigateActive}
                  onMiddleClick={openInNewTabActive}
                  onRightClick={(e, path) => handleDriveRightClick(e, path, drive.driveType)}
                />
              ))}
          </div>
        )}
      </div>

      {/* Network Section */}
      <div>
        <button
          type="button"
          onClick={() => setNetworkOpen((v) => !v)}
          className="w-full flex items-center gap-2 px-1.5 h-[30px] rounded-[6px] hover:bg-[var(--bg-hover)] text-[13px] font-medium text-[var(--text-primary)]"
        >
          <span className="w-4 h-4 flex items-center justify-center text-[var(--text-muted)]">
            {networkOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </span>
          <NetworkFluentIcon className="w-[17px] h-[17px]" />
          <span>{t.sidebar.network}</span>
        </button>

        {networkOpen && (
          <div className="mt-0.5 space-y-0.5">
            {networkEntries.length > 0 ? (
              networkEntries.map((net) => (
                <TreeBranch
                  key={net.path}
                  path={net.path}
                  label={net.name}
                  depth={1}
                  icon={<DriveFluentIcon className="w-[17px] h-[17px]" />}
                  activePath={activePath}
                  activePathKey={activePathKey}
                  onSelect={navigateActive}
                  onMiddleClick={openInNewTabActive}
                  onRightClick={handleNetworkRightClick}
                />
              ))
            ) : (
              <div className="pl-9 py-1 text-[11.5px] text-[var(--text-muted)]">
                {t.sidebar.noNetwork}
              </div>
            )}
          </div>
        )}
      </div>

      {/* WSL Section */}
      <div>
        <button
          type="button"
          onClick={() => setWslOpen((v) => !v)}
          className="w-full flex items-center gap-2 px-1.5 h-[30px] rounded-[6px] hover:bg-[var(--bg-hover)] text-[13px] font-medium text-[var(--text-primary)]"
        >
          <span className="w-4 h-4 flex items-center justify-center text-[var(--text-muted)]">
            {wslOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </span>
          <WslFluentIcon className="w-[17px] h-[17px]" />
          <span>{t.sidebar.wsl}</span>
        </button>

        {wslOpen && (
          <div className="mt-0.5 space-y-0.5">
            {wslDistros.length > 0 ? (
              wslDistros.map((distro) => (
                <TreeBranch
                  key={distro.path}
                  path={distro.path}
                  label={distro.name}
                  depth={1}
                  icon={<WslFluentIcon className="w-[16px] h-[16px]" />}
                  activePath={activePath}
                  activePathKey={activePathKey}
                  onSelect={navigateActive}
                  onMiddleClick={openInNewTabActive}
                  onRightClick={handleWslRightClick}
                />
              ))
            ) : (
              <div className="pl-9 py-1 text-[11.5px] text-[var(--text-muted)]">
                {t.sidebar.noWsl}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Recent Section */}
      {recentEnabled && (
        <div>
          <button
            type="button"
            onClick={() => setRecentOpen((v) => !v)}
            className="w-full flex items-center gap-2 px-1.5 h-[30px] rounded-[6px] hover:bg-[var(--bg-hover)] text-[13px] font-medium text-[var(--text-primary)]"
          >
            <span className="w-4 h-4 flex items-center justify-center text-[var(--text-muted)]">
              {recentOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </span>
            <RecentFluentIcon className="w-[17px] h-[17px]" />
            <span>{t.sidebar.recent}</span>
          </button>

          {recentOpen && (
            <div className="mt-0.5 space-y-0.5">
              {recentPaths.length > 0 ? (
                recentPaths.slice(0, recentLimit).map((rp) => {
                  const kf = findKnownFolderByPath(rp, knownFolders);
                  return (
                    <SidebarRow
                      key={rp}
                      label={getTabTitle(rp)}
                      title={rp}
                      icon={
                        kf ? (
                          <KnownFolderFluentIcon id={kf.id} className="w-[17px] h-[17px]" />
                        ) : (
                          <FolderFluentIcon className="w-[17px] h-[17px]" />
                        )
                      }
                      active={activePathKey === normalizeFolderKey(rp)}
                      onClick={() => navigateActive(rp)}
                      onMiddleClick={() => openInNewTabActive(rp)}
                      onContextMenu={(e) =>
                        openSidebarContextMenu(e, { path: rp, source: "recent" })
                      }
                    />
                  );
                })
              ) : (
                <div className="pl-9 py-1 text-[11.5px] text-[var(--text-muted)]">
                  {t.sidebar.noRecent}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {pinContextMenu && (
        <SidebarContextMenu
          menu={pinContextMenu}
          activePane={activePane}
          onClose={() => setPinContextMenu(null)}
          onOpenNewTab={openInNewTabActive}
          onRefreshSidebarData={refreshSidebarData}
          onOpenNativeMenu={openSidebarNativeMenu}
        />
      )}
    </aside>
  );
};
