import React, { useEffect, useState } from "react";
import { CheckCircle2, Cloud, HardDrive } from "lucide-react";
import type { Translations } from "../../../i18n/en";
import { extractUriScheme } from "../../../lib/directoryProvider";
import { iconUrl, thumbUrl } from "../../../lib/format";
import type { FileEntry, ViewMode } from "../../../types";
import { FolderFluentIcon, KnownFolderFluentIcon } from "../../icons/FluentIcons";

interface FileListTileProps {
  entry: FileEntry;
  viewMode: Exclude<ViewMode, "details">;
  tileHeight: number;
  thumbBoxSize: number;
  thumbRequestSize: number;
  isSelected: boolean;
  isFocused: boolean;
  isDropTarget: boolean;
  isRenaming: boolean;
  knownFolderId?: string;
  customIconUrl?: string;
  refreshEpoch?: number;
  renameDraft: string;
  renameInputRef: React.RefObject<HTMLInputElement | null>;
  t: Translations;
  onRowClick: (e: React.MouseEvent, entry: FileEntry) => void;
  onRowDoubleClick: (entry: FileEntry) => void;
  onMiddleOpenFolder: (path: string) => void;
  onRowPointerDragStart: (
    e: React.PointerEvent,
    entry: FileEntry,
    isSelected: boolean
  ) => void;
  onRowContextMenu: (e: React.MouseEvent, entry: FileEntry) => void;
  onRenameDraftChange: (value: string) => void;
  onCommitRename: (entry: FileEntry) => void;
  onCancelRename: () => void;
}

const SYNC_BADGE_META = {
  cloud: {
    icon: <Cloud className="w-3 h-3 shrink-0" />,
    textClass: "text-sky-500",
    labelKey: "syncCloud" as const,
  },
  pinned: {
    icon: <HardDrive className="w-3 h-3 shrink-0" />,
    textClass: "text-emerald-500",
    labelKey: "syncPinned" as const,
  },
  available: {
    icon: <CheckCircle2 className="w-3 h-3 shrink-0" />,
    textClass: "text-emerald-500",
    labelKey: "syncAvailable" as const,
  },
} as const;

