import React from "react";
import { getDictionary } from "../../../i18n";
import { useAppStore } from "../../../stores/useAppStore";

export const AboutSettingsTab: React.FC = () => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-4 p-4 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
        <svg viewBox="0 0 24 24" className="w-12 h-12 shrink-0">
          <defs>
            <linearGradient id="sp-about-brand" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#0EA5E9" />
              <stop offset="100%" stopColor="#0067C0" />
            </linearGradient>
          </defs>
          <rect x="2" y="2" width="20" height="20" rx="5" fill="url(#sp-about-brand)" />
          <rect x="5" y="6" width="6.2" height="12" rx="1.6" fill="#FFFFFF" fillOpacity="0.95" />
          <rect x="12.8" y="6" width="6.2" height="12" rx="1.6" fill="#E0F2FE" fillOpacity="0.9" />
        </svg>
        <div>
          <div className="text-[16px] font-semibold text-[var(--text-primary)]">
            {t.app.name}
          </div>
          <div className="text-[12.5px] text-[var(--text-secondary)]">
            {t.app.tagline}
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] divide-y divide-[var(--border-subtle)] text-[12.5px]">
        <div className="flex items-center justify-between px-3.5 py-2.5">
          <span className="text-[var(--text-secondary)]">{t.settings.versionLabel}</span>
          <span className="font-medium mono-font">v0.1.0</span>
        </div>
        <div className="flex items-center justify-between px-3.5 py-2.5">
          <span className="text-[var(--text-secondary)]">{t.settings.stackLabel}</span>
          <span className="font-medium">Rust · Tauri 2 · Win32 · React 19</span>
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          {t.settings.highlightsTitle}
        </div>
        <ul className="text-[12.5px] text-[var(--text-secondary)] space-y-1.5 list-disc pl-5">
          <li>Win32 FindFirstFileExW directory scanning with Date Created support</li>
          <li>Virtualized file list & zero-I/O shell icon cache</li>
          <li>Isolated instant context menu + Shift+Right-click Windows Shell menu</li>
          <li>Native IFileOperation, Windows Clipboard sync, and OLE external drag-out</li>
          <li>Spacebar Quick Preview with automatic UTF-8 / UTF-16 / GB18030 detection</li>
        </ul>
      </div>
    </div>
  );
};
