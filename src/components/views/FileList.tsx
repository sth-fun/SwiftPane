import React, { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, Folder, Loader2 } from "lucide-react";
import { getDictionary } from "../../i18n";
import { formatBytes, formatDateTime, getParentPath, iconUrl } from "../../lib/format";
import { sortAndFilterEntries } from "../../lib/fileActions";
import { api } from "../../lib/tauri";
import { useAppStore } from "../../stores/useAppStore";
import type { ColumnKey, FileEntry, PaneId, SortField } from "../../types";

interface FileListProps {
  paneId: PaneId;
  cwd: string;
  entries: FileEntry[];
  loading: boolean;
  error: string | null;
  onStartPointerDrag: (
    e: React.PointerEvent,
    entry: FileEntry,
    selectedPaths: string[]
  ) => void;
}

export const FileList: React.FC<FileListProps> = ({
  paneId,
  cwd,
  entries,
  loading,
  error,
  onStartPointerDrag,
}) => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const density = useAppStore((s) => s.density);
  const foldersFirst = useAppStore((s) => s.foldersFirst);
  const doubleClickBlankToGoUp = useAppStore((s) => s.doubleClickBlankToGoUp);
  const visibleColumns = useAppStore((s) => s.visibleColumns);
  const columnWidths = useAppStore((s) => s.columnWidths);
  const setColumnWidth = useAppStore((s) => s.setColumnWidth);
  const toggleColumn = useAppStore((s) => s.toggleColumn);

  const activePane = useAppStore((s) => s.activePane);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const runtime = useAppStore((s) => s.paneRuntime[paneId]);
  const renamingPath = useAppStore((s) => s.renamingPath);
  const dragState = useAppStore((s) => s.dragState);

  const setActivePane = useAppStore((s) => s.setActivePane);
  const navigatePane = useAppStore((s) => s.navigatePane);
  const goBack = useAppStore((s) => s.goBack);
  const openNewTab = useAppStore((s) => s.openNewTab);
  const setTabSort = useAppStore((s) => s.setTabSort);
  const setTabFilter = useAppStore((s) => s.setTabFilter);
  const setSelection = useAppStore((s) => s.setSelection);
  const setContextMenu = useAppStore((s) => s.setContextMenu);
  const setRenamingPath = useAppStore((s) => s.setRenamingPath);
  const refreshPane = useAppStore((s) => s.refreshPane);
  const showToast = useAppStore((s) => s.showToast);

  const currentTab =
    tabs[paneId].find((tb) => tb.id === activeTabId[paneId]) ?? tabs[paneId][0];

  const sortedEntries = useMemo(
    () =>
      sortAndFilterEntries(
        entries,
        currentTab.filter,
        currentTab.sortField,
        currentTab.sortDirection,
        foldersFirst
      ),
    [entries, currentTab.filter, currentTab.sortField, currentTab.sortDirection, foldersFirst]
  );

  const rowHeight = density === "compact" ? 26 : 32;
  const scrollParentRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: sortedEntries.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => rowHeight,
    overscan: 12,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [rowHeight, virtualizer]);

  // Reset scroll to top when entering a different folder or switching tabs
  useEffect(() => {
    if (scrollParentRef.current) {
      scrollParentRef.current.scrollTop = 0;
      scrollParentRef.current.scrollLeft = 0;
    }
    virtualizer.scrollToOffset(0);
  }, [cwd, currentTab.id, virtualizer]);

  // Scroll focused item into view when using keyboard navigation
  useEffect(() => {
    if (!runtime.focusedPath) return;
    const idx = sortedEntries.findIndex((e) => e.path === runtime.focusedPath);
    if (idx >= 0) {
      virtualizer.scrollToIndex(idx, { align: "auto" });
    }
  }, [runtime.focusedPath, sortedEntries, virtualizer]);

  // Header column menu
  const [colMenu, setColMenu] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!colMenu) return;
    const close = () => setColMenu(null);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [colMenu]);

  // Column resize handling
  const headerRowRef = useRef<HTMLDivElement>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const [activeResize, setActiveResize] = useState<{
    col: ColumnKey;
    width: number;
    lockNameWidth: number;
    lockScrollWidth: number;
  } | null>(null);

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
    };
  }, []);

  const startResize = (
    col: ColumnKey,
    startX: number,
    cellEl: HTMLElement | null
  ) => {
    resizeCleanupRef.current?.();

    const initW = cellEl
      ? Math.round(cellEl.getBoundingClientRect().width)
      : columnWidths[col];
    const nameCellEl =
      headerRowRef.current?.querySelector<HTMLElement>('[data-col="name"]') ?? null;
    const lockNameWidth = nameCellEl
      ? Math.round(nameCellEl.getBoundingClientRect().width)
      : Math.max(160, columnWidths.name);
    const fallbackMinWidth =
      visibleColumns.reduce(
        (sum, c, idx) =>
          sum + (idx === 0 ? Math.max(160, columnWidths.name) : columnWidths[c]),
        0
      ) + 20;
    const lockScrollWidth = scrollParentRef.current
      ? scrollParentRef.current.scrollWidth
      : fallbackMinWidth;

    const minW = col === "name" ? 160 : 72;
    const maxW = 600;
    let latestWidth = Math.max(minW, Math.min(maxW, initW));
    let rafId: number | null = null;

    setActiveResize({
      col,
      width: latestWidth,
      lockNameWidth,
      lockScrollWidth,
    });

    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMove = (ev: MouseEvent) => {
      latestWidth = Math.max(
        minW,
        Math.min(maxW, Math.round(initW + (ev.clientX - startX)))
      );
      if (rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          setActiveResize((prev) =>
            prev ? { ...prev, width: latestWidth } : prev
          );
        });
      }
    };

    const cleanup = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onFinish);
      window.removeEventListener("blur", onFinish);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      if (resizeCleanupRef.current === cleanup) {
        resizeCleanupRef.current = null;
      }
      setActiveResize(null);
    };

    const onFinish = () => {
      cleanup();
      setColumnWidth(col, latestWidth);
    };

    resizeCleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onFinish);
    window.addEventListener("blur", onFinish);
  };

  // Inline rename state
  const [renameDraft, setRenameDraft] = useState("");
  const renameInputRef = useRef<HTMLInputElement>(null);
  const isRenamingThisPane = renamingPath?.paneId === paneId;

  useEffect(() => {
    if (!isRenamingThisPane || !renamingPath) return;
    const target = entries.find((e) => e.path === renamingPath.path);
    if (!target) return;
    setRenameDraft(target.name);
    window.setTimeout(() => {
      const input = renameInputRef.current;
      if (!input) return;
      input.focus();
      if (!target.isDir) {
        const dot = target.name.lastIndexOf(".");
        if (dot > 0) {
          input.setSelectionRange(0, dot);
          return;
        }
      }
      input.select();
    }, 10);
  }, [isRenamingThisPane, renamingPath, entries]);

  const commitRename = async (entry: FileEntry) => {
    const next = renameDraft.trim();
    setRenamingPath(null);
    if (!next || next === entry.name) return;
    try {
      await api.renameItem(entry.path, next);
      await refreshPane(paneId);
    } catch (err) {
      showToast(String(err), "error");
    }
  };

  const selectedSet = useMemo(
    () => new Set(runtime.selectedPaths),
    [runtime.selectedPaths]
  );

  const handleRowClick = (e: React.MouseEvent, entry: FileEntry) => {
    e.stopPropagation();
    setActivePane(paneId);

    if (e.shiftKey && runtime.anchorPath) {
      const aIdx = sortedEntries.findIndex((x) => x.path === runtime.anchorPath);
      const bIdx = sortedEntries.findIndex((x) => x.path === entry.path);
      if (aIdx >= 0 && bIdx >= 0) {
        const [lo, hi] = aIdx < bIdx ? [aIdx, bIdx] : [bIdx, aIdx];
        const range = sortedEntries.slice(lo, hi + 1).map((x) => x.path);
        setSelection(paneId, range, entry.path, runtime.anchorPath);
        return;
      }
    }

    if (e.ctrlKey || e.metaKey) {
      const next = selectedSet.has(entry.path)
        ? runtime.selectedPaths.filter((p) => p !== entry.path)
        : [...runtime.selectedPaths, entry.path];
      setSelection(paneId, next, entry.path, entry.path);
      return;
    }

    setSelection(paneId, [entry.path], entry.path, entry.path);
  };

  const handleRowDoubleClick = (entry: FileEntry) => {
    if (entry.isDir) {
      void navigatePane(paneId, entry.path, true);
    } else {
      void api.openItem(entry.path).catch((err) => showToast(String(err), "error"));
    }
  };

  const handleRowContextMenu = (e: React.MouseEvent, entry: FileEntry) => {
    e.preventDefault();
    e.stopPropagation();
    setActivePane(paneId);

    const activeSel = selectedSet.has(entry.path)
      ? sortedEntries.filter((it) => selectedSet.has(it.path))
      : [entry];

    if (!selectedSet.has(entry.path)) {
      setSelection(paneId, [entry.path], entry.path, entry.path);
    }

    if (e.shiftKey) {
      const sx = Math.round(e.screenX * window.devicePixelRatio);
      const sy = Math.round(e.screenY * window.devicePixelRatio);
      void api
        .showNativeContextMenu(
          activeSel.map((x) => x.path),
          sx,
          sy
        )
        .then(() => refreshPane(paneId))
        .catch((err) => showToast(String(err), "error"));
      return;
    }

    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      paneId,
      cwd,
      entries: activeSel,
      isBlankArea: false,
    });
  };

  const handleBlankContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setActivePane(paneId);
    if (e.shiftKey) {
      const sx = Math.round(e.screenX * window.devicePixelRatio);
      const sy = Math.round(e.screenY * window.devicePixelRatio);
      void api
        .showNativeContextMenu([cwd], sx, sy)
        .then(() => refreshPane(paneId))
        .catch((err) => showToast(String(err), "error"));
      return;
    }
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      paneId,
      cwd,
      entries: [],
      isBlankArea: true,
    });
  };

  const renderSortIcon = (field: SortField) => {
    if (currentTab.sortField !== field) return null;
    return currentTab.sortDirection === "asc" ? (
      <ArrowUp className="w-3 h-3 text-[var(--accent)] shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[var(--accent)] shrink-0" />
    );
  };

  const effectiveColWidth = (col: ColumnKey): number => {
    if (activeResize) {
      if (col === activeResize.col) return activeResize.width;
      return col === "name" ? activeResize.lockNameWidth : columnWidths[col];
    }
    return col === "name" ? Math.max(160, columnWidths.name) : columnWidths[col];
  };

  const gridTemplate = activeResize
    ? visibleColumns.map((col) => `${effectiveColWidth(col)}px`).join(" ")
    : visibleColumns
        .map((col, idx) =>
          idx === 0
            ? `minmax(${Math.max(160, columnWidths.name)}px, 1fr)`
            : `${columnWidths[col]}px`
        )
        .join(" ");

  const baseMinWidth =
    visibleColumns.reduce((sum, col) => sum + effectiveColWidth(col), 0) + 20;

  const containerMinWidth = activeResize
    ? Math.max(baseMinWidth, activeResize.lockScrollWidth)
    : baseMinWidth;

  if (error) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-2 bg-[var(--bg-surface)]">
        <div className="text-[13.5px] font-medium text-[var(--danger)]">
          Cannot open folder
        </div>
        <div className="text-[12px] text-[var(--text-secondary)] max-w-md break-all">
          {error}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={scrollParentRef}
      onClick={() => {
        setActivePane(paneId);
        setSelection(paneId, [], null, null);
      }}
      onDoubleClick={(e) => {
        if (!doubleClickBlankToGoUp || isRenamingThisPane) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest("input, button")) return;
        const parent = getParentPath(cwd);
        if (parent) {
          void navigatePane(paneId, parent, true);
        }
      }}
      onContextMenu={handleBlankContextMenu}
      className="flex-1 min-h-0 overflow-auto bg-[var(--bg-surface)] relative outline-none"
    >
      <div style={{ minWidth: `${containerMinWidth}px`, width: "100%" }}>
        {/* Sticky Column Header */}
        <div
          ref={headerRowRef}
          style={{ gridTemplateColumns: gridTemplate }}
          onDoubleClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setColMenu({ x: e.clientX, y: e.clientY });
          }}
          className="sticky top-0 z-20 w-full grid items-center h-[30px] px-2.5 bg-[var(--bg-surface-subtle)] border-b border-[var(--border-subtle)] text-[11.5px] font-medium text-[var(--text-secondary)] select-none"
        >
          {visibleColumns.map((col) => {
            const isRight = col === "size";
            return (
              <div
                key={col}
                data-col={col}
                className="relative flex items-center h-full pr-2 min-w-0 group"
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setTabSort(paneId, col);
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
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    startResize(col, e.clientX, e.currentTarget.parentElement);
                  }}
                  className="group/resizer absolute right-0 top-0 bottom-0 w-2.5 cursor-col-resize flex items-center justify-end pr-[1px] z-10"
                >
                  <span
                    className={`w-[3px] h-4 rounded-full transition-colors ${
                      activeResize?.col === col
                        ? "bg-[var(--accent)]"
                        : "bg-transparent group-hover/resizer:bg-[var(--accent)]/65"
                    }`}
                  />
                </div>
              </div>
            );
          })}
        </div>

        {sortedEntries.length > 0 && (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: "100%",
              position: "relative",
            }}
          >
            {virtualizer.getVirtualItems().map((vRow) => {
              const entry = sortedEntries[vRow.index];
              const isSelected = selectedSet.has(entry.path);
              const isFocused =
                activePane === paneId && runtime.focusedPath === entry.path;
              const isDropTarget =
                dragState?.active &&
                entry.isDir &&
                dragState.hoverTargetPath?.toLowerCase() === entry.path.toLowerCase();
              const isRenaming =
                isRenamingThisPane && renamingPath?.path === entry.path;

              return (
                <div
                  key={entry.path}
                  data-drop-folder={entry.isDir ? entry.path : undefined}
                  onClick={(e) => handleRowClick(e, entry)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    handleRowDoubleClick(entry);
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1 && entry.isDir) {
                      e.preventDefault();
                      e.stopPropagation();
                      void openNewTab(paneId, entry.path, true);
                    }
                  }}
                  onPointerDown={(e) => {
                    if (e.button !== 0 || isRenaming) return;
                    const dragTargets = selectedSet.has(entry.path)
                      ? runtime.selectedPaths
                      : [entry.path];
                    onStartPointerDrag(e, entry, dragTargets);
                  }}
                  onContextMenu={(e) => handleRowContextMenu(e, entry)}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: `${rowHeight}px`,
                    transform: `translateY(${vRow.start}px)`,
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
                    if (col === "name") {
                      return (
                        <div key={col} className="flex items-center gap-2 min-w-0 pr-2">
                          <img
                            src={iconUrl(entry.path, 20, entry.isDir)}
                            alt=""
                            loading="lazy"
                            draggable={false}
                            className="w-4 h-4 shrink-0 pointer-events-none"
                          />
                          {isRenaming ? (
                            <input
                              ref={renameInputRef}
                              type="text"
                              value={renameDraft}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onBlur={() => void commitRename(entry)}
                              onKeyDown={(e) => {
                                e.stopPropagation();
                                if (e.key === "Enter") {
                                  void commitRename(entry);
                                } else if (e.key === "Escape") {
                                  setRenamingPath(null);
                                }
                              }}
                              className="flex-1 min-w-0 h-6 px-1.5 rounded bg-[var(--bg-surface)] border border-[var(--accent)] outline-none text-[12.5px]"
                            />
                          ) : (
                            <span className="truncate text-[var(--text-primary)]">
                              {entry.name}
                            </span>
                          )}
                        </div>
                      );
                    }
                    if (col === "created") {
                      return (
                        <div
                          key={col}
                          className="truncate text-[var(--text-secondary)] tabular-nums pr-2"
                        >
                          {formatDateTime(entry.createdMs)}
                        </div>
                      );
                    }
                    if (col === "modified") {
                      return (
                        <div
                          key={col}
                          className="truncate text-[var(--text-secondary)] tabular-nums pr-2"
                        >
                          {formatDateTime(entry.modifiedMs)}
                        </div>
                      );
                    }
                    if (col === "file_type") {
                      return (
                        <div
                          key={col}
                          className="truncate text-[var(--text-secondary)] pr-2"
                        >
                          {entry.fileType}
                        </div>
                      );
                    }
                    return (
                      <div
                        key={col}
                        className="truncate text-right text-[var(--text-secondary)] tabular-nums pr-2"
                      >
                        {entry.isDir ? "—" : formatBytes(entry.size)}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Empty / Loading States */}
      {sortedEntries.length === 0 && (
        <div className="sticky left-0 flex flex-col items-center justify-center py-16 text-[var(--text-muted)] gap-2.5">
          {loading ? (
            <>
              <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
              <div className="text-[12.5px] text-[var(--text-secondary)]">
                {t.empty.connecting}
              </div>
              {currentTab.historyIndex > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void goBack(paneId);
                  }}
                  className="mt-1 h-7 px-3 rounded-md text-[12px] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] text-[var(--text-primary)]"
                >
                  {t.empty.goBack}
                </button>
              )}
            </>
          ) : currentTab.filter ? (
            <>
              <div className="text-[13px]">{t.empty.noMatches}</div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setTabFilter(paneId, "");
                }}
                className="h-7 px-3 rounded-md text-[12px] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] text-[var(--text-primary)]"
              >
                {t.empty.clearFilter}
              </button>
            </>
          ) : (
            <>
              <Folder className="w-9 h-9 opacity-30" />
              <div className="text-[13px]">{t.empty.folderEmpty}</div>
            </>
          )}
        </div>
      )}

      {/* Column Visibility Popup */}
      {colMenu && (
        <div
          style={{ left: colMenu.x, top: colMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-44 p-1 rounded-lg bg-[var(--bg-menu)] backdrop-blur-md shadow-[var(--shadow-menu)] text-[12.5px]"
        >
          {(["created", "modified", "file_type", "size"] as ColumnKey[]).map((col) => {
            const checked = visibleColumns.includes(col);
            return (
              <button
                key={col}
                type="button"
                onClick={() => toggleColumn(col)}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-left"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  readOnly
                  className="accent-[var(--accent)] pointer-events-none"
                />
                <span>{t.columns[col]}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