export const FileListTile = React.memo<FileListTileProps>(
  ({
    entry,
    viewMode,
    tileHeight,
    thumbBoxSize,
    thumbRequestSize,
    isSelected,
    isFocused,
    isDropTarget,
    isRenaming,
    knownFolderId,
    customIconUrl,
    refreshEpoch = 0,
    renameDraft,
    renameInputRef,
    t,
    onRowClick,
    onRowDoubleClick,
    onMiddleOpenFolder,
    onRowPointerDragStart,
    onRowContextMenu,
    onRenameDraftChange,
    onCommitRename,
    onCancelRename,
  }) => {
    const [thumbFailed, setThumbFailed] = useState(false);

    useEffect(() => {
      setThumbFailed(false);
    }, [entry.path, entry.modifiedMs, entry.size, thumbRequestSize, refreshEpoch]);

    const isUncFolder = entry.isDir && entry.path.startsWith("\\\\");
    const folderIconClass =
      viewMode === "grid-large"
        ? "w-20 h-20 shrink-0 pointer-events-none"
        : "w-14 h-14 shrink-0 pointer-events-none";
    const syncMeta =
      entry.syncStatus && entry.syncStatus in SYNC_BADGE_META
        ? SYNC_BADGE_META[entry.syncStatus as keyof typeof SYNC_BADGE_META]
        : null;

    return (
      <div
        data-drop-folder={entry.isDir ? entry.path : undefined}
        onClick={(e) => onRowClick(e, entry)}
        onDoubleClick={(e) => {
          if (isRenaming) return;
          e.stopPropagation();
          onRowDoubleClick(entry);
        }}
        onAuxClick={(e) => {
          if (e.button === 1 && entry.isDir) {
            e.preventDefault();
            e.stopPropagation();
            onMiddleOpenFolder(entry.path);
          }
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || isRenaming) return;
          const hitFileLabel = Boolean(
            (e.target as HTMLElement | null)?.closest('[data-file-hit="true"]')
          );
          if (isSelected || hitFileLabel) {
            e.stopPropagation();
            onRowPointerDragStart(e, entry, isSelected);
          }
        }}
        onContextMenu={(e) => {
          if (isRenaming) return;
          onRowContextMenu(e, entry);
        }}
        style={{ height: `${tileHeight}px` }}
        title={entry.name}
        className={`relative flex flex-col items-center justify-between px-2 pt-2 pb-1.5 rounded-[7px] cursor-default transition-colors select-none min-w-0 ${
          isDropTarget
            ? "bg-[var(--accent-soft)] ring-1 ring-inset ring-[var(--accent)]"
            : isSelected
            ? "bg-[var(--bg-selected)] hover:bg-[var(--bg-selected-hover)]"
            : "hover:bg-[var(--bg-hover)]"
        } ${isFocused ? "ring-1 ring-inset ring-[var(--accent)]/50" : ""} ${
          entry.isHidden ? "opacity-65" : ""
        }`}
      >
        {/* Thumbnail / Icon Box */}
        <div
          data-file-hit="true"
          style={{ width: `${thumbBoxSize}px`, height: `${thumbBoxSize}px` }}
          className="relative flex items-center justify-center shrink-0"
        >
          {knownFolderId ? (
            <KnownFolderFluentIcon id={knownFolderId} className={folderIconClass} />
          ) : customIconUrl && (entry.isDir || thumbFailed) ? (
            <img
              src={customIconUrl}
              alt=""
              draggable={false}
              className={
                viewMode === "grid-large"
                  ? "w-16 h-16 object-contain pointer-events-none"
                  : "w-11 h-11 object-contain pointer-events-none"
              }
            />
          ) : isUncFolder ? (
            <FolderFluentIcon className={folderIconClass} />
          ) : !thumbFailed && extractUriScheme(entry.path) === null ? (
            <img
              src={thumbUrl(
                entry.path,
                thumbRequestSize,
                entry.modifiedMs,
                entry.size,
                refreshEpoch
              )}
              alt=""
              loading="lazy"
              draggable={false}
              onError={() => setThumbFailed(true)}
              className="max-w-full max-h-full object-contain rounded-[4px] pointer-events-none"
            />
          ) : (
            <img
              src={iconUrl(
                entry.path,
                32,
                entry.isDir,
                entry.modifiedMs,
                entry.size,
                refreshEpoch
              )}
              alt=""
              loading="lazy"
              draggable={false}
              style={{ filter: "var(--file-icon-filter)" }}
              className="w-10 h-10 object-contain pointer-events-none"
            />
          )}

          {syncMeta && (
            <span
              title={t.columns[syncMeta.labelKey]}
              className={`absolute -bottom-0.5 -right-0.5 p-0.5 rounded-full bg-[var(--bg-surface)] shadow-sm ${syncMeta.textClass}`}
            >
              {syncMeta.icon}
            </span>
          )}
        </div>

        {/* Name / Inline Rename */}
        <div className="w-full min-w-0 flex justify-center">
          {isRenaming ? (
            <input
              ref={renameInputRef}
              type="text"
              value={renameDraft}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.stopPropagation()}
              onChange={(e) => onRenameDraftChange(e.target.value)}
              onBlur={() => onCommitRename(entry)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") {
                  onCommitRename(entry);
                } else if (e.key === "Escape") {
                  onCancelRename();
                }
              }}
              className="w-full h-6 px-1.5 rounded bg-[var(--bg-surface)] border border-[var(--accent)] outline-none text-[12px] text-center"
            />
          ) : (
            <span
              data-file-hit="true"
              className="max-w-full text-[12px] leading-[1.3] text-[var(--text-primary)] text-center break-words line-clamp-2"
            >
              {entry.name}
            </span>
          )}
        </div>
      </div>
    );
  }
);

FileListTile.displayName = "FileListTile";
