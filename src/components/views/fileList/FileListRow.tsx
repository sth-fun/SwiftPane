import React from "react";
import { CheckCircle2, Cloud, HardDrive } from "lucide-react";
import { getFileTypeLabel } from "../../../i18n";
import type { Translations } from "../../../i18n/en";
import {
  formatAttributes,
  formatBytes,
  formatDateTime,
  iconUrl,
} from "../../../lib/format";
import type { ResolvedPluginColumn } from "../../../plugins/types";
import type {
  ColumnKey,
  DateFormatMode,
  FileEntry,
  LocaleCode,
  SizeFormatMode,
} from "../../../types";
import { KnownFolderFluentIcon } from "../../icons/FluentIcons";

interface FileListRowProps {
  entry: FileEntry;
  translateY: number;
  rowHeight: number;
  gridTemplate: string;
  visibleColumns: ColumnKey[];
  pluginColumns?: ResolvedPluginColumn[];
  pluginCellValues?: Record<string, string>;
  dateFormat: DateFormatMode;
  sizeFormat: SizeFormatMode;
  locale: LocaleCode;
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
    icon: <Cloud className="w-3.5 h-3.5 shrink-0" />,
    textClass: "text-sky-500",
    labelKey: "syncCloud" as const,
  },
  pinned: {
    icon: <HardDrive className="w-3.5 h-3.5 shrink-0" />,
    textClass: "text-emerald-500",
    labelKey: "syncPinned" as const,
  },
  available: {
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />,
    textClass: "text-emerald-500",
    labelKey: "syncAvailable" as const,
  },
} as const;

export const FileListRow = React.memo<FileListRowProps>(({
  entry,
  translateY,
  rowHeight,
  gridTemplate,
  visibleColumns,
  pluginColumns,
  pluginCellValues,
  dateFormat,
  sizeFormat,
  locale,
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
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        width: "100%",
        height: `${rowHeight}px`,
        transform: `translateY(${translateY}px)`,
        gridTemplateColumns: gridTemplate,
      }}
      className={`grid items-center px-2.5 text-[12.5px] cursor-default transition-colors ${
        isDropTarget
          ? "bg-[var(--accent-soft)] ring-1 ring-inset ring-[var(--accent)]"
          : isSelected
          ? "bg-[var(--bg-selected)] hover:bg-[var(--bg-selected-hover)]"
          : "hover:bg-[var(--bg-hover)]"
      } ${isFocused ? "ring-1 ring-inset ring-[var(--accent)]/40" : ""} ${
        entry.isHidden ? "opacity-65" : ""
      }`}
    >
      {visibleColumns.map((col) => {
        switch (col) {
          case "name": {
            const entryIcon = knownFolderId ? (
              <KnownFolderFluentIcon
                id={knownFolderId}
                className="w-4 h-4 shrink-0 pointer-events-none"
              />
            ) : customIconUrl ? (
              <img
                src={customIconUrl}
                alt=""
                draggable={false}
                className="w-4 h-4 shrink-0 object-contain pointer-events-none"
              />
            ) : (
              <img
                src={iconUrl(
                  entry.path,
                  20,
                  entry.isDir,
                  entry.modifiedMs,
                  entry.size,
                  refreshEpoch
                )}
                alt=""
                loading="lazy"
                draggable={false}
                style={{ filter: "var(--file-icon-filter)" }}
                className="w-4 h-4 shrink-0 pointer-events-none"
              />
            );
            return (
              <div key={col} className="flex items-center gap-2 min-w-0 pr-2">
                {isRenaming ? (
                  <>
                    {entryIcon}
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
                      className="flex-1 min-w-0 h-6 px-1.5 rounded bg-[var(--bg-surface)] border border-[var(--accent)] outline-none text-[12.5px]"
                    />
                  </>
                ) : (
                  <div
                    data-file-hit="true"
                    className="inline-flex items-center gap-2 min-w-0 max-w-full"
                  >
                    {entryIcon}
                    <span className="truncate text-[var(--text-primary)]">
                      {entry.name}
                    </span>
                  </div>
                )}
              </div>
            );
          }
          case "created":
          case "modified":
          case "accessed": {
            const ts =
              col === "created"
                ? entry.createdMs
                : col === "modified"
                ? entry.modifiedMs
                : entry.accessedMs ?? 0;
            return (
              <div
                key={col}
                title={formatDateTime(ts, "seconds", t)}
                className="truncate text-[var(--text-secondary)] tabular-nums pr-2"
              >
                {formatDateTime(ts, dateFormat, t)}
              </div>
            );
          }
          case "extension":
            return (
              <div
                key={col}
                className="truncate text-[var(--text-secondary)] mono-font text-[11.5px] pr-2"
              >
                {entry.isDir ? "—" : entry.extension ? `.${entry.extension}` : "—"}
              </div>
            );
          case "file_type":
            return (
              <div key={col} className="truncate text-[var(--text-secondary)] pr-2">
                {getFileTypeLabel(entry, t)}
              </div>
            );
          case "size":
            return (
              <div
                key={col}
                title={
                  entry.isDir ? undefined : formatBytes(entry.size, "bytes", locale)
                }
                className="truncate text-right text-[var(--text-secondary)] tabular-nums pr-2"
              >
                {entry.isDir ? "—" : formatBytes(entry.size, sizeFormat, locale)}
              </div>
            );
          case "attributes": {
            const attr = formatAttributes(entry.attributes ?? 0, t);
            return (
              <div
                key={col}
                title={attr.detail}
                className="truncate text-[var(--text-secondary)] mono-font text-[11.5px] pr-2"
              >
                {attr.short}
              </div>
            );
          }
          case "sync_status": {
            const badge = entry.syncStatus ? SYNC_BADGE_META[entry.syncStatus] : undefined;
            if (!badge) {
              return (
                <div key={col} className="truncate text-[var(--text-muted)] pr-2">
                  —
                </div>
              );
            }
            return (
              <div
                key={col}
                className={`flex items-center gap-1.5 truncate ${badge.textClass} text-[12px] pr-2`}
              >
                {badge.icon}
                <span className="truncate">{t.columns[badge.labelKey]}</span>
              </div>
            );
          }
        }
      })}
      {pluginColumns?.map((pCol) => {
        const val = pluginCellValues?.[pCol.fullKey];
        return (
          <div
            key={pCol.fullKey}
            title={val || undefined}
            className={`truncate text-[var(--text-secondary)] pr-2 ${
              pCol.column.align === "right" ? "text-right tabular-nums" : ""
            }`}
          >
            {val && val.length > 0 ? val : "—"}
          </div>
        );
      })}
    </div>
  );
});
