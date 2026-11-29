import React from "react";
import { ArrowDown, ArrowUp, Plus, RotateCcw, X } from "lucide-react";
import { getDictionary } from "../../../i18n";
import { ALL_TOOLBAR_ACTIONS, TOOLBAR_ACTION_MAP } from "../../../lib/toolbarActions";
import { useAppStore } from "../../../stores/useAppStore";
import type { ToolbarItem } from "../../../types";
import { ToolbarActionIcon } from "../../layout/PaneToolbar";

export const ToolbarSettingsTab: React.FC = () => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const toolbarEnabled = useAppStore((s) => s.toolbarEnabled);
  const setToolbarEnabled = useAppStore((s) => s.setToolbarEnabled);
  const toolbarDisplayMode = useAppStore((s) => s.toolbarDisplayMode);
  const setToolbarDisplayMode = useAppStore((s) => s.setToolbarDisplayMode);
  const toolbarItems = useAppStore((s) => s.toolbarItems);
  const setToolbarItems = useAppStore((s) => s.setToolbarItems);
  const resetToolbarItems = useAppStore((s) => s.resetToolbarItems);
  const showToast = useAppStore((s) => s.showToast);

  const safeItems = Array.isArray(toolbarItems) ? toolbarItems : [];
  const availableActions = ALL_TOOLBAR_ACTIONS.filter(
    (act) => !safeItems.includes(act.id)
  );
  const moveItem = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= safeItems.length) return;
    const copy = [...safeItems];
    const [moved] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, moved);
    setToolbarItems(copy);
  };
  const removeItem = (index: number) => {
    const copy = [...safeItems];
    copy.splice(index, 1);
    setToolbarItems(copy);
  };
  const addItem = (item: ToolbarItem) => {
    setToolbarItems([...safeItems, item]);
  };

  return (
    <div className="space-y-4">
      <label className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] cursor-pointer hover:bg-[var(--bg-hover)] transition-colors">
        <div>
          <div className="text-[13px] text-[var(--text-primary)]">
            {t.settings.showToolbar}
          </div>
          <div className="text-[11.5px] text-[var(--text-muted)]">
            {t.settings.showToolbarHint}
          </div>
        </div>
        <input
          type="checkbox"
          checked={toolbarEnabled}
          onChange={(e) => setToolbarEnabled(e.target.checked)}
          className="w-4 h-4 accent-[var(--accent)] cursor-pointer"
        />
      </label>

      <div className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
        <span className="text-[13px]">{t.settings.toolbarStyle}</span>
        <div className="flex rounded-lg p-0.5 bg-[var(--bg-app)] border border-[var(--border-subtle)]">
          {(
            [
              ["icons", t.settings.toolbarStyleIcons],
              ["icons-labels", t.settings.toolbarStyleLabels],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setToolbarDisplayMode(mode)}
              className={`px-3 py-1 rounded-md text-[12px] transition-colors ${
                toolbarDisplayMode === mode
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
            {t.settings.activeItems} ({safeItems.length})
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => addItem("separator")}
              className="h-7 px-2.5 rounded-md text-[12px] flex items-center gap-1 bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Plus className="w-3 h-3" />
              <span>{t.settings.addSeparator}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                resetToolbarItems();
                showToast(t.settings.toolbarResetToast);
              }}
              className="h-7 px-2.5 rounded-md text-[12px] flex items-center gap-1 bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{t.settings.resetToolbar}</span>
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] divide-y divide-[var(--border-subtle)] max-h-[210px] overflow-y-auto">
          {safeItems.map((item, idx) => {
            const meta = item === "separator" ? null : TOOLBAR_ACTION_MAP[item];
            return (
              <div
                key={`${item}-${idx}`}
                className="flex items-center justify-between px-3 py-1.5 text-[12.5px]"
              >
                {meta ? (
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ToolbarActionIcon id={meta.id} className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
                    <span className="text-[var(--text-primary)] truncate">
                      {t.toolbarActions[meta.labelKey]}
                    </span>
                    {meta.shortcut && (
                      <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] mono-font text-[10.5px] text-[var(--text-muted)]">
                        {meta.shortcut}
                      </kbd>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 flex-1 pr-4">
                    <span className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      {t.toolbarActions.separator}
                    </span>
                    <div className="flex-1 border-t border-dashed border-[var(--border-strong)]" />
                  </div>
                )}

                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveItem(idx, -1)}
                    aria-label={t.settings.moveUp}
                    title={t.settings.moveUp}
                    className="w-6 h-6 rounded flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === safeItems.length - 1}
                    onClick={() => moveItem(idx, 1)}
                    aria-label={t.settings.moveDown}
                    title={t.settings.moveDown}
                    className="w-6 h-6 rounded flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeItem(idx)}
                    aria-label={t.settings.removeItem}
                    title={t.settings.removeItem}
                    className="w-6 h-6 rounded flex items-center justify-center text-[var(--text-muted)] hover:bg-red-500/10 hover:text-[var(--danger)]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          {t.settings.availableActions}
        </div>
        {availableActions.length === 0 ? (
          <div className="px-3.5 py-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[12px] text-[var(--text-muted)]">
            {t.settings.allActionsAdded}
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {availableActions.map((act) => (
              <button
                key={act.id}
                type="button"
                onClick={() => addItem(act.id)}
                className="h-7 px-2.5 rounded-md text-[12px] flex items-center gap-1.5 bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] transition-colors"
              >
                <Plus className="w-3 h-3 text-[var(--accent)]" />
                <ToolbarActionIcon id={act.id} className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                <span>{t.toolbarActions[act.labelKey]}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
