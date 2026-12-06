import React, { useEffect, useState } from "react";
import {
  Columns3,
  Info,
  Keyboard,
  Menu,
  Palette,
  PanelTop,
  Power,
  Puzzle,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { getDictionary } from "../../i18n";
import { api } from "../../lib/tauri";
import { useAppStore } from "../../stores/useAppStore";
import type { SettingsTab } from "../../types";
import { AboutSettingsTab } from "./settings/AboutSettingsTab";
import { AppearanceSettingsTab } from "./settings/AppearanceSettingsTab";
import { ColumnsSettingsTab } from "./settings/ColumnsSettingsTab";
import { ContextMenuSettingsTab } from "./settings/ContextMenuSettingsTab";
import { GeneralSettingsTab } from "./settings/GeneralSettingsTab";
import { PluginsSettingsTab } from "./settings/PluginsSettingsTab";
import { ShortcutsSettingsTab } from "./settings/ShortcutsSettingsTab";
import { ToolbarSettingsTab } from "./settings/ToolbarSettingsTab";

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab = "general",
  onClose,
}) => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);
  const loadAvailableTerminals = useAppStore((s) => s.loadAvailableTerminals);
  const hasUpdate = useAppStore((s) => Boolean(s.updateInfo?.updateAvailable));

  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      void loadAvailableTerminals();
    }
  }, [open, initialTab, loadAvailableTerminals]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const navItems: Array<{
    id: SettingsTab;
    label: string;
    icon: React.ReactNode;
    title: string;
    desc: string;
  }> = [
    {
      id: "general",
      label: t.settings.navGeneral,
      icon: <SlidersHorizontal className="w-4 h-4" />,
      title: t.settings.generalTitle,
      desc: t.settings.generalDesc,
    },
    {
      id: "appearance",
      label: t.settings.navAppearance,
      icon: <Palette className="w-4 h-4" />,
      title: t.settings.appearanceTitle,
      desc: t.settings.appearanceDesc,
    },
    {
      id: "toolbar",
      label: t.settings.navToolbar,
      icon: <PanelTop className="w-4 h-4" />,
      title: t.settings.toolbarTitle,
      desc: t.settings.toolbarDesc,
    },
    {
      id: "contextMenu",
      label: t.settings.navContextMenu,
      icon: <Menu className="w-4 h-4" />,
      title: t.settings.contextMenuTitle,
      desc: t.settings.contextMenuDesc,
    },
    {
      id: "columns",
      label: t.settings.navColumns,
      icon: <Columns3 className="w-4 h-4" />,
      title: t.settings.columnsTitle,
      desc: t.settings.columnsDesc,
    },
    {
      id: "shortcuts",
      label: t.settings.navShortcuts,
      icon: <Keyboard className="w-4 h-4" />,
      title: t.settings.shortcutsTitle,
      desc: t.settings.shortcutsDesc,
    },
    {
      id: "plugins",
      label: t.settings.navPlugins,
      icon: <Puzzle className="w-4 h-4" />,
      title: t.settings.pluginsTitle,
      desc: t.settings.pluginsDesc,
    },
    {
      id: "about",
      label: t.settings.navAbout,
      icon: <Info className="w-4 h-4" />,
      title: t.settings.aboutTitle,
      desc: t.settings.aboutDesc,
    },
  ];

  const currentTabMeta =
    navItems.find((item) => item.id === activeTab) ?? navItems[0];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t.settings.title}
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
                    {item.id === "about" && hasUpdate && (
                      <span
                        data-testid="about-update-dot"
                        aria-hidden="true"
                        className="ml-auto w-2 h-2 rounded-full bg-[var(--danger)] shrink-0"
                      />
                    )}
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
                {currentTabMeta.title}
              </h2>
              <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                {currentTabMeta.desc}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t.settings.closeModal}
              title={t.settings.closeModal}
              className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
            {activeTab === "general" && <GeneralSettingsTab />}
            {activeTab === "appearance" && <AppearanceSettingsTab />}
            {activeTab === "toolbar" && <ToolbarSettingsTab />}
            {activeTab === "contextMenu" && <ContextMenuSettingsTab />}
            {activeTab === "columns" && <ColumnsSettingsTab />}
            {activeTab === "shortcuts" && <ShortcutsSettingsTab />}
            {activeTab === "plugins" && (
              <PluginsSettingsTab onCloseSettings={onClose} />
            )}
            {activeTab === "about" && <AboutSettingsTab />}
          </div>
        </div>
      </div>
    </div>
  );
};
