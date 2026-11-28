import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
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
  Scissors,
  SquareArrowOutUpRight,
  Terminal,
  Trash2,
} from "lucide-react";
import { getDictionary } from "../../i18n";
import {
  deleteSelectedPaths,
  performPaste,
  refreshBothPanes,
} from "../../lib/fileActions";
import { isPathPinned } from "../../lib/folderPrefs";
import { api } from "../../lib/tauri";
import { useAppStore } from "../../stores/useAppStore";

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
  const setIsDualPane = useAppStore((s) => s.setIsDualPane);
  const pinFolder = useAppStore((s) => s.pinFolder);
  const unpinFolder = useAppStore((s) => s.unpinFolder);
  const setRenamingPath = useAppStore((s) => s.setRenamingPath);
  const setPreviewTarget = useAppStore((s) => s.setPreviewTarget);
  const defaultTerminal = useAppStore((s) => s.defaultTerminal);
  const availableTerminals = useAppStore((s) => s.availableTerminals);
  const showToast = useAppStore((s) => s.showToast);

  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const [shiftHeld, setShiftHeld] = useState(false);

  useLayoutEffect(() => {
    if (!contextMenu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const maxX = window.innerWidth - rect.width - 8;
    const maxY = window.innerHeight - rect.height - 8;
    setPos({
      left: Math.max(8, Math.min(contextMenu.x, maxX)),
      top: Math.max(8, Math.min(contextMenu.y, maxY)),
    });
  }, [contextMenu]);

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
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [contextMenu, setContextMenu]);

  if (!contextMenu) return null;

  const { paneId, cwd, entries, isBlankArea } = contextMenu;
  const single = entries.length === 1 ? entries[0] : null;
  const paths = entries.map((e) => e.path);
  const targetPaths = paths.length > 0 ? paths : [cwd];
  const isPinned = Boolean(
    single?.isDir &&
      isPathPinned(single.path, knownFolders, hiddenKnownIds, customPinned)
  );
  const activeTerminalLabel = availableTerminals.find(
    (item) => item.id === defaultTerminal
  )?.label;
  const openTerminalLabel = activeTerminalLabel
    ? `${t.contextMenu.openTerminalIn} ${activeTerminalLabel}`
    : t.contextMenu.openTerminal;

  const closeAndRun = (fn: () => void | Promise<void>) => {
    setContextMenu(null);
    void fn();
  };

  const MenuItem: React.FC<{
    icon: React.ReactNode;
    label: string;
    shortcut?: string;
    danger?: boolean;
    onClick: (e: React.MouseEvent) => void;
  }> = ({ icon, label, shortcut, danger, onClick }) => (
    <button
      type="button"
      onClick={onClick}
      className={`w-full flex items-center justify-between gap-4 px-2.5 py-1.5 rounded-[5px] text-[12.5px] transition-colors ${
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
        <span className="text-[11px] text-[var(--text-muted)] shrink-0">{shortcut}</span>
      )}
    </button>
  );

  const Divider = () => <div className="my-1 h-px bg-[var(--border-subtle)]" />;

  return (
    <div
      ref={menuRef}
      style={{ left: pos.left, top: pos.top }}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-50 w-[238px] p-1 rounded-[9px] bg-[var(--bg-menu)] backdrop-blur-md shadow-[var(--shadow-menu)] select-none"
    >
      {!isBlankArea && single && (
        <>
          <MenuItem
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
              <MenuItem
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
              <MenuItem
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
              <MenuItem
                icon={<Columns2 className="w-3.5 h-3.5" />}
                label={t.contextMenu.openOtherPane}
                onClick={() =>
                  closeAndRun(() => {
                    const other = paneId === "left" ? "right" : "left";
                    setIsDualPane(true);
                    void navigatePane(other, single.path, true);
                  })
                }
              />
              <MenuItem
                icon={<SquareArrowOutUpRight className="w-3.5 h-3.5" />}
                label={t.contextMenu.openNewTab}
                onClick={() => closeAndRun(() => openNewTab(paneId, single.path, true))}
              />
            </>
          )}
          <Divider />
        </>
      )}

      {!isBlankArea && entries.length > 0 && (
        <>
          <MenuItem
            icon={<Scissors className="w-3.5 h-3.5" />}
            label={t.contextMenu.cut}
            shortcut="Ctrl+X"
            onClick={() =>
              closeAndRun(async () => {
                await api.clipboardSetFiles(paths, true);
                showToast(`Cut ${paths.length} item(s)`);
              })
            }
          />
          <MenuItem
            icon={<Copy className="w-3.5 h-3.5" />}
            label={t.contextMenu.copy}
            shortcut="Ctrl+C"
            onClick={() =>
              closeAndRun(async () => {
                await api.clipboardSetFiles(paths, false);
                showToast(`Copied ${paths.length} item(s)`);
              })
            }
          />
        </>
      )}

      <MenuItem
        icon={<ClipboardPaste className="w-3.5 h-3.5" />}
        label={t.contextMenu.paste}
        shortcut="Ctrl+V"
        onClick={() =>
          closeAndRun(() => {
            const dest = single?.isDir ? single.path : cwd;
            return performPaste(dest);
          })
        }
      />

      <MenuItem
        icon={<ClipboardCopy className="w-3.5 h-3.5" />}
        label={t.contextMenu.copyPath}
        onClick={() =>
          closeAndRun(async () => {
            await api.clipboardCopyText(targetPaths.join("\n"));
            showToast("Path copied to clipboard");
          })
        }
      />

      <Divider />

      <MenuItem
        icon={<Terminal className="w-3.5 h-3.5" />}
        label={openTerminalLabel}
        onClick={() =>
          closeAndRun(() =>
            api.openInTerminal(
              single?.isDir ? single.path : cwd,
              defaultTerminal
            )
          )
        }
      />

      {single?.isDir && (
        <MenuItem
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

      {isBlankArea && (
        <>
          <Divider />
          <MenuItem
            icon={<FolderPlus className="w-3.5 h-3.5" />}
            label={t.contextMenu.newFolder}
            shortcut="Ctrl+Shift+N"
            onClick={() => closeAndRun(onRequestNewFolder)}
          />
          <MenuItem
            icon={<FilePlus className="w-3.5 h-3.5" />}
            label={t.contextMenu.newFile}
            onClick={() => closeAndRun(onRequestNewFile)}
          />
        </>
      )}

      {!isBlankArea && entries.length > 0 && (
        <>
          <Divider />
          {single && (
            <MenuItem
              icon={<Edit3 className="w-3.5 h-3.5" />}
              label={t.contextMenu.rename}
              shortcut="F2"
              onClick={() =>
                closeAndRun(() => setRenamingPath({ paneId, path: single.path }))
              }
            />
          )}
          <MenuItem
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

      <Divider />

      <MenuItem
        icon={<Info className="w-3.5 h-3.5" />}
        label={t.contextMenu.properties}
        onClick={() =>
          closeAndRun(() =>
            api.showProperties(single ? single.path : cwd).then(refreshBothPanes)
          )
        }
      />

      <MenuItem
        icon={<MoreHorizontal className="w-3.5 h-3.5" />}
        label={t.contextMenu.showMoreOptions}
        shortcut="Shift+RClick"
        onClick={() => {
          const sx = Math.round(
            (contextMenu.x + window.screenX) * window.devicePixelRatio
          );
          const sy = Math.round(
            (contextMenu.y + window.screenY) * window.devicePixelRatio
          );
          closeAndRun(() =>
            api
              .showNativeContextMenu(targetPaths, sx, sy)
              .then(refreshBothPanes)
              .catch((e) => showToast(String(e), "error"))
          );
        }}
      />
    </div>
  );
};
