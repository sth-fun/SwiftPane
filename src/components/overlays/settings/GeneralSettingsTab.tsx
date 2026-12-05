import React, { useEffect, useState } from "react";
import { formatMessage, getDictionary, getTerminalLabel } from "../../../i18n";
import { ALL_COLUMNS } from "../../../lib/columns";
import { api } from "../../../lib/tauri";
import { useAppStore } from "../../../stores/useAppStore";
import type { AutostartState, LocaleCode, SortDirection, SortField } from "../../../types";
import { SettingsToggleRow } from "./SettingsToggleRow";

export const GeneralSettingsTab: React.FC = () => {
  const locale = useAppStore((s) => s.locale);
  const setLocale = useAppStore((s) => s.setLocale);
  const t = getDictionary(locale);

  const showHidden = useAppStore((s) => s.showHidden);
  const setShowHidden = useAppStore((s) => s.setShowHidden);
  const foldersFirst = useAppStore((s) => s.foldersFirst);
  const setFoldersFirst = useAppStore((s) => s.setFoldersFirst);
  const doubleClickBlankToGoUp = useAppStore((s) => s.doubleClickBlankToGoUp);
  const setDoubleClickBlankToGoUp = useAppStore((s) => s.setDoubleClickBlankToGoUp);
  const rememberFolderSort = useAppStore((s) => s.rememberFolderSort);
  const setRememberFolderSort = useAppStore((s) => s.setRememberFolderSort);
  const defaultSortField = useAppStore((s) => s.defaultSortField);
  const defaultSortDirection = useAppStore((s) => s.defaultSortDirection);
  const setDefaultSort = useAppStore((s) => s.setDefaultSort);
  const folderPrefs = useAppStore((s) => s.folderPrefs);
  const clearFolderPrefs = useAppStore((s) => s.clearFolderPrefs);
  const recentEnabled = useAppStore((s) => s.recentEnabled);
  const setRecentEnabled = useAppStore((s) => s.setRecentEnabled);
  const recentLimit = useAppStore((s) => s.recentLimit);
  const setRecentLimit = useAppStore((s) => s.setRecentLimit);
  const recentPaths = useAppStore((s) => s.recentPaths);
  const clearRecentPaths = useAppStore((s) => s.clearRecentPaths);
  const defaultTerminal = useAppStore((s) => s.defaultTerminal);
  const setDefaultTerminal = useAppStore((s) => s.setDefaultTerminal);
  const availableTerminals = useAppStore((s) => s.availableTerminals);
  const minimizeToTray = useAppStore((s) => s.minimizeToTray);
  const setMinimizeToTray = useAppStore((s) => s.setMinimizeToTray);
  const globalShortcut = useAppStore((s) => s.globalShortcut);
  const setGlobalShortcut = useAppStore((s) => s.setGlobalShortcut);
  const communityLocales = useAppStore((s) => s.communityLocales);
  const showToast = useAppStore((s) => s.showToast);

  const [hotkeyDraft, setHotkeyDraft] = useState(globalShortcut);
  const [limitDraft, setLimitDraft] = useState(String(recentLimit));
  const [autostart, setAutostart] = useState<AutostartState>({
    enabled: false,
    startMinimized: true,
  });
  const [autostartLoaded, setAutostartLoaded] = useState(false);
  const [autostartSaving, setAutostartSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void api
      .getAutostartState()
      .then((res) => {
        if (!cancelled) {
          setAutostart(res);
          setAutostartLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAutostartLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const updateAutostart = async (nextEnabled: boolean, nextStartMinimized: boolean) => {
    if (!autostartLoaded || autostartSaving) return;
    setAutostartSaving(true);
    try {
      const updated = await api.setAutostart(nextEnabled, nextStartMinimized);
      setAutostart(updated);
    } catch (e) {
      showToast(String(e), "error");
    } finally {
      setAutostartSaving(false);
    }
  };

  useEffect(() => {
    setHotkeyDraft(globalShortcut);
  }, [globalShortcut]);

  useEffect(() => {
    setLimitDraft(String(recentLimit));
  }, [recentLimit]);

  const commitLimitDraft = () => {
    const trimmed = limitDraft.trim();
    if (!trimmed) {
      setLimitDraft(String(recentLimit));
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 1) {
      setLimitDraft(String(recentLimit));
      return;
    }
    const clamped = Math.max(1, Math.min(50, Math.round(parsed)));
    setRecentLimit(clamped);
    setLimitDraft(String(clamped));
  };

  const applyShortcut = async () => {
    try {
      await setGlobalShortcut(hotkeyDraft);
      showToast(
        formatMessage(t.toasts.shortcutUpdated, {
          value: hotkeyDraft || t.toasts.shortcutDisabled,
        })
      );
    } catch (e) {
      showToast(String(e), "error");
    }
  };

  const savedCount = Object.keys(folderPrefs).length;

  return (
    <div className="space-y-5">
      {/* Section 1: General & Window */}
      <div className="space-y-2.5">
        <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          {t.settings.generalSectionApp}
        </div>

        <div className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
          <div>
            <div className="text-[13px]">{t.settings.language}</div>
            <div className="text-[11.5px] text-[var(--text-muted)]">
              {t.settings.languageHint}
            </div>
          </div>
          <select
            aria-label={t.settings.language}
            value={locale}
            onChange={(e) => setLocale(e.target.value as LocaleCode)}
            className="h-8 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[12.5px] text-[var(--text-primary)]"
          >
            <option value="en">{t.settings.languageEn}</option>
            <option value="zh-CN">{t.settings.languageZhCn}</option>
            <option value="zh-TW">{t.settings.languageZhTw}</option>
            <option value="ja">{t.settings.languageJa}</option>
            {communityLocales
              .filter(
                (loc) =>
                  loc.code !== "en" &&
                  loc.code !== "zh-CN" &&
                  loc.code !== "zh-TW" &&
                  loc.code !== "ja"
              )
              .map((loc) => (
                <option key={loc.code} value={loc.code}>
                  {loc.label} ({loc.code})
                </option>
              ))}
          </select>
        </div>

        <SettingsToggleRow
          label={t.settings.minimizeToTray}
          checked={minimizeToTray}
          onChange={setMinimizeToTray}
        />

        <div className="rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
          <label className="flex items-center justify-between px-3.5 py-2.5 gap-3 cursor-pointer hover:bg-[var(--bg-hover)] transition-colors">
            <div>
              <div className="text-[13px] text-[var(--text-primary)]">
                {t.settings.launchAtStartup}
              </div>
              <div className="text-[11.5px] text-[var(--text-muted)]">
                {t.settings.launchAtStartupHint}
              </div>
            </div>
            <input
              type="checkbox"
              disabled={!autostartLoaded || autostartSaving}
              checked={autostart.enabled}
              onChange={(e) =>
                void updateAutostart(e.target.checked, autostart.startMinimized)
              }
              className="w-4 h-4 accent-[var(--accent)] cursor-pointer shrink-0 disabled:opacity-50"
            />
          </label>

          <label
            className={`flex items-center justify-between px-3.5 py-2.5 gap-3 transition-colors ${
              autostart.enabled
                ? "cursor-pointer hover:bg-[var(--bg-hover)]"
                : "opacity-55 cursor-default"
            }`}
          >
            <div>
              <div className="text-[13px] text-[var(--text-primary)]">
                {t.settings.startMinimizedToTray}
              </div>
              <div className="text-[11.5px] text-[var(--text-muted)]">
                {t.settings.startMinimizedToTrayHint}
              </div>
            </div>
            <input
              type="checkbox"
              disabled={!autostartLoaded || !autostart.enabled || autostartSaving}
              checked={autostart.startMinimized}
              onChange={(e) =>
                void updateAutostart(autostart.enabled, e.target.checked)
              }
              className="w-4 h-4 accent-[var(--accent)] cursor-pointer shrink-0 disabled:opacity-50"
            />
          </label>
        </div>

        <div className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
          <span className="text-[13px]">{t.settings.globalHotkey}</span>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              aria-label={t.settings.globalHotkey}
              value={hotkeyDraft}
              onChange={(e) => setHotkeyDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  void applyShortcut();
                }
              }}
              placeholder="Alt+E"
              className="h-7 w-28 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[12.5px] mono-font"
            />
            <button
              type="button"
              onClick={() => void applyShortcut()}
              className="h-7 px-3 rounded-md text-[12px] font-medium bg-[var(--accent)] text-white hover:opacity-90"
            >
              {t.settings.applyHotkey}
            </button>
          </div>
        </div>
      </div>

      {/* Section 2: Browsing & Sorting */}
      <div className="space-y-2.5">
        <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          {t.settings.generalSectionBrowsing}
        </div>

        <SettingsToggleRow
          label={t.settings.foldersFirst}
          checked={foldersFirst}
          onChange={setFoldersFirst}
        />
        <SettingsToggleRow
          label={t.settings.doubleClickGoUp}
          checked={doubleClickBlankToGoUp}
          onChange={setDoubleClickBlankToGoUp}
        />
        <SettingsToggleRow
          label={t.settings.showHidden}
          checked={showHidden}
          onChange={setShowHidden}
        />

        {/* Per-Folder Sort Memory */}
        <div className="rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
          <label className="flex items-center justify-between px-3.5 py-2.5 gap-3 cursor-pointer hover:bg-[var(--bg-hover)] transition-colors">
            <div>
              <div className="text-[13px] text-[var(--text-primary)]">
                {t.settings.rememberFolderSort}
              </div>
              <div className="text-[11.5px] text-[var(--text-muted)]">
                {t.settings.rememberFolderSortHint}
              </div>
            </div>
            <input
              type="checkbox"
              checked={rememberFolderSort}
              onChange={(e) => setRememberFolderSort(e.target.checked)}
              className="w-4 h-4 accent-[var(--accent)] cursor-pointer shrink-0"
            />
          </label>

          <div className="flex items-center justify-between px-3.5 py-2.5 gap-2">
            <span className="text-[13px] text-[var(--text-primary)]">
              {t.settings.defaultSort}
            </span>
            <div className="flex items-center gap-2">
              <select
                aria-label={t.settings.defaultSort}
                value={defaultSortField}
                onChange={(e) =>
                  setDefaultSort(
                    e.target.value as SortField,
                    defaultSortDirection
                  )
                }
                className="h-7 px-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[12px] text-[var(--text-primary)]"
              >
                {ALL_COLUMNS.map((col) => (
                  <option key={col.id} value={col.id}>
                    {t.columns[col.id]}
                  </option>
                ))}
              </select>

              <div className="flex rounded-md p-0.5 bg-[var(--bg-app)] border border-[var(--border-subtle)]">
                {(
                  [
                    ["asc", t.settings.sortAsc],
                    ["desc", t.settings.sortDesc],
                  ] as ReadonlyArray<readonly [SortDirection, string]>
                ).map(([dir, label]) => (
                  <button
                    key={dir}
                    type="button"
                    onClick={() => setDefaultSort(defaultSortField, dir)}
                    className={`px-2 py-0.5 rounded text-[11.5px] transition-colors ${
                      defaultSortDirection === dir
                        ? "bg-[var(--bg-pill-active)] shadow-[var(--shadow-card)] font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={savedCount === 0}
                onClick={() => {
                  clearFolderPrefs();
                  showToast(t.settings.savedSortsClearedToast);
                }}
                className="h-7 px-2.5 rounded-md text-[12px] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                {t.settings.clearSavedSorts} ({savedCount})
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Section 3: Recent & Terminal */}
      <div className="space-y-2.5">
        <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          {t.settings.generalSectionRecentTerminal}
        </div>

        {/* Recent Folders Settings */}
        <div className="rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
          <label className="flex items-center justify-between px-3.5 py-2.5 cursor-pointer hover:bg-[var(--bg-hover)] transition-colors">
            <div>
              <div className="text-[13px] text-[var(--text-primary)]">
                {t.settings.recentEnabled}
              </div>
              <div className="text-[11.5px] text-[var(--text-muted)]">
                {t.settings.recentEnabledHint}
              </div>
            </div>
            <input
              type="checkbox"
              checked={recentEnabled}
              onChange={(e) => setRecentEnabled(e.target.checked)}
              className="w-4 h-4 accent-[var(--accent)] cursor-pointer"
            />
          </label>

          {recentEnabled && (
            <div className="flex items-center justify-between px-3.5 py-2.5 gap-3">
              <span className="text-[13px] text-[var(--text-primary)]">
                {t.settings.recentLimit}
              </span>
              <div className="flex items-center gap-2">
                <div className="flex items-center rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-hidden">
                  <button
                    type="button"
                    aria-label={`${t.settings.recentLimit} -`}
                    onClick={() => setRecentLimit(recentLimit - 1)}
                    disabled={recentLimit <= 1}
                    className="w-7 h-7 flex items-center justify-center text-[13px] hover:bg-[var(--bg-hover)] disabled:opacity-35"
                  >
                    -
                  </button>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={t.settings.recentLimit}
                    value={limitDraft}
                    onChange={(e) => {
                      const next = e.target.value;
                      if (next === "" || /^\d+$/.test(next)) {
                        setLimitDraft(next);
                        const parsed = Number(next);
                        if (next !== "" && parsed >= 1 && parsed <= 50) {
                          setRecentLimit(parsed);
                        }
                      }
                    }}
                    onBlur={commitLimitDraft}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitLimitDraft();
                    }}
                    className="w-11 h-7 text-center bg-transparent outline-none text-[12.5px] tabular-nums"
                  />
                  <button
                    type="button"
                    aria-label={`${t.settings.recentLimit} +`}
                    onClick={() => setRecentLimit(recentLimit + 1)}
                    disabled={recentLimit >= 50}
                    className="w-7 h-7 flex items-center justify-center text-[13px] hover:bg-[var(--bg-hover)] disabled:opacity-35"
                  >
                    +
                  </button>
                </div>

                <button
                  type="button"
                  disabled={recentPaths.length === 0}
                  onClick={() => {
                    clearRecentPaths();
                    showToast(t.toasts.recentCleared);
                  }}
                  className="h-7 px-2.5 rounded-md text-[12px] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
                >
                  {t.settings.clearRecent}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between px-3.5 py-2.5 gap-3 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
          <div>
            <div className="text-[13px] text-[var(--text-primary)]">
              {t.settings.defaultTerminal}
            </div>
            <div className="text-[11.5px] text-[var(--text-muted)]">
              {t.settings.defaultTerminalHint}
            </div>
          </div>
          <select
            aria-label={t.settings.defaultTerminal}
            value={
              availableTerminals.some((item) => item.id === defaultTerminal)
                ? defaultTerminal
                : "powershell"
            }
            onChange={(e) => setDefaultTerminal(e.target.value)}
            className="h-7 max-w-[240px] px-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[12px] text-[var(--text-primary)]"
          >
            {availableTerminals.map((term) => (
              <option key={term.id} value={term.id}>
                {getTerminalLabel(term, t)}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
};
