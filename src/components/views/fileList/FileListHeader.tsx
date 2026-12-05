import React from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { Translations } from "../../../i18n/en";
import { ALL_COLUMNS, COLUMN_MAP } from "../../../lib/columns";
import { hasCustomFolderSort } from "../../../lib/folderPrefs";
import { useAppStore } from "../../../stores/useAppStore";
import { PopupMenuContainer } from "../../common/PopupMenu";
import type { ResolvedPluginColumn } from "../../../plugins/types";
import type {
  ColumnKey,
  PaneId,
  SortDirection,
  SortField,
} from "../../../types";
import type { DragColumnState } from "./useFileListColumns";

interface FileListHeaderProps {
  headerRowRef: React.RefObject<HTMLDivElement | null>;
  paneId: PaneId;
  visibleColumns: ColumnKey[];
  pluginColumns?: ResolvedPluginColumn[];
  sortField: SortField;
  sortDirection: SortDirection;
  gridTemplate: string;
  activeResizeCol: ColumnKey | null;
  activePluginResizeKey?: string | null;
  dragCol: DragColumnState | null;
  suppressNextSortClickRef: React.MutableRefObject<boolean>;
  t: Translations;
  onSort: (paneId: PaneId, col: SortField) => void;
  onAutoFitColumn: (col: ColumnKey) => void;
  onStartResize: (col: ColumnKey, startX: number, cellEl: HTMLElement | null) => void;
  onStartPluginResize?: (
    fullKey: string,
    defaultWidth: number,
    startX: number,
    cellEl: HTMLElement | null
  ) => void;
  onStartColumnReorder: (col: ColumnKey, fromIdx: number, startX: number) => void;
  onColumnContextMenu: (e: React.MouseEvent, col: ColumnKey) => void;
}

export const FileListHeader: React.FC<FileListHeaderProps> = React.memo(({
  headerRowRef,
  paneId,
  visibleColumns,
  pluginColumns = [],
  sortField,
  sortDirection,
  gridTemplate,
  activeResizeCol,
  activePluginResizeKey = null,
  dragCol,
  suppressNextSortClickRef,
  t,
  onSort,
  onAutoFitColumn,
  onStartResize,
  onStartPluginResize,
  onStartColumnReorder,
  onColumnContextMenu,
}) => {
  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) return null;
    return sortDirection === "asc" ? (
      <ArrowUp className="w-3 h-3 text-[var(--accent)] shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[var(--accent)] shrink-0" />
    );
  };

  return (
    <div
      ref={headerRowRef}
      style={{ gridTemplateColumns: gridTemplate }}
      onDoubleClick={(e) => e.stopPropagation()}
      className="sticky top-0 z-20 w-full grid items-center h-[30px] px-2.5 bg-[var(--bg-surface-subtle)] border-b border-[var(--border-subtle)] text-[11.5px] font-medium text-[var(--text-secondary)] select-none"
    >
      {visibleColumns.map((col, colIdx) => {
        const meta = COLUMN_MAP[col];
        const isRight = meta.align === "right";
        const isBeingDragged = dragCol?.col === col;
        const showLeftDrop =
          dragCol !== null &&
          dragCol.targetIdx === colIdx &&
          colIdx < dragCol.fromIdx;
        const showRightDrop =
          dragCol !== null &&
          dragCol.targetIdx === colIdx &&
          colIdx > dragCol.fromIdx;

        return (
          <div
            key={col}
            data-col={col}
            onContextMenu={(e) => onColumnContextMenu(e, col)}
            onPointerDown={(e) => {
              if (e.button !== 0 || meta.locked) return;
              onStartColumnReorder(col, colIdx, e.clientX);
            }}
            className={`relative flex items-center h-full pr-2 min-w-0 group ${
              isBeingDragged ? "opacity-55" : ""
            }`}
          >
            {showLeftDrop && (
              <span className="absolute left-0 top-1 bottom-1 w-[2px] rounded-full bg-[var(--accent)] pointer-events-none z-20" />
            )}
            {showRightDrop && (
              <span className="absolute right-0.5 top-1 bottom-1 w-[2px] rounded-full bg-[var(--accent)] pointer-events-none z-20" />
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (suppressNextSortClickRef.current) {
                  suppressNextSortClickRef.current = false;
                  return;
                }
                onSort(paneId, col);
              }}
              className={`flex items-center gap-1.5 w-full h-full hover:text-[var(--text-primary)] truncate ${
                isRight ? "justify-end pr-1" : "justify-start"
              }`}
            >
              <span className="truncate">{t.columns[col]}</span>
              {renderSortIcon(col)}
            </button>
            <div
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onAutoFitColumn(col);
              }}
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (e.detail >= 2) return;
                onStartResize(col, e.clientX, e.currentTarget.parentElement);
              }}
              className="group/resizer absolute right-0 top-0 bottom-0 w-2.5 cursor-col-resize flex items-center justify-end pr-[1px] z-10"
            >
              <span
                className={`w-[3px] h-4 rounded-full transition-colors ${
                  activeResizeCol === col
                    ? "bg-[var(--accent)]"
                    : "bg-transparent group-hover/resizer:bg-[var(--accent)]/65"
                }`}
              />
            </div>
          </div>
        );
      })}
      {pluginColumns.map((pCol) => (
        <div
          key={pCol.fullKey}
          title={`${pCol.pluginName}: ${pCol.column.label}`}
          onContextMenu={(e) => onColumnContextMenu(e, visibleColumns[0] ?? "name")}
          className={`relative flex items-center h-full pr-2 min-w-0 group ${
            pCol.column.align === "right" ? "justify-end pr-1" : "justify-start"
          }`}
        >
          <span className="truncate">{pCol.column.label}</span>
          {onStartPluginResize && (
            <div
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onStartPluginResize(
                  pCol.fullKey,
                  pCol.column.defaultWidth,
                  e.clientX,
                  e.currentTarget.parentElement
                );
              }}
              className="group/resizer absolute right-0 top-0 bottom-0 w-2.5 cursor-col-resize flex items-center justify-end pr-[1px] z-10"
            >
              <span
                className={`w-[3px] h-4 rounded-full transition-colors ${
                  activePluginResizeKey === pCol.fullKey
                    ? "bg-[var(--accent)]"
                    : "bg-transparent group-hover/resizer:bg-[var(--accent)]/65"
                }`}
              />
            </div>
          )}
        </div>
      ))}
    </div>
  );
});

