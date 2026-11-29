import React from "react";
import { formatMessage, getDictionary } from "../../../i18n";
import { ALL_COLUMNS } from "../../../lib/columns";
import { useAppStore } from "../../../stores/useAppStore";

interface AppearanceSettingsTabProps {
  onCustomizeColumns: () => void;
}

export const AppearanceSettingsTab: React.FC<AppearanceSettingsTabProps> = ({
  onCustomizeColumns,
}) => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const density = useAppStore((s) => s.density);
  const setDensity = useAppStore((s) => s.setDensity);
  const isDualPane = useAppStore((s) => s.isDualPane);
  const setIsDualPane = useAppStore((s) => s.setIsDualPane);
  const visibleColumns = useAppStore((s) => s.visibleColumns);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
        <span className="text-[13px]">{t.settings.theme}</span>
        <div className="flex rounded-lg p-0.5 bg-[var(--bg-app)] border border-[var(--border-subtle)]">
          {(["system", "light", "dark"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setTheme(m)}
              className={`px-3 py-1 rounded-md text-[12px] transition-colors ${
                theme === m
                  ? "bg-[var(--bg-pill-active)] shadow-[var(--shadow-card)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {m === "system"
                ? t.settings.themeSystem
                : m === "light"
                ? t.settings.themeLight
                : t.settings.themeDark}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
        <span className="text-[13px]">{t.settings.density}</span>
        <div className="flex rounded-lg p-0.5 bg-[var(--bg-app)] border border-[var(--border-subtle)]">
          {(["comfortable", "compact"] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDensity(d)}
              className={`px-3 py-1 rounded-md text-[12px] transition-colors ${
                density === d
                  ? "bg-[var(--bg-pill-active)] shadow-[var(--shadow-card)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {d === "comfortable" ? t.settings.comfortable : t.settings.compact}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
        <span className="text-[13px]">{t.settings.paneLayout}</span>
        <div className="flex rounded-lg p-0.5 bg-[var(--bg-app)] border border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={() => setIsDualPane(true)}
            className={`px-3 py-1 rounded-md text-[12px] transition-colors ${
              isDualPane
                ? "bg-[var(--bg-pill-active)] shadow-[var(--shadow-card)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            {t.settings.dualPane}
          </button>
          <button
            type="button"
            onClick={() => setIsDualPane(false)}
            className={`px-3 py-1 rounded-md text-[12px] transition-colors ${
              !isDualPane
                ? "bg-[var(--bg-pill-active)] shadow-[var(--shadow-card)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            {t.settings.singlePane}
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
        <div>
          <div className="text-[13px]">{t.settings.visibleColumns}</div>
          <div className="text-[11.5px] text-[var(--text-muted)]">
            {formatMessage(t.settings.activeCountLabel, {
              active: visibleColumns.length,
              total: ALL_COLUMNS.length,
            })}
          </div>
        </div>
        <button
          type="button"
          onClick={onCustomizeColumns}
          className="h-7 px-3 rounded-md text-[12px] font-medium bg-[var(--bg-surface)] border border-[var(--border-strong)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] transition-colors"
        >
          {t.settings.customizeColumns}
        </button>
      </div>
    </div>
  );
};
