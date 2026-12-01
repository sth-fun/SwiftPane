import React from "react";
import { getDictionary } from "../../../i18n";
import { useAppStore } from "../../../stores/useAppStore";

export const ShortcutsSettingsTab: React.FC = () => {
  const locale = useAppStore((s) => s.locale);
  const globalShortcut = useAppStore((s) => s.globalShortcut);
  const t = getDictionary(locale);
  const resolvedHotkey = globalShortcut.trim() || t.toasts.shortcutDisabled;

  return (
    <div className="space-y-4">
      {t.shortcuts.groups.map((grp) => (
        <div key={grp.group} className="space-y-1.5">
          <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {grp.group}
          </div>
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] divide-y divide-[var(--border-subtle)]">
            {grp.items.map(([key, desc]) => (
              <div
                key={key}
                className="flex items-center justify-between px-3.5 py-2 text-[12.5px]"
              >
                <span className="text-[var(--text-secondary)]">{desc}</span>
                <kbd className="px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] mono-font text-[11px] text-[var(--text-primary)]">
                  {key === "Alt + E" ? resolvedHotkey : key}
                </kbd>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};
