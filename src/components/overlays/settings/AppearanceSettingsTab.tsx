import React from "react";
import { getDictionary } from "../../../i18n";
import { useAppStore } from "../../../stores/useAppStore";
import type { PaneLayout, ViewMode } from "../../../types";

export const AppearanceSettingsTab: React.FC = () => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const density = useAppStore((s) => s.density);
  const setDensity = useAppStore((s) => s.setDensity);
  const paneLayout = useAppStore((s) => s.paneLayout);
  const setPaneLayout = useAppStore((s) => s.setPaneLayout);
  const defaultViewMode = useAppStore((s) => s.defaultViewMode);
  const setDefaultViewMode = useAppStore((s) => s.setDefaultViewMode);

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

      <div className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] gap-3">
        <span className="text-[13px] shrink-0">{t.settings.paneLayout}</span>
        <div className="flex flex-wrap justify-end rounded-lg p-0.5 bg-[var(--bg-app)] border border-[var(--border-subtle)]">
          {(
            [
              ["single", t.settings.singlePane],
              ["dual-horizontal", t.settings.dualHorizontal],
              ["dual-vertical", t.settings.dualVertical],
              ["grid", t.settings.gridPane],
            ] as ReadonlyArray<readonly [PaneLayout, string]>
          ).map(([layoutId, label]) => (
            <button
              key={layoutId}
              type="button"
              onClick={() => setPaneLayout(layoutId)}
              className={`px-2.5 py-1 rounded-md text-[12px] transition-colors ${
                paneLayout === layoutId
                  ? "bg-[var(--bg-pill-active)] shadow-[var(--shadow-card)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] gap-3">
        <span className="text-[13px] shrink-0">{t.settings.defaultView}</span>
        <div className="flex flex-wrap justify-end rounded-lg p-0.5 bg-[var(--bg-app)] border border-[var(--border-subtle)]">
          {(
            [
              ["details", t.status.viewDetails],
              ["grid-medium", t.status.viewGridMedium],
              ["grid-large", t.status.viewGridLarge],
            ] as ReadonlyArray<readonly [ViewMode, string]>
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setDefaultViewMode(mode)}
              className={`px-2.5 py-1 rounded-md text-[12px] transition-colors ${
                defaultViewMode === mode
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
    </div>
  );
};
