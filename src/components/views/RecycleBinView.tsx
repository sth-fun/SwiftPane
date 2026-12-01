import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RotateCcw, Trash2, RefreshCw } from "lucide-react";
import { formatMessage, getDictionary } from "../../i18n";
import { refreshBothPanes } from "../../lib/fileActions";
import { normalizeFolderKey } from "../../lib/folderPrefs";
import { formatBytes, formatDateTime, iconUrl } from "../../lib/format";
import { api } from "../../lib/tauri";
import { useAppStore } from "../../stores/useAppStore";
import { VIRTUAL_RECYCLE_BIN, type RecycleBinEntry } from "../../types";
import { RecycleBinFluentIcon } from "../icons/FluentIcons";
import { ConfirmDialog } from "../overlays/ConfirmDialog";

interface RecycleBinViewProps {
  refreshSignal?: number;
}

export const RecycleBinView: React.FC<RecycleBinViewProps> = ({
  refreshSignal = 0,
}) => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);
  const showToast = useAppStore((s) => s.showToast);
  const fsRevision = useAppStore((s) => s.fsRevision);
  const lastFsChangedPath = useAppStore((s) => s.lastFsChangedPath);
  const setOverlayModalOpen = useAppStore((s) => s.setOverlayModalOpen);

  const [items, setItems] = useState<RecycleBinEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [spinning, setSpinning] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmEmptyOpen, setConfirmEmptyOpen] = useState(false);
  const spinDelayRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const spinHoldRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const lastRefreshSignalRef = useRef(refreshSignal);
  const lastFsRevRef = useRef(fsRevision);

  const clearSpinTimers = useCallback(() => {
    if (spinDelayRef.current !== null) {
      clearTimeout(spinDelayRef.current);
      spinDelayRef.current = null;
    }
    if (spinHoldRef.current !== null) {
      clearTimeout(spinHoldRef.current);
      spinHoldRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearSpinTimers();
    };
  }, [clearSpinTimers]);

  useEffect(() => {
    if (!confirmEmptyOpen) return;
    setOverlayModalOpen(true);
    return () => setOverlayModalOpen(false);
  }, [confirmEmptyOpen, setOverlayModalOpen]);

  const load = useCallback(async (manual = false) => {
    const seq = ++loadSeqRef.current;
    clearSpinTimers();
    setLoading(true);
    const startedAt = performance.now();
    if (manual) {
      setSpinning(true);
    } else {
      spinDelayRef.current = setTimeout(() => {
        spinDelayRef.current = null;
        if (mountedRef.current && loadSeqRef.current === seq) {
          setSpinning(true);
        }
      }, 150);
    }
    try {
      const list = await api.listRecycleBin();
      if (!mountedRef.current || loadSeqRef.current !== seq) return;
      setItems(list);
      setSelected([]);
    } catch (e) {
      if (!mountedRef.current || loadSeqRef.current !== seq) return;
      showToast(String(e), "error");
    } finally {
      if (spinDelayRef.current !== null) {
        clearTimeout(spinDelayRef.current);
        spinDelayRef.current = null;
      }
      if (mountedRef.current && loadSeqRef.current === seq) {
        setLoading(false);
        if (manual) {
          const remaining = Math.max(0, 350 - (performance.now() - startedAt));
          if (remaining > 0) {
            spinHoldRef.current = setTimeout(() => {
              spinHoldRef.current = null;
              if (mountedRef.current && loadSeqRef.current === seq) {
                setSpinning(false);
              }
            }, remaining);
          } else {
            setSpinning(false);
          }
        } else {
          setSpinning(false);
        }
      }
    }
  }, [clearSpinTimers, showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (refreshSignal > lastRefreshSignalRef.current) {
      lastRefreshSignalRef.current = refreshSignal;
      void load(true);
    }
  }, [refreshSignal, load]);

  useEffect(() => {
    if (fsRevision === lastFsRevRef.current) return;
    lastFsRevRef.current = fsRevision;
    if (
      lastFsChangedPath === null ||
      lastFsChangedPath === normalizeFolderKey(VIRTUAL_RECYCLE_BIN)
    ) {
      void load(false);
    }
  }, [fsRevision, lastFsChangedPath, load]);

  const toggleSelect = (recyclePath: string, multi: boolean) => {
    setSelected((prev) => {
      if (!multi) return [recyclePath];
      return prev.includes(recyclePath)
        ? prev.filter((p) => p !== recyclePath)
        : [...prev, recyclePath];
    });
  };

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const handleRestore = async () => {
    const picked = items.filter((i) => selectedSet.has(i.recyclePath));
    if (picked.length === 0) return;
    try {
      await api.restoreRecycleItems(picked);
      await refreshBothPanes();
      showToast(formatMessage(t.toasts.restoredItems, { count: picked.length }));
    } catch (e) {
      showToast(String(e), "error");
    }
  };

  const handleEmpty = async () => {
    setConfirmEmptyOpen(false);
    try {
      await api.emptyRecycleBin();
      useAppStore.getState().notifyFsChanged(VIRTUAL_RECYCLE_BIN);
      showToast(t.toasts.recycleEmptied);
    } catch (e) {
      showToast(String(e), "error");
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[var(--bg-surface)]">
      {/* Action Header */}
      <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <RecycleBinFluentIcon className="w-5 h-5" />
          <span className="font-semibold text-[13.5px]">{t.recycleBin.title}</span>
          <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
            (
            {formatMessage(
              items.length === 1
                ? t.recycleBin.itemsCountSingle
                : t.recycleBin.itemsCountPlural,
              { count: items.length }
            )}
            )
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={selected.length === 0}
            onClick={() => void handleRestore()}
            className="h-7 px-2.5 rounded-md text-[12px] font-medium flex items-center gap-1.5 bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] disabled:opacity-40 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{t.recycleBin.restoreSelected}</span>
          </button>

          <button
            type="button"
            disabled={items.length === 0}
            onClick={() => setConfirmEmptyOpen(true)}
            className="h-7 px-2.5 rounded-md text-[12px] font-medium flex items-center gap-1.5 text-[var(--danger)] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] disabled:opacity-40 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t.recycleBin.emptyAll}</span>
          </button>

          <button
            type="button"
            onClick={() => void load(true)}
            aria-label={t.recycleBin.refreshList}
            title={t.recycleBin.refreshList}
            className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${spinning ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Table */}
      {items.length === 0 && !loading ? (
        <div className="flex-1 flex flex-col items-center justify-center text-[var(--text-muted)] gap-2">
          <RecycleBinFluentIcon className="w-12 h-12 opacity-75" />
          <div className="text-[14px] font-medium text-[var(--text-secondary)]">
            {t.recycleBin.emptyTitle}
          </div>
          <div className="text-[12px]">{t.recycleBin.emptyDesc}</div>
        </div>
      ) : (
        <div className="flex-1 overflow-auto">
          <div className="sticky top-0 z-10 grid grid-cols-[1.5fr_2fr_148px_90px] px-3 h-7 items-center text-[11.5px] font-medium text-[var(--text-secondary)] bg-[var(--bg-surface-subtle)] border-b border-[var(--border-subtle)]">
            <div>{t.recycleBin.colName}</div>
            <div>{t.recycleBin.colOriginal}</div>
            <div>{t.recycleBin.colDeleted}</div>
            <div className="text-right">{t.recycleBin.colSize}</div>
          </div>

          <div className="divide-y divide-[var(--border-subtle)]/40">
            {items.map((item) => {
              const isSelected = selectedSet.has(item.recyclePath);
              return (
                <div
                  key={item.recyclePath}
                  onClick={(e) => toggleSelect(item.recyclePath, e.ctrlKey || e.metaKey)}
                  className={`grid grid-cols-[1.5fr_2fr_148px_90px] px-3 h-8 items-center text-[12.5px] cursor-pointer transition-colors ${
                    isSelected ? "bg-[var(--bg-selected)]" : "hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0 pr-2">
                    <img
                      src={iconUrl(item.recyclePath, 20, item.isDir)}
                      alt=""
                      className="w-4 h-4 shrink-0"
                      loading="lazy"
                    />
                    <span className="truncate text-[var(--text-primary)]">{item.name}</span>
                  </div>
                  <div className="truncate text-[var(--text-secondary)] pr-2">
                    {item.originalPath}
                  </div>
                  <div className="text-[var(--text-secondary)] tabular-nums">
                    {formatDateTime(item.deletedMs, "standard", t)}
                  </div>
                  <div className="text-right text-[var(--text-secondary)] tabular-nums">
                    {item.isDir ? "—" : formatBytes(item.size, "auto", locale)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmEmptyOpen}
        title={t.recycleBin.emptyAll}
        message={t.recycleBin.confirmEmpty}
        confirmLabel={t.dialogs.confirm}
        cancelLabel={t.dialogs.cancel}
        danger
        onConfirm={() => void handleEmpty()}
        onClose={() => setConfirmEmptyOpen(false)}
      />
    </div>
  );
};
