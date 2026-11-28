import React, { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Columns3,
  Info,
  Keyboard,
  Lock,
  Palette,
  PanelTop,
  Plus,
  Power,
  RotateCcw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { getDictionary } from "../../i18n";
import { ALL_COLUMNS, COLUMN_MAP } from "../../lib/columns";
import { ALL_TOOLBAR_ACTIONS, TOOLBAR_ACTION_MAP } from "../../lib/toolbarActions";
import { api } from "../../lib/tauri";
import { useAppStore } from "../../stores/useAppStore";
import type {
  DateFormatMode,
  SettingsTab,
  SizeFormatMode,
  SortDirection,
  SortField,
  ToolbarItem,
} from "../../types";
import { ToolbarActionIcon } from "../layout/PaneToolbar";

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  onClose: () => void;
}

const SHORTCUT_GROUPS: Array<{
  group: string;
  items: Array<[string, string]>;
}> = [
  {
    group: "Navigation & Layout",
    items: [
      ["Tab", "Switch focus between Left / Right pane"],
      ["F3 / Ctrl+\\", "Toggle Single / Dual pane"],
      ["Ctrl+T / Ctrl+W", "New tab / Close current tab"],
      ["Ctrl+Tab", "Cycle tabs in active pane"],
      ["Double-click blank area", "Navigate to parent folder"],
      ["Backspace / Alt+Up", "Navigate to parent folder"],
      ["Alt+Left / Alt+Right", "Back / Forward in history"],
      ["Ctrl+L / Alt+D", "Edit address bar path"],
      ["Ctrl+F", "Filter items in active folder"],
    ],
  },
  {
    group: "File Operations",
    items: [
      ["F2", "Rename selected file or folder"],
      ["Ctrl+Shift+N", "Create new folder"],
      ["F5 / F6", "Copy / Move selection to opposite pane"],
      ["Ctrl+C / X / V", "Copy / Cut / Paste (Windows Clipboard sync)"],
      ["Del / Shift+Del", "Move to Recycle Bin / Permanent delete"],
      ["Shift + Right-click", "Open native Windows context menu"],
    ],
  },
  {
    group: "Preview & Window",
    items: [
      ["Space", "Quick preview selected file"],
      ["Up / Down (in preview)", "Switch to previous / next file"],
      ["Alt + E", "Global toggle show / hide window"],
    ],
  },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab = "general",
  onClose,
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
  const columnWidths = useAppStore((s) => s.columnWidths);
  const toggleColumn = useAppStore((s) => s.toggleColumn);
  const reorderColumn = useAppStore((s) => s.reorderColumn);
  const resetColumns = useAppStore((s) => s.resetColumns);
  const dateFormat = useAppStore((s) => s.dateFormat);
  const setDateFormat = useAppStore((s) => s.setDateFormat);
  const sizeFormat = useAppStore((s) => s.sizeFormat);
  const setSizeFormat = useAppStore((s) => s.setSizeFormat);

  const toolbarEnabled = useAppStore((s) => s.toolbarEnabled);
  const setToolbarEnabled = useAppStore((s) => s.setToolbarEnabled);
  const toolbarDisplayMode = useAppStore((s) => s.toolbarDisplayMode);
  const setToolbarDisplayMode = useAppStore((s) => s.setToolbarDisplayMode);
  const toolbarItems = useAppStore((s) => s.toolbarItems);
  const setToolbarItems = useAppStore((s) => s.setToolbarItems);
  const resetToolbarItems = useAppStore((s) => s.resetToolbarItems);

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
  const loadAvailableTerminals = useAppStore((s) => s.loadAvailableTerminals);
  const minimizeToTray = useAppStore((s) => s.minimizeToTray);
  const setMinimizeToTray = useAppStore((s) => s.setMinimizeToTray);
  const globalShortcut = useAppStore((s) => s.globalShortcut);
  const setGlobalShortcut = useAppStore((s) => s.setGlobalShortcut);
  const showToast = useAppStore((s) => s.showToast);

  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [hotkeyDraft, setHotkeyDraft] = useState(globalShortcut);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      void loadAvailableTerminals();
    }
  }, [open, initialTab, loadAvailableTerminals]);

  useEffect(() => {
    setHotkeyDraft(globalShortcut);
  }, [globalShortcut, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const applyShortcut = async () => {
    try {
      await setGlobalShortcut(hotkeyDraft);
      showToast(`Global shortcut updated: ${hotkeyDraft || "Disabled"}`);
    } catch (e) {
      showToast(String(e), "error");
    }
  };

  const navItems: Array<{
    id: SettingsTab;
    label: string;
    icon: React.ReactNode;
  }> = [
    {
      id: "general",
      label: t.settings.navGeneral,
      icon: <SlidersHorizontal className="w-4 h-4" />,
    },
    {
      id: "appearance",
      label: t.settings.navAppearance,
      icon: <Palette className="w-4 h-4" />,
    },
    {
      id: "toolbar",
      label: t.settings.navToolbar,
      icon: <PanelTop className="w-4 h-4" />,
    },
    {
      id: "columns",
      label: t.settings.navColumns,
      icon: <Columns3 className="w-4 h-4" />,
    },
    {
      id: "shortcuts",
      label: t.settings.navShortcuts,
      icon: <Keyboard className="w-4 h-4" />,
    },
    {
      id: "about",
      label: t.settings.navAbout,
      icon: <Info className="w-4 h-4" />,
    },
  ];

  const ToggleRow: React.FC<{
    label: string;
    checked: boolean;
    onChange: (val: boolean) => void;
  }> = ({ label, checked, onChange }) => (
    <label className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] cursor-pointer hover:bg-[var(--bg-hover)] transition-colors">
      <span className="text-[13px] text-[var(--text-primary)]">{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="w-4 h-4 accent-[var(--accent)] cursor-pointer"
      />
    </label>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[760px] max-w-[92vw] h-[540px] max-h-[86vh] flex rounded-xl bg-[var(--bg-modal)] shadow-[var(--shadow-modal)] overflow-hidden"
      >
        {/* Left Navigation Sidebar */}
        <aside className="w-[196px] shrink-0 bg-[var(--bg-sidebar)] border-r border-[var(--border-subtle)] p-3 flex flex-col justify-between select-none">
          <div>
            <div className="px-2.5 pt-1 pb-3 text-[15px] font-semibold text-[var(--text-primary)]">
              {t.settings.title}
            </div>
            <nav className="space-y-1">
              {navItems.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`relative w-full flex items-center gap-2.5 px-3 h-9 rounded-[6px] text-[13px] transition-colors ${
                      active
                        ? "bg-[var(--bg-pill-active)] shadow-[var(--shadow-card)] font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {active && (
                      <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-[var(--accent)]" />
                    )}
                    <span className={active ? "text-[var(--accent)]" : ""}>{item.icon}</span>
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          <button
            type="button"
            onClick={() => void api.quitApp()}
            className="w-full flex items-center gap-2 px-3 h-8 rounded-[6px] text-[12px] font-medium whitespace-nowrap text-[var(--danger)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <Power className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{t.settings.quitApp}</span>
          </button>
        </aside>

        {/* Right Content Area */}
        <div className="flex-1 flex flex-col min-w-0 bg-[var(--bg-surface)]">
          {/* Header */}
          <div className="px-6 py-4 border-b border-[var(--border-subtle)] flex items-start justify-between shrink-0">
            <div>
              <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
                {activeTab === "general"
                  ? t.settings.generalTitle
                  : activeTab === "appearance"
                  ? t.settings.appearanceTitle
                  : activeTab === "toolbar"
                  ? t.settings.toolbarTitle
                  : activeTab === "columns"
                  ? t.settings.columnsTitle
                  : activeTab === "shortcuts"
                  ? t.settings.shortcutsTitle
                  : t.settings.aboutTitle}
              </h2>
              <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                {activeTab === "general"
                  ? t.settings.generalDesc
                  : activeTab === "appearance"
                  ? t.settings.appearanceDesc
                  : activeTab === "toolbar"
                  ? t.settings.toolbarDesc
                  : activeTab === "columns"
                  ? t.settings.columnsDesc
                  : activeTab === "shortcuts"
                  ? t.settings.shortcutsDesc
                  : t.settings.aboutDesc}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
            {activeTab === "general" && (
              <div className="space-y-2.5">
                <ToggleRow
                  label={t.settings.showHidden}
                  checked={showHidden}
                  onChange={setShowHidden}
                />
                <ToggleRow
                  label={t.settings.foldersFirst}
                  checked={foldersFirst}
                  onChange={setFoldersFirst}
                />
                <ToggleRow
                  label={t.settings.doubleClickGoUp}
                  checked={doubleClickBlankToGoUp}
                  onChange={setDoubleClickBlankToGoUp}
                />

                {/* Per-Folder Sort Memory */}
                {(() => {
                  const savedCount = Object.keys(folderPrefs).length;
                  return (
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
                  );
                })()}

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
                            onClick={() => setRecentLimit(recentLimit - 1)}
                            disabled={recentLimit <= 1}
                            className="w-7 h-7 flex items-center justify-center text-[13px] hover:bg-[var(--bg-hover)] disabled:opacity-35"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            min={1}
                            max={50}
                            value={recentLimit}
                            onChange={(e) => {
                              const parsed = Number(e.target.value);
                              if (!Number.isNaN(parsed) && parsed > 0) {
                                setRecentLimit(parsed);
                              }
                            }}
                            className="w-11 h-7 text-center bg-transparent outline-none text-[12.5px] tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          />
                          <button
                            type="button"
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
                            showToast("Recent folders cleared");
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
                        {term.label}
                      </option>
                    ))}
                  </select>
                </div>

                <ToggleRow
                  label={t.settings.minimizeToTray}
                  checked={minimizeToTray}
                  onChange={setMinimizeToTray}
                />

                <div className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
                  <span className="text-[13px]">{t.settings.globalHotkey}</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={hotkeyDraft}
                      onChange={(e) => setHotkeyDraft(e.target.value)}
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

                <div className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
                  <div>
                    <div className="text-[13px]">{t.settings.language}</div>
                    <div className="text-[11.5px] text-[var(--text-muted)]">
                      {t.settings.languageHint}
                    </div>
                  </div>
                  <select
                    value={locale}
                    disabled
                    className="h-8 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--text-primary)]"
                  >
                    <option value="en">{t.settings.languageEn}</option>
                  </select>
                </div>
              </div>
            )}

            {activeTab === "appearance" && (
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
                      {visibleColumns.length} / {ALL_COLUMNS.length} active
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("columns")}
                    className="h-7 px-3 rounded-md text-[12px] font-medium bg-[var(--bg-surface)] border border-[var(--border-strong)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] transition-colors"
                  >
                    {t.settings.customizeColumns}
                  </button>
                </div>
              </div>
            )}

            {activeTab === "toolbar" && (() => {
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
                                className="w-6 h-6 rounded flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === safeItems.length - 1}
                                onClick={() => moveItem(idx, 1)}
                                className="w-6 h-6 rounded flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeItem(idx)}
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
            })()}

            {activeTab === "columns" && (() => {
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
                                  className="w-6 h-6 rounded flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === visibleColumns.length - 1}
                                  onClick={() => reorderColumn(idx, idx + 1)}
                                  className="w-6 h-6 rounded flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleColumn(colId)}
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
                </div>
              );
            })()}

            {activeTab === "shortcuts" && (
              <div className="space-y-4">
                {SHORTCUT_GROUPS.map((grp) => (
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
                            {key}
                          </kbd>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {activeTab === "about" && (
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
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
