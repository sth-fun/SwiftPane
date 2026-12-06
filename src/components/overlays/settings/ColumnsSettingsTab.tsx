import React, { useMemo, useSyncExternalStore } from "react";
import { ArrowDown, ArrowUp, Lock, Plus, RotateCcw, X } from "lucide-react";
import { getDictionary } from "../../../i18n";
import { ALL_COLUMNS, COLUMN_MAP } from "../../../lib/columns";
import { getActivePluginColumns } from "../../../plugins/registry";
import { pluginWorkerHost } from "../../../plugins/workerHost";
import { useAppStore } from "../../../stores/useAppStore";
import type { DateFormatMode, SizeFormatMode } from "../../../types";

export const ColumnsSettingsTab: React.FC = () => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const visibleColumns = useAppStore((s) => s.visibleColumns);
  const columnWidths = useAppStore((s) => s.columnWidths);
  const toggleColumn = useAppStore((s) => s.toggleColumn);
  const reorderColumn = useAppStore((s) => s.reorderColumn);
  const resetColumns = useAppStore((s) => s.resetColumns);
  const dateFormat = useAppStore((s) => s.dateFormat);
  const setDateFormat = useAppStore((s) => s.setDateFormat);
  const sizeFormat = useAppStore((s) => s.sizeFormat);
  const setSizeFormat = useAppStore((s) => s.setSizeFormat);
  const pluginsOverview = useAppStore((s) => s.pluginsOverview);
  const hiddenPluginColumns = useAppStore((s) => s.hiddenPluginColumns);
  const pluginColumnWidths = useAppStore((s) => s.pluginColumnWidths);
  const togglePluginColumn = useAppStore((s) => s.togglePluginColumn);
  const showToast = useAppStore((s) => s.showToast);

  const workerStats = useSyncExternalStore(
    (cb) => pluginWorkerHost.subscribe(cb),
    () => pluginWorkerHost.getSnapshot()
  );
  const trippedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const [id, st] of Object.entries(workerStats)) {
      if (st.status === "tripped") ids.add(id);
    }
    return ids;
  }, [workerStats]);
  const activePluginColumns = useMemo(
    () => getActivePluginColumns(pluginsOverview, trippedIds, locale),
    [pluginsOverview, trippedIds, locale]
  );

  const availableColumns = ALL_COLUMNS.filter(
    (col) => !visibleColumns.includes(col.id)
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
        <span className="text-[13px]">{t.settings.dateFormat}</span>
        <div className="flex rounded-lg p-0.5 bg-[var(--bg-app)] border border-[var(--border-subtle)]">
          {(
            [
              ["standard", t.settings.dateFormatStandard],
              ["seconds", t.settings.dateFormatSeconds],
              ["relative", t.settings.dateFormatRelative],
            ] as ReadonlyArray<readonly [DateFormatMode, string]>
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setDateFormat(mode)}
              className={`px-2.5 py-1 rounded-md text-[12px] transition-colors ${
                dateFormat === mode
                  ? "bg-[var(--bg-pill-active)] shadow-[var(--shadow-card)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
        <span className="text-[13px]">{t.settings.sizeFormat}</span>
        <div className="flex rounded-lg p-0.5 bg-[var(--bg-app)] border border-[var(--border-subtle)]">
          {(
            [
              ["auto", t.settings.sizeFormatAuto],
              ["kb", t.settings.sizeFormatKb],
              ["bytes", t.settings.sizeFormatBytes],
            ] as ReadonlyArray<readonly [SizeFormatMode, string]>
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setSizeFormat(mode)}
              className={`px-2.5 py-1 rounded-md text-[12px] transition-colors ${
                sizeFormat === mode
                  ? "bg-[var(--bg-pill-active)] shadow-[var(--shadow-card)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {t.settings.activeColumns} ({visibleColumns.length})
          </span>
          <button
            type="button"
            onClick={() => {
              resetColumns();
              showToast(t.settings.columnsResetToast);
            }}
            className="h-7 px-2.5 rounded-md text-[12px] flex items-center gap-1 bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="w-3 h-3" />
            <span>{t.settings.resetColumns}</span>
          </button>
        </div>

        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] divide-y divide-[var(--border-subtle)] max-h-[210px] overflow-y-auto">
          {visibleColumns.map((colId, idx) => {
            const meta = COLUMN_MAP[colId];
            const width = columnWidths[colId] ?? meta.defaultWidth;
            return (
              <div
                key={colId}
                className="flex items-center justify-between px-3 py-1.5 text-[12.5px]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[var(--text-primary)] truncate">
                    {t.columns[colId]}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] mono-font text-[10.5px] text-[var(--text-muted)] tabular-nums">
                    {width}px
                  </span>
                </div>

                {meta.locked ? (
                  <span className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-[var(--text-muted)]">
                    <Lock className="w-3 h-3" />
                    <span>{t.settings.lockedColumn}</span>
                  </span>
                ) : (
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      disabled={idx <= 1}
                      onClick={() => reorderColumn(idx, idx - 1)}
                      aria-label={t.settings.moveUp}
                      title={t.settings.moveUp}
                      className="w-6 h-6 rounded flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === visibleColumns.length - 1}
                      onClick={() => reorderColumn(idx, idx + 1)}
                      aria-label={t.settings.moveDown}
                      title={t.settings.moveDown}
                      className="w-6 h-6 rounded flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleColumn(colId)}
                      aria-label={t.settings.removeItem}
                      title={t.settings.removeItem}
                      className="w-6 h-6 rounded flex items-center justify-center text-[var(--text-muted)] hover:bg-red-500/10 hover:text-[var(--danger)]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          {t.settings.availableColumns}
        </div>
        {availableColumns.length === 0 ? (
          <div className="px-3.5 py-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[12px] text-[var(--text-muted)]">
            {t.settings.allColumnsAdded}
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {availableColumns.map((col) => (
              <button
                key={col.id}
                type="button"
                onClick={() => toggleColumn(col.id)}
                className="h-7 px-2.5 rounded-md text-[12px] flex items-center gap-1.5 bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] transition-colors"
              >
                <Plus className="w-3 h-3 text-[var(--accent)]" />
                <span>{t.columns[col.id]}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {activePluginColumns.length > 0 && (
        <div className="space-y-2">
          <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {t.columns.pluginColumnsTitle} ({activePluginColumns.length})
          </div>
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] divide-y divide-[var(--border-subtle)]">
            {activePluginColumns.map((pCol) => {
              const checked = !hiddenPluginColumns.includes(pCol.fullKey);
              const width =
                pluginColumnWidths[pCol.fullKey] ?? pCol.column.defaultWidth;
              return (
                <label
                  key={pCol.fullKey}
                  className="flex items-center justify-between px-3 py-2 text-[12.5px] cursor-pointer hover:bg-[var(--bg-hover)]"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePluginColumn(pCol.fullKey)}
                      className="accent-[var(--accent)]"
                    />
                    <span className="text-[var(--text-primary)] truncate">
                      {pCol.column.label}
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)] truncate">
                      ({pCol.pluginName})
                    </span>
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] mono-font text-[10.5px] text-[var(--text-muted)] tabular-nums shrink-0">
                    {width}px
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
