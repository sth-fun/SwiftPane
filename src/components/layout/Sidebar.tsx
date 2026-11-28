import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUpFromLine,
  ChevronDown,
  ChevronRight,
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
import { getDictionary } from "../../i18n";
import { findKnownFolderByPath, isPathPinned, normalizeFolderKey } from "../../lib/folderPrefs";
import { getTabTitle } from "../../lib/format";
import { api } from "../../lib/tauri";
import { useAppStore } from "../../stores/useAppStore";
import {
  VIRTUAL_HOME,
  VIRTUAL_RECYCLE_BIN,
  type FileEntry,
} from "../../types";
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

interface TreeBranchProps {
  path: string;
  label: string;
  depth: number;
  icon: React.ReactNode;
  activePath: string;
  onSelect: (path: string) => void;
  onMiddleClick: (path: string) => void;
  onRightClick?: (e: React.MouseEvent, path: string) => void;
}

const TreeBranch: React.FC<TreeBranchProps> = ({
  path,
  label,
  depth,
  icon,
  activePath,
  onSelect,
  onMiddleClick,
  onRightClick,
}) => {
  const showHidden = useAppStore((s) => s.showHidden);
  const knownFolders = useAppStore((s) => s.knownFolders);
  const fsRevision = useAppStore((s) => s.fsRevision);
  const lastFsChangedPath = useAppStore((s) => s.lastFsChangedPath);
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [children, setChildren] = useState<FileEntry[] | null>(null);
  const staleRef = useRef(false);
  const fetchSeqRef = useRef(0);
  const lastAppliedRevRef = useRef(fsRevision);
  const lastShowHiddenRef = useRef(showHidden);

  const isSelected = activePath.toLowerCase() === path.toLowerCase();

  const fetchChildren = useCallback(
    async (showLoadingSpinner: boolean) => {
      const seq = ++fetchSeqRef.current;
      if (showLoadingSpinner) setLoading(true);
      try {
        const dirs = await api.listSubfolders(path, showHidden);
        if (fetchSeqRef.current === seq) {
          setChildren(dirs);
        }
      } catch {
        if (fetchSeqRef.current === seq) {
          setChildren([]);
        }
      } finally {
        if (showLoadingSpinner && fetchSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [path, showHidden]
  );

  useEffect(() => {
    const revChanged = fsRevision !== lastAppliedRevRef.current;
    const hiddenChanged = showHidden !== lastShowHiddenRef.current;
    if (!revChanged && !hiddenChanged) return;

    lastAppliedRevRef.current = fsRevision;
    lastShowHiddenRef.current = showHidden;

    const matchesChange =
      hiddenChanged ||
      lastFsChangedPath === null ||
      lastFsChangedPath === normalizeFolderKey(path);

    if (!matchesChange) return;

    if (expanded) {
      staleRef.current = false;
      void fetchChildren(false);
    } else if (children !== null) {
      staleRef.current = true;
    }
  }, [
    fsRevision,
    lastFsChangedPath,
    showHidden,
    expanded,
    path,
    children,
    fetchChildren,
  ]);

  const toggleExpand = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = !expanded;
    setExpanded(next);
    if (next && (children === null || staleRef.current) && !loading) {
      staleRef.current = false;
      await fetchChildren(children === null);
    }
  };

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        onClick={() => onSelect(path)}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            onMiddleClick(path);
          }
        }}
        onContextMenu={(e) => onRightClick?.(e, path)}
        style={{ paddingLeft: `${8 + depth * 14}px` }}
        className={`relative group flex items-center gap-1.5 h-[30px] pr-2 rounded-[6px] cursor-pointer text-[13px] transition-colors ${
          isSelected
            ? "bg-[var(--bg-pill-active)] shadow-[var(--shadow-card)] font-medium text-[var(--text-primary)]"
            : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        }`}
      >
        {isSelected && (
          <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full bg-[var(--accent)]" />
        )}
        <button
          type="button"
          onClick={(e) => void toggleExpand(e)}
          className="w-4 h-4 shrink-0 flex items-center justify-center rounded hover:bg-[var(--bg-active)] text-[var(--text-muted)]"
        >
          {expanded ? (
            <ChevronDown className="w-3 h-3" />
          ) : (
            <ChevronRight className="w-3 h-3" />
          )}
        </button>
        <span className="shrink-0 flex items-center justify-center">{icon}</span>
        <span className="truncate">{label}</span>
      </div>

      {expanded && (
        <div className="mt-0.5 space-y-0.5">
          {loading ? (
            <div
              style={{ paddingLeft: `${30 + depth * 14}px` }}
              className="text-[11.5px] text-[var(--text-muted)] py-1"
            >
              {t.sidebar.loading}
            </div>
          ) : children && children.length > 0 ? (
            children.map((sub) => {
              const kf = findKnownFolderByPath(sub.path, knownFolders);
              return (
                <TreeBranch
                  key={sub.path}
                  path={sub.path}
                  label={sub.name}
                  depth={depth + 1}
                  icon={
                    kf ? (
                      <KnownFolderFluentIcon id={kf.id} className="w-4 h-4" />
                    ) : (
                      <FolderFluentIcon className="w-4 h-4" />
                    )
                  }
                  activePath={activePath}
                  onSelect={onSelect}
                  onMiddleClick={onMiddleClick}
                  onRightClick={onRightClick}
                />
              );
            })
          ) : (
            <div
              style={{ paddingLeft: `${30 + depth * 14}px` }}
              className="text-[11.5px] text-[var(--text-muted)] py-1"
            >
              {t.sidebar.emptyFolder}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

interface SidebarRowProps {
  label: string;
  title?: string;
  icon: React.ReactNode;
  active: boolean;
  indent?: boolean;
  onClick: () => void;
  onMiddleClick?: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}

const SidebarRow: React.FC<SidebarRowProps> = ({
  label,
  title,
  icon,
  active,
  indent = true,
  onClick,
  onMiddleClick,
  onContextMenu,
}) => (
  <div
    role="button"
    tabIndex={0}
    title={title}
    onClick={onClick}
    onAuxClick={(e) => {
      if (e.button === 1 && onMiddleClick) {
        e.preventDefault();
        onMiddleClick();
      }
    }}
    onContextMenu={onContextMenu}
    className={`relative flex items-center gap-2.5 h-[31px] pr-2.5 rounded-[6px] cursor-pointer text-[13px] transition-colors ${
      indent ? "pl-8" : "pl-3"
    } ${
      active
        ? "bg-[var(--bg-pill-active)] shadow-[var(--shadow-card)] font-medium text-[var(--text-primary)]"
        : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
    }`}
  >
    {active && (
      <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full bg-[var(--accent)]" />
    )}
    <span className="shrink-0 flex items-center justify-center">{icon}</span>
    <span className="truncate">{label}</span>
  </div>
);

export const Sidebar: React.FC = () => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const sidebarWidth = useAppStore((s) => s.sidebarWidth);
  const activePane = useAppStore((s) => s.activePane);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const knownFolders = useAppStore((s) => s.knownFolders);
  const drives = useAppStore((s) => s.drives);
  const wslDistros = useAppStore((s) => s.wslDistros);
  const networkEntries = useAppStore((s) => s.networkEntries);
  const customPinned = useAppStore((s) => s.customPinned);
  const hiddenKnownIds = useAppStore((s) => s.hiddenKnownIds);
  const recentEnabled = useAppStore((s) => s.recentEnabled);
  const recentLimit = useAppStore((s) => s.recentLimit);
  const recentPaths = useAppStore((s) => s.recentPaths);
  const dragState = useAppStore((s) => s.dragState);

  const navigatePane = useAppStore((s) => s.navigatePane);
  const openNewTab = useAppStore((s) => s.openNewTab);
  const refreshDrives = useAppStore((s) => s.refreshDrives);
  const notifyFsChanged = useAppStore((s) => s.notifyFsChanged);
  const pinFolder = useAppStore((s) => s.pinFolder);
  const unpinFolder = useAppStore((s) => s.unpinFolder);
  const removeRecentPath = useAppStore((s) => s.removeRecentPath);
  const clearRecentPaths = useAppStore((s) => s.clearRecentPaths);
  const defaultTerminal = useAppStore((s) => s.defaultTerminal);
  const availableTerminals = useAppStore((s) => s.availableTerminals);
  const showToast = useAppStore((s) => s.showToast);

  const [pinnedOpen, setPinnedOpen] = useState(true);
  const [drivesOpen, setDrivesOpen] = useState(true);
  const [networkOpen, setNetworkOpen] = useState(false);
  const [wslOpen, setWslOpen] = useState(false);
  const [recentOpen, setRecentOpen] = useState(true);
  const [pinContextMenu, setPinContextMenu] = useState<{
    x: number;
    y: number;
    path: string | null;
    source: "pin" | "drive" | "network" | "wsl" | "recent" | "sidebar";
    driveType?: string;
  } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!pinContextMenu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    setMenuPos({
      left: Math.max(8, Math.min(pinContextMenu.x, window.innerWidth - rect.width - 8)),
      top: Math.max(8, Math.min(pinContextMenu.y, window.innerHeight - rect.height - 8)),
    });
  }, [pinContextMenu]);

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

  const currentTab =
    tabs[activePane].find((tb) => tb.id === activeTabId[activePane]) ?? tabs[activePane][0];
  const activePath = currentTab?.path ?? VIRTUAL_HOME;

  const navigateActive = (path: string) => {
    void navigatePane(activePane, path, true);
  };

  const openInNewTabActive = (path: string) => {
    void openNewTab(activePane, path, true);
  };

  const refreshSidebarData = (targetPath?: string | null) => {
    void refreshDrives();
    void api
      .getWslDistros()
      .then((list) => useAppStore.setState({ wslDistros: list }))
      .catch(() => {});
    notifyFsChanged(targetPath ?? null);
  };

  const openNativeMenu = (targetPath: string, clientX: number, clientY: number) => {
    const sx = Math.round((clientX + window.screenX) * window.devicePixelRatio);
    const sy = Math.round((clientY + window.screenY) * window.devicePixelRatio);
    void api
      .showNativeContextMenu([targetPath], sx, sy)
      .then(() => refreshSidebarData(targetPath))
      .catch((e) => showToast(String(e), "error"));
  };

  const openSidebarContextMenu = (
    e: React.MouseEvent,
    payload: {
      path: string | null;
      source: "pin" | "drive" | "network" | "wsl" | "recent" | "sidebar";
      driveType?: string;
    }
  ) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.shiftKey && payload.path) {
      setPinContextMenu(null);
      openNativeMenu(payload.path, e.clientX, e.clientY);
      return;
    }
    setPinContextMenu({
      x: e.clientX,
      y: e.clientY,
      path: payload.path,
      source: payload.source,
      driveType: payload.driveType,
    });
  };

  const leaveDriveIfActive = async (drivePath: string) => {
    const drivePrefix = `${drivePath.slice(0, 2).toLowerCase()}\\`;
    const state = useAppStore.getState();
    for (const p of ["left", "right"] as const) {
      const tab = state.getActiveTab(p);
      if (tab && tab.path.toLowerCase().startsWith(drivePrefix)) {
        await navigatePane(p, VIRTUAL_HOME, true);
      }
    }
  };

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

  const isHoverPinDrop = Boolean(dragState?.active && dragState.hoverPinSection);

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
                  active={activePath.toLowerCase() === kf.path.toLowerCase()}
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
                active={activePath.toLowerCase() === cp.path.toLowerCase()}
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
                  onSelect={navigateActive}
                  onMiddleClick={openInNewTabActive}
                  onRightClick={(e, path) =>
                    openSidebarContextMenu(e, {
                      path,
                      source: "drive",
                      driveType: /^[a-zA-Z]:\\?$/.test(path) ? drive.driveType : undefined,
                    })
                  }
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
                  onSelect={navigateActive}
                  onMiddleClick={openInNewTabActive}
                  onRightClick={(e, path) =>
                    openSidebarContextMenu(e, { path, source: "network" })
                  }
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
                  onSelect={navigateActive}
                  onMiddleClick={openInNewTabActive}
                  onRightClick={(e, path) =>
                    openSidebarContextMenu(e, { path, source: "wsl" })
                  }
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
                      active={activePath.toLowerCase() === rp.toLowerCase()}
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

      {/* Sidebar context menu */}
      {pinContextMenu && (() => {
        const menuPath = pinContextMenu.path;
        const isDriveRoot = Boolean(menuPath && /^[a-zA-Z]:\\?$/.test(menuPath));
        const canEject =
          pinContextMenu.source === "drive" &&
          isDriveRoot &&
          (pinContextMenu.driveType === "cdrom" ||
            pinContextMenu.driveType === "removable");
        const canDisconnect = pinContextMenu.source === "network" && isDriveRoot;
        const menuIsPinned = Boolean(
          menuPath &&
            (pinContextMenu.source === "pin" ||
              isPathPinned(
                menuPath,
                knownFolders,
                hiddenKnownIds,
                customPinned
              ))
        );
        const canPin = Boolean(
          menuPath &&
            !menuIsPinned &&
            !isDriveRoot &&
            pinContextMenu.source !== "network" &&
            pinContextMenu.source !== "wsl"
        );
        const activeTerminalLabel = availableTerminals.find(
          (item) => item.id === defaultTerminal
        )?.label;
        const openTerminalLabel = activeTerminalLabel
          ? `${t.contextMenu.openTerminalIn} ${activeTerminalLabel}`
          : t.contextMenu.openTerminal;

        const MenuItem = ({
          icon,
          label,
          shortcut,
          danger = false,
          onClick,
        }: {
          icon: React.ReactNode;
          label: string;
          shortcut?: string;
          danger?: boolean;
          onClick: () => void | Promise<void>;
        }) => (
          <button
            type="button"
            onClick={() => {
              setPinContextMenu(null);
              void onClick();
            }}
            className={`w-full flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-[5px] text-[12.5px] transition-colors ${
              danger
                ? "text-[var(--danger)] hover:bg-red-500/10"
                : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <span
                className={`w-4 h-4 flex items-center justify-center shrink-0 ${
                  danger ? "text-[var(--danger)]" : "text-[var(--text-secondary)]"
                }`}
              >
                {icon}
              </span>
              <span className="truncate">{label}</span>
            </span>
            {shortcut && (
              <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                {shortcut}
              </span>
            )}
          </button>
        );

        const Divider = () => (
          <div className="my-1 h-px bg-[var(--border-subtle)]" />
        );

        return (
          <div
            ref={menuRef}
            style={{ left: menuPos.left, top: menuPos.top }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            className={`fixed z-50 ${
              menuPath ? "w-[238px]" : "w-[180px]"
            } p-1 flex flex-col rounded-[9px] bg-[var(--bg-menu)] backdrop-blur-md shadow-[var(--shadow-menu)] select-none`}
          >
            {menuPath ? (
              <>
                <MenuItem
                  icon={<Columns2 className="w-3.5 h-3.5" />}
                  label={t.sidebar.openOtherPane}
                  onClick={() => {
                    const other = activePane === "left" ? "right" : "left";
                    useAppStore.getState().setIsDualPane(true);
                    void navigatePane(other, menuPath, true);
                  }}
                />
                <MenuItem
                  icon={<SquareArrowOutUpRight className="w-3.5 h-3.5" />}
                  label={t.sidebar.openNewTab}
                  onClick={() => openInNewTabActive(menuPath)}
                />

                <Divider />

                <MenuItem
                  icon={<ClipboardCopy className="w-3.5 h-3.5" />}
                  label={t.contextMenu.copyPath}
                  onClick={async () => {
                    await api.clipboardCopyText(menuPath);
                    showToast("Path copied to clipboard");
                  }}
                />
                <MenuItem
                  icon={<Terminal className="w-3.5 h-3.5" />}
                  label={openTerminalLabel}
                  onClick={() =>
                    api
                      .openInTerminal(menuPath, defaultTerminal)
                      .catch((e) => showToast(String(e), "error"))
                  }
                />

                <Divider />

                {canEject && (
                  <MenuItem
                    icon={<ArrowUpFromLine className="w-3.5 h-3.5" />}
                    label={t.sidebar.eject}
                    onClick={async () => {
                      try {
                        await leaveDriveIfActive(menuPath);
                        await api.ejectDrive(menuPath);
                        void refreshDrives();
                        showToast(`Ejected ${menuPath.slice(0, 2).toUpperCase()}`);
                      } catch (err) {
                        showToast(String(err), "error");
                      }
                    }}
                  />
                )}
                {canDisconnect && (
                  <MenuItem
                    icon={<Unplug className="w-3.5 h-3.5" />}
                    label={t.sidebar.disconnect}
                    danger
                    onClick={async () => {
                      try {
                        await leaveDriveIfActive(menuPath);
                        await api.disconnectNetworkDrive(menuPath);
                        void refreshDrives();
                        showToast(
                          `Disconnected ${menuPath.slice(0, 2).toUpperCase()}`
                        );
                      } catch (err) {
                        showToast(String(err), "error");
                      }
                    }}
                  />
                )}
                {canPin && (
                  <MenuItem
                    icon={<Pin className="w-3.5 h-3.5" />}
                    label={t.sidebar.pinFolder}
                    onClick={() => {
                      pinFolder(getTabTitle(menuPath), menuPath);
                    }}
                  />
                )}
                {menuIsPinned && (
                  <MenuItem
                    icon={<PinOff className="w-3.5 h-3.5" />}
                    label={t.sidebar.unpin}
                    danger
                    onClick={() => unpinFolder(menuPath)}
                  />
                )}
                {pinContextMenu.source === "recent" && (
                  <>
                    <MenuItem
                      icon={<X className="w-3.5 h-3.5" />}
                      label={t.sidebar.removeRecent}
                      onClick={() => removeRecentPath(menuPath)}
                    />
                    <MenuItem
                      icon={<Trash2 className="w-3.5 h-3.5" />}
                      label={t.sidebar.clearRecent}
                      danger
                      onClick={() => clearRecentPaths()}
                    />
                  </>
                )}
                <MenuItem
                  icon={<RefreshCw className="w-3.5 h-3.5" />}
                  label={t.sidebar.refresh}
                  onClick={() => refreshSidebarData(menuPath)}
                />

                <Divider />

                <MenuItem
                  icon={<Info className="w-3.5 h-3.5" />}
                  label={t.contextMenu.properties}
                  onClick={() =>
                    api
                      .showProperties(menuPath)
                      .catch((e) => showToast(String(e), "error"))
                  }
                />
                <MenuItem
                  icon={<MoreHorizontal className="w-3.5 h-3.5" />}
                  label={t.contextMenu.showMoreOptions}
                  shortcut="Shift+RClick"
                  onClick={() =>
                    openNativeMenu(menuPath, pinContextMenu.x, pinContextMenu.y)
                  }
                />
              </>
            ) : (
              <MenuItem
                icon={<RefreshCw className="w-3.5 h-3.5" />}
                label={t.sidebar.refresh}
                onClick={() => refreshSidebarData(null)}
              />
            )}
          </div>
        );
      })()}
    </aside>
  );
};
