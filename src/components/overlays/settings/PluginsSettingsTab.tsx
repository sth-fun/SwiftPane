import React, { useEffect, useState } from "react";
import { AlertTriangle, FolderOpen, Palette, Puzzle, RefreshCw } from "lucide-react";
import { formatMessage, getDictionary } from "../../../i18n";
import { api } from "../../../lib/tauri";
import { applyPluginThemeCss } from "../../../plugins/registry";
import type { PluginRuntimeStatus } from "../../../plugins/types";
import { useAppStore } from "../../../stores/useAppStore";

interface PluginsSettingsTabProps {
  onCloseSettings?: () => void;
}

function statusBadgeClass(status: PluginRuntimeStatus): string {
  switch (status) {
    case "active":
      return "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/25";
    case "idle":
      return "bg-sky-500/12 text-sky-600 dark:text-sky-400 border-sky-500/25";
    case "tripped":
    case "error":
      return "bg-[var(--danger)]/12 text-[var(--danger)] border-[var(--danger)]/25";
    case "disabled":
    default:
      return "bg-[var(--bg-hover)] text-[var(--text-muted)] border-[var(--border-subtle)]";
  }
}

export const PluginsSettingsTab: React.FC<PluginsSettingsTabProps> = ({
  onCloseSettings,
}) => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);
  const pluginsOverview = useAppStore((s) => s.pluginsOverview);
  const loadPlugins = useAppStore((s) => s.loadPlugins);
  const reloadPlugins = useAppStore((s) => s.reloadPlugins);
  const setPluginEnabled = useAppStore((s) => s.setPluginEnabled);
  const activePane = useAppStore((s) => s.activePane);
  const navigatePane = useAppStore((s) => s.navigatePane);
  const showToast = useAppStore((s) => s.showToast);

  const [reloading, setReloading] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [activeThemeKey, setActiveThemeKey] = useState<string | null>(null);

  useEffect(() => {
    void loadPlugins();
  }, [loadPlugins]);

  const handleReload = async () => {
    setReloading(true);
    try {
      await reloadPlugins();
    } finally {
      setReloading(false);
    }
  };

  const handleToggle = async (pluginId: string, nextEnabled: boolean) => {
    setTogglingId(pluginId);
    try {
      await setPluginEnabled(pluginId, nextEnabled);
      if (!nextEnabled && activeThemeKey?.startsWith(`${pluginId}:`)) {
        applyPluginThemeCss(null);
        setActiveThemeKey(null);
      }
    } finally {
      setTogglingId(null);
    }
  };

  const handleOpenPluginsDir = async () => {
    try {
      const dir = await api.ensurePluginsDir();
      await navigatePane(activePane, dir, true);
      onCloseSettings?.();
    } catch (err) {
      showToast(String(err), "error");
    }
  };

  const handleToggleTheme = async (pluginId: string, themeId: string) => {
    const key = `${pluginId}:${themeId}`;
    if (activeThemeKey === key) {
      applyPluginThemeCss(null);
      setActiveThemeKey(null);
      return;
    }
    try {
      const css = await api.getPluginThemeCss(pluginId, themeId);
      applyPluginThemeCss(css);
      setActiveThemeKey(key);
    } catch (err) {
      showToast(String(err), "error");
    }
  };

  const statusLabel = (status: PluginRuntimeStatus): string => {
    switch (status) {
      case "active":
        return t.plugins.statusActive;
      case "idle":
        return t.plugins.statusIdle;
      case "tripped":
        return t.plugins.statusTripped;
      case "error":
        return t.plugins.statusError;
      case "disabled":
      default:
        return t.plugins.statusDisabled;
    }
  };

  const plugins = pluginsOverview?.plugins ?? [];

  return (
    <div className="space-y-4">
      {pluginsOverview?.safeMode && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3 rounded-lg border border-amber-500/35 bg-amber-500/10 text-[12.5px] text-[var(--text-primary)]"
        >
          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <span>{t.plugins.safeModeBanner}</span>
        </div>
      )}

      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
        <div className="text-[11.5px] text-[var(--text-muted)] truncate max-w-[320px]" title={pluginsOverview?.pluginsDir}>
          {pluginsOverview?.pluginsDir
            ? formatMessage(t.plugins.directoryLabel, { dir: pluginsOverview.pluginsDir })
            : ""}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleOpenPluginsDir()}
            className="h-8 px-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-hover)] text-[12.5px] text-[var(--text-primary)] flex items-center gap-1.5"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>{t.plugins.openFolder}</span>
          </button>
          <button
            type="button"
            disabled={reloading}
            onClick={() => void handleReload()}
            className="h-8 px-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-hover)] disabled:opacity-50 text-[12.5px] text-[var(--text-primary)] flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${reloading ? "animate-spin" : ""}`} />
            <span>{t.plugins.reload}</span>
          </button>
        </div>
      </div>

      {/* Plugin List or Empty State */}
      {plugins.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--border-strong)] p-6 text-center space-y-2">
          <Puzzle className="w-8 h-8 mx-auto text-[var(--text-muted)] opacity-60" />
          <div className="text-[13px] font-medium text-[var(--text-primary)]">
            {t.plugins.emptyTitle}
          </div>
          <p className="text-[12px] text-[var(--text-secondary)] max-w-[420px] mx-auto">
            {t.plugins.emptyHint}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {plugins.map((plugin) => {
            const busy = togglingId === plugin.id;
            const hasError = plugin.status === "error";
            return (
              <div
                key={plugin.id}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3.5 space-y-2"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                        {plugin.name}
                      </span>
                      <span className="text-[11px] font-mono text-[var(--text-muted)]">
                        v{plugin.version}
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[10.5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]">
                        {plugin.source === "builtin"
                          ? t.plugins.sourceBuiltin
                          : t.plugins.sourceUser}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10.5px] border ${statusBadgeClass(
                          plugin.status
                        )}`}
                      >
                        {statusLabel(plugin.status)}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                      {plugin.id}
                    </div>
                    {plugin.description && (
                      <p className="text-[12px] text-[var(--text-secondary)]">
                        {plugin.description}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={plugin.enabled}
                    aria-label={formatMessage(t.plugins.toggleLabel, {
                      name: plugin.name,
                    })}
                    disabled={busy || hasError || Boolean(pluginsOverview?.safeMode)}
                    onClick={() => void handleToggle(plugin.id, !plugin.enabled)}
                    className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none disabled:opacity-45 ${
                      plugin.enabled
                        ? "bg-[var(--accent)]"
                        : "bg-[var(--border-strong)]"
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow transform transition-transform ${
                        plugin.enabled ? "translate-x-4" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                {plugin.permissions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {t.plugins.permissionsLabel}:
                    </span>
                    {plugin.permissions.map((perm) => (
                      <span
                        key={perm}
                        className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10.5px] font-mono text-[var(--text-secondary)]"
                      >
                        {perm}
                      </span>
                    ))}
                  </div>
                )}

                {plugin.enabled &&
                  plugin.status !== "error" &&
                  plugin.contributes.themes.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {plugin.contributes.themes.map((theme) => {
                        const key = `${plugin.id}:${theme.id}`;
                        const active = activeThemeKey === key;
                        return (
                          <button
                            key={theme.id}
                            type="button"
                            onClick={() => void handleToggleTheme(plugin.id, theme.id)}
                            className={`h-6 px-2 rounded text-[11px] border flex items-center gap-1 transition-colors ${
                              active
                                ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            <Palette className="w-3 h-3" />
                            <span>
                              {active
                                ? formatMessage(t.plugins.clearTheme, {
                                    label: theme.label,
                                  })
                                : formatMessage(t.plugins.applyTheme, {
                                    label: theme.label,
                                  })}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                {plugin.error && (
                  <div className="text-[11.5px] text-[var(--danger)] bg-[var(--danger)]/8 border border-[var(--danger)]/20 rounded px-2.5 py-1.5 font-mono break-all">
                    {plugin.error}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
