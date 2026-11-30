import React, { useEffect, useMemo, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Columns2,
  Square,
  Sun,
  Moon,
  Monitor,
  Settings,
  Minus,
  Maximize2,
  Copy,
  X,
} from "lucide-react";
import { getDictionary } from "../../i18n";
import { useAppStore } from "../../stores/useAppStore";
import { AppBrandIcon } from "../icons/AppBrandIcon";

interface TitleBarProps {
  onOpenSettings: () => void;
}

export const TitleBar: React.FC<TitleBarProps> = ({ onOpenSettings }) => {
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const isDualPane = useAppStore((s) => s.isDualPane);
  const toggleDualPane = useAppStore((s) => s.toggleDualPane);
  const minimizeToTray = useAppStore((s) => s.minimizeToTray);
  const hasUpdate = useAppStore((s) => Boolean(s.updateInfo?.updateAvailable));
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const win = useMemo(() => getCurrentWindow(), []);
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    let rafId: number | null = null;
    void win
      .isMaximized()
      .then((val) => {
        if (!cancelled) setIsMaximized(val);
      })
      .catch(() => {});
    void win
      .onResized(() => {
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          void win
            .isMaximized()
            .then((val) => {
              if (!cancelled) setIsMaximized(val);
            })
            .catch(() => {});
        });
      })
      .then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      });
    return () => {
      cancelled = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (unlisten) unlisten();
    };
  }, [win]);

  const cycleTheme = () => {
    if (theme === "system") setTheme("light");
    else if (theme === "light") setTheme("dark");
    else setTheme("system");
  };

  const ThemeIcon = theme === "light" ? Sun : theme === "dark" ? Moon : Monitor;
  const themeLabel =
    theme === "light"
      ? t.titlebar.themeLight
      : theme === "dark"
      ? t.titlebar.themeDark
      : t.titlebar.themeSystem;

  return (
    <header
      data-tauri-drag-region
      className="h-9 shrink-0 flex items-center justify-between pl-3 pr-0 bg-[var(--bg-app)] border-b border-[var(--border-subtle)] select-none"
    >
      {/* Left: App Icon + Title */}
      <div
        data-tauri-drag-region
        className="flex items-center gap-2 pointer-events-none"
      >
        <AppBrandIcon className="w-4 h-4 shrink-0" />
        <span className="text-[12.5px] font-semibold tracking-tight text-[var(--text-primary)]">
          {t.app.name}
        </span>
      </div>

      {/* Right: Toolbar + Window Controls */}
      <div className="flex items-center h-full">
        <div className="flex items-center gap-1 mr-2">
          <button
            type="button"
            onClick={toggleDualPane}
            title={`${isDualPane ? t.titlebar.dualPane : t.titlebar.singlePane} (F3)`}
            className={`h-7 px-2.5 rounded-md flex items-center gap-1.5 text-[12px] transition-colors ${
              isDualPane
                ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            {isDualPane ? <Columns2 className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
            <span>{isDualPane ? t.titlebar.dualPane : t.titlebar.singlePane}</span>
          </button>

          <button
            type="button"
            onClick={cycleTheme}
            title={themeLabel}
            className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
          >
            <ThemeIcon className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title={
              hasUpdate
                ? `${t.titlebar.settings} (${t.settings.updateAvailableShort})`
                : t.titlebar.settings
            }
            aria-label={
              hasUpdate
                ? `${t.titlebar.settings} (${t.settings.updateAvailableShort})`
                : t.titlebar.settings
            }
            className="relative h-7 w-7 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
          >
            <Settings className="w-3.5 h-3.5" />
            {hasUpdate && (
              <span
                data-testid="settings-update-dot"
                aria-hidden="true"
                className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[var(--danger)] ring-2 ring-[var(--bg-app)]"
              />
            )}
          </button>
        </div>

        {/* Native-feeling Window Caption Buttons */}
        <div className="flex items-center h-full">
          <button
            type="button"
            onClick={() => void win.minimize()}
            title={t.titlebar.minimize}
            className="h-full w-11 flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void win.toggleMaximize()}
            title={isMaximized ? t.titlebar.restore : t.titlebar.maximize}
            className="h-full w-11 flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
          >
            {isMaximized ? (
              <Copy className="w-3 h-3 rotate-90" />
            ) : (
              <Maximize2 className="w-3 h-3" />
            )}
          </button>
          <button
            type="button"
            onClick={() => void win.close()}
            title={minimizeToTray ? t.titlebar.hideToTray : t.titlebar.close}
            className="h-full w-11 flex items-center justify-center text-[var(--text-secondary)] hover:bg-[#c42b1c] hover:text-white transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
};