interface FileListColumnMenuProps {
  x: number;
  y: number;
  targetCol: ColumnKey;
  cwd: string;
  visibleColumns: ColumnKey[];
  allPluginColumns?: ResolvedPluginColumn[];
  hiddenPluginColumns?: string[];
  rememberFolderSort: boolean;
  sortField: SortField;
  sortDirection: SortDirection;
  t: Translations;
  onToggleColumn: (col: ColumnKey) => void;
  onTogglePluginColumn?: (fullKey: string) => void;
  onAutoFitColumn: (col: ColumnKey) => void;
  onAutoFitAllColumns: () => void;
  onResetColumnWidths: () => void;
  onResetFolderSort: (cwd: string) => void;
  onSetDefaultSort: (field: SortField, direction: SortDirection) => void;
  onShowToast: (text: string) => void;
  onCustomizeColumns: () => void;
  onClose: () => void;
}

export const FileListColumnMenu: React.FC<FileListColumnMenuProps> = ({
  x,
  y,
  targetCol,
  cwd,
  visibleColumns,
  allPluginColumns = [],
  hiddenPluginColumns = [],
  rememberFolderSort,
  sortField,
  sortDirection,
  t,
  onToggleColumn,
  onTogglePluginColumn,
  onAutoFitColumn,
  onAutoFitAllColumns,
  onResetColumnWidths,
  onResetFolderSort,
  onSetDefaultSort,
  onShowToast,
  onCustomizeColumns,
  onClose,
}) => {
  const folderPrefs = useAppStore((s) => s.folderPrefs);
  const isCustomSort = rememberFolderSort && hasCustomFolderSort(cwd, folderPrefs);

  return (
    <PopupMenuContainer x={x} y={y} widthClass="w-52">
      {ALL_COLUMNS.filter((c) => !c.locked).map((c) => {
        const checked = visibleColumns.includes(c.id);
        return (
          <button
            key={c.id}
            type="button"
            onClick={() => onToggleColumn(c.id)}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-left"
          >
            <input
              type="checkbox"
              checked={checked}
              readOnly
              className="accent-[var(--accent)] pointer-events-none"
            />
            <span>{t.columns[c.id]}</span>
          </button>
        );
      })}
      {allPluginColumns.length > 0 && onTogglePluginColumn && (
        <>
          <div className="my-1 border-t border-[var(--border-subtle)]" />
          {allPluginColumns.map((pCol) => {
            const checked = !hiddenPluginColumns.includes(pCol.fullKey);
            return (
              <button
                key={pCol.fullKey}
                type="button"
                onClick={() => onTogglePluginColumn(pCol.fullKey)}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-left"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  readOnly
                  className="accent-[var(--accent)] pointer-events-none"
                />
                <span className="truncate">{pCol.column.label}</span>
              </button>
            );
          })}
        </>
      )}
      <div className="my-1 border-t border-[var(--border-subtle)]" />
      <button
        type="button"
        onClick={() => {
          onAutoFitColumn(targetCol);
          onClose();
        }}
        className="w-full px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-left"
      >
        {t.columns.autoFitColumn}
      </button>
      <button
        type="button"
        onClick={() => {
          onAutoFitAllColumns();
          onClose();
        }}
        className="w-full px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-left"
      >
        {t.columns.autoFitAll}
      </button>
      <button
        type="button"
        onClick={() => {
          onResetColumnWidths();
          onClose();
        }}
        className="w-full px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-left"
      >
        {t.columns.resetWidths}
      </button>
      <div className="my-1 border-t border-[var(--border-subtle)]" />
      <button
        type="button"
        disabled={!isCustomSort}
        onClick={() => {
          onResetFolderSort(cwd);
          onShowToast(t.columns.sortResetToast);
          onClose();
        }}
        className="w-full px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-left disabled:opacity-40 disabled:pointer-events-none"
      >
        {t.columns.resetSort}
      </button>
      <button
        type="button"
        onClick={() => {
          onSetDefaultSort(sortField, sortDirection);
          onShowToast(t.columns.defaultSortUpdatedToast);
          onClose();
        }}
        className="w-full px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-left"
      >
        {t.columns.setDefaultSort}
      </button>
      <div className="my-1 border-t border-[var(--border-subtle)]" />
      <button
        type="button"
        onClick={() => {
          onClose();
          onCustomizeColumns();
        }}
        className="w-full px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-left text-[var(--accent)] font-medium"
      >
        {t.columns.moreColumns}
      </button>
    </PopupMenuContainer>
  );
};
