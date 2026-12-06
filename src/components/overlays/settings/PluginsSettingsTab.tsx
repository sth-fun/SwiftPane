import React, {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  AlertTriangle,
  FolderOpen,
  Image as ImageIcon,
  Palette,
  Puzzle,
  RefreshCw,
  RotateCcw,
  ScrollText,
  SlidersHorizontal,
  Trash2,
  Upload,
} from "lucide-react";
import { formatMessage, getDictionary } from "../../../i18n";
import { api } from "../../../lib/tauri";
import { resolvePluginText } from "../../../plugins/registry";
import type {
  PluginKind,
  PluginRecord,
  PluginRuntimeStatus,
  PluginSettingValue,
} from "../../../plugins/types";
import {
  getWorkerHostSnapshot,
  pluginWorkerHost,
  subscribeWorkerHost,
} from "../../../plugins/workerHost";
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

function buildInitialDraft(plugin: PluginRecord): Record<string, PluginSettingValue> {
  const out: Record<string, PluginSettingValue> = {};
  for (const field of plugin.contributes.settings) {
    out[field.key] = plugin.settings[field.key] ?? field.default;
  }
  return out;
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
  const savePluginSettings = useAppStore((s) => s.savePluginSettings);
  const installPluginZip = useAppStore((s) => s.installPluginZip);
  const uninstallPlugin = useAppStore((s) => s.uninstallPlugin);
  const activeIconPackKey = useAppStore((s) => s.activeIconPackKey);
  const applyIconPack = useAppStore((s) => s.applyIconPack);
  const activePluginThemeKey = useAppStore((s) => s.activePluginThemeKey);
  const applyPluginTheme = useAppStore((s) => s.applyPluginTheme);
  const activePane = useAppStore((s) => s.activePane);
  const navigatePane = useAppStore((s) => s.navigatePane);
  const showToast = useAppStore((s) => s.showToast);

  const workerStatsMap = useSyncExternalStore(
    subscribeWorkerHost,
    getWorkerHostSnapshot
  );

  const zipInputRef = useRef<HTMLInputElement>(null);
  const [reloading, setReloading] = useState(false);
  const [importingZip, setImportingZip] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [expandedConfigId, setExpandedConfigId] = useState<string | null>(null);
  const [expandedLogsId, setExpandedLogsId] = useState<string | null>(null);
  const [uninstallingId, setUninstallingId] = useState<string | null>(null);
  const [removeDataOnUninstall, setRemoveDataOnUninstall] = useState(false);
  const [uninstallBusy, setUninstallBusy] = useState(false);
  const [drafts, setDrafts] = useState<
    Record<string, Record<string, PluginSettingValue>>
  >({});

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
    await applyPluginTheme(activePluginThemeKey === key ? null : key);
  };

  const toggleConfigPanel = (plugin: PluginRecord) => {
    if (expandedConfigId === plugin.id) {
      setExpandedConfigId(null);
      return;
    }
    setDrafts((prev) => ({
      ...prev,
      [plugin.id]: buildInitialDraft(plugin),
    }));
    setExpandedConfigId(plugin.id);
  };

  const updateDraftField = (
    plugin: PluginRecord,
    key: string,
    val: PluginSettingValue
  ) => {
    setDrafts((prev) => ({
      ...prev,
      [plugin.id]: {
        ...(prev[plugin.id] ?? buildInitialDraft(plugin)),
        [key]: val,
      },
    }));
  };

  const handleResetDefaults = (plugin: PluginRecord) => {
    const defaults: Record<string, PluginSettingValue> = {};
    for (const field of plugin.contributes.settings) {
      defaults[field.key] = field.default;
    }
    setDrafts((prev) => ({
      ...prev,
      [plugin.id]: defaults,
    }));
  };

  const handleSaveSettings = async (plugin: PluginRecord) => {
    const payload = drafts[plugin.id] ?? buildInitialDraft(plugin);
    setSavingId(plugin.id);
    try {
      const ok = await savePluginSettings(plugin.id, payload);
      if (ok) {
        showToast(t.plugins.settingsSaved);
      }
    } finally {
      setSavingId(null);
    }
  };

  const handleZipChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 32 * 1024 * 1024) {
      showToast(t.plugins.importTooLarge, "error");
      return;
    }
    setImportingZip(true);
    try {
      const buf = await file.arrayBuffer();
      const ok = await installPluginZip(Array.from(new Uint8Array(buf)));
      if (ok) {
        showToast(t.plugins.importSuccess);
      }
    } finally {
      setImportingZip(false);
    }
  };

  const handleConfirmUninstall = async (pluginId: string) => {
    setUninstallBusy(true);
    try {
      const ok = await uninstallPlugin(pluginId, removeDataOnUninstall);
      if (ok) {
        if (expandedConfigId === pluginId) {
          setExpandedConfigId(null);
        }
        setUninstallingId(null);
        showToast(t.plugins.uninstallSuccess);
      }
    } finally {
      setUninstallBusy(false);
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

  const kindLabel = (kind: PluginKind): string => {
    switch (kind) {
      case "script":
        return t.plugins.kindScript;
      case "native-vfs":
        return t.plugins.kindNativeVfs;
      case "declarative":
      default:
        return t.plugins.kindDeclarative;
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
        <div
          className="text-[11.5px] text-[var(--text-muted)] truncate max-w-[320px]"
          title={pluginsOverview?.pluginsDir}
        >
          {pluginsOverview?.pluginsDir
            ? formatMessage(t.plugins.directoryLabel, {
                dir: pluginsOverview.pluginsDir,
              })
            : ""}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <input
            ref={zipInputRef}
            type="file"
            accept=".zip"
            onChange={(e) => void handleZipChange(e)}
            className="hidden"
          />
          <button
            type="button"
            disabled={importingZip}
            onClick={() => zipInputRef.current?.click()}
            className="h-8 px-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-hover)] disabled:opacity-50 text-[12.5px] text-[var(--text-primary)] flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>
              {importingZip ? t.plugins.importingZip : t.plugins.importZip}
            </span>
          </button>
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
            const schema = plugin.contributes.settings ?? [];
            const previewers = plugin.contributes.previewers ?? [];
            const columns = plugin.contributes.columns ?? [];
            const vfsEntries = plugin.contributes.vfs ?? [];
            const iconPacks = plugin.contributes.iconPacks ?? [];
            const locales = plugin.contributes.locales ?? [];
            const searchProviders = plugin.contributes.searchProviders ?? [];
            const pluginLogs =
              plugin.kind === "script" ? pluginWorkerHost.getLogs(plugin.id) : [];
            const isLogsOpen =
              plugin.kind === "script" && expandedLogsId === plugin.id;
            const workerStats =
              plugin.kind === "script" ? workerStatsMap[plugin.id] : undefined;
            const effectiveStatus: PluginRuntimeStatus =
              plugin.enabled &&
              plugin.status !== "error" &&
              plugin.kind === "script" &&
              workerStats
                ? workerStats.status
                : plugin.status;
            const canRestartWorker =
              plugin.enabled &&
              !hasError &&
              plugin.kind === "script" &&
              (effectiveStatus === "active" || effectiveStatus === "tripped");
            const isConfigOpen = expandedConfigId === plugin.id && schema.length > 0;
            const activeDraft = drafts[plugin.id] ?? buildInitialDraft(plugin);
            const pluginName = resolvePluginText(plugin, plugin.name, locale);
            const pluginDesc = resolvePluginText(plugin, plugin.description, locale);

            return (
              <div
                key={plugin.id}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3.5 space-y-2"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                        {pluginName}
                      </span>
                      <span className="text-[11px] font-mono text-[var(--text-muted)]">
                        v{plugin.version}
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[10.5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]">
                        {plugin.source === "builtin"
                          ? t.plugins.sourceBuiltin
                          : t.plugins.sourceUser}
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[10.5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
                        {kindLabel(plugin.kind)}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10.5px] border ${statusBadgeClass(
                          effectiveStatus
                        )}`}
                      >
                        {statusLabel(effectiveStatus)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                      <span className="font-mono truncate">{plugin.id}</span>
                      {plugin.maintainer && (
                        <>
                          <span>·</span>
                          <span className="truncate">
                            {formatMessage(t.plugins.maintainerLabel, {
                              maintainer: plugin.maintainer,
                            })}
                          </span>
                        </>
                      )}
                    </div>
                    {pluginDesc && (
                      <p className="text-[12px] text-[var(--text-secondary)]">
                        {pluginDesc}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {canRestartWorker && (
                      <button
                        type="button"
                        onClick={() => pluginWorkerHost.resetPlugin(plugin.id)}
                        className="h-7 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1.5 transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{t.plugins.restartWorker}</span>
                      </button>
                    )}

                    {plugin.kind === "script" && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedLogsId((prev) =>
                            prev === plugin.id ? null : plugin.id
                          )
                        }
                        className={`h-7 px-2.5 rounded-md border text-[11.5px] flex items-center gap-1.5 transition-colors ${
                          isLogsOpen
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <ScrollText className="w-3 h-3" />
                        <span>
                          {isLogsOpen ? t.plugins.hideLogs : t.plugins.viewLogs}
                          {pluginLogs.length > 0 ? ` (${pluginLogs.length})` : ""}
                        </span>
                      </button>
                    )}

                    {schema.length > 0 && !hasError && (
                      <button
                        type="button"
                        onClick={() => toggleConfigPanel(plugin)}
                        className={`h-7 px-2.5 rounded-md border text-[11.5px] flex items-center gap-1.5 transition-colors ${
                          isConfigOpen
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                        <span>
                          {isConfigOpen ? t.plugins.hideConfig : t.plugins.configure}
                        </span>
                      </button>
                    )}

                    {plugin.source === "user" && (
                      <button
                        type="button"
                        aria-label={`${t.plugins.uninstall} ${pluginName}`}
                        title={t.plugins.uninstall}
                        onClick={() => {
                          setUninstallingId((prev) =>
                            prev === plugin.id ? null : plugin.id
                          );
                          setRemoveDataOnUninstall(false);
                        }}
                        className="h-7 w-7 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--danger)] hover:border-[var(--danger)]/40 flex items-center justify-center transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      role="switch"
                      aria-checked={plugin.enabled}
                      aria-label={formatMessage(t.plugins.toggleLabel, {
                        name: pluginName,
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

                {(previewers.length > 0 ||
                  columns.length > 0 ||
                  vfsEntries.length > 0 ||
                  locales.length > 0 ||
                  searchProviders.length > 0 ||
                  (workerStats &&
                    (workerStats.lastDurationMs !== null ||
                      workerStats.errorCount > 0))) && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)] pt-0.5">
                    {previewers.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                        {formatMessage(t.plugins.previewersCount, {
                          count: String(previewers.length),
                        })}
                      </span>
                    )}
                    {columns.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                        {formatMessage(t.plugins.columnsCount, {
                          count: String(columns.length),
                        })}
                      </span>
                    )}
                    {vfsEntries.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-mono">
                        {formatMessage(t.plugins.vfsSchemesLabel, {
                          schemes: vfsEntries.map((v) => `${v.scheme}://`).join(", "),
                        })}
                      </span>
                    )}
                    {locales.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-mono">
                        {formatMessage(t.plugins.localesLabel, {
                          locales: locales.map((l) => l.code).join(", "),
                        })}
                      </span>
                    )}
                    {searchProviders.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                        {formatMessage(t.plugins.searchProvidersCount, {
                          count: String(searchProviders.length),
                        })}
                      </span>
                    )}
                    {workerStats?.lastDurationMs !== null &&
                      workerStats?.lastDurationMs !== undefined && (
                        <span className="tabular-nums">
                          {formatMessage(t.plugins.lastDuration, {
                            ms: String(workerStats.lastDurationMs),
                          })}
                        </span>
                      )}
                    {workerStats && workerStats.errorCount > 0 && (
                      <span className="text-[var(--danger)] tabular-nums">
                        {formatMessage(t.plugins.errorCountLabel, {
                          count: String(workerStats.errorCount),
                        })}
                        {workerStats.lastError ? ` · ${workerStats.lastError}` : ""}
                      </span>
                    )}
                  </div>
                )}

                {plugin.enabled &&
                  plugin.status !== "error" &&
                  (plugin.contributes.themes.length > 0 || iconPacks.length > 0) && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {plugin.contributes.themes.map((theme) => {
                        const key = `${plugin.id}:${theme.id}`;
                        const active = activePluginThemeKey === key;
                        const themeLabel = resolvePluginText(plugin, theme.label, locale);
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
                                    label: themeLabel,
                                  })
                                : formatMessage(t.plugins.applyTheme, {
                                    label: themeLabel,
                                  })}
                            </span>
                          </button>
                        );
                      })}
                      {iconPacks.map((pack) => {
                        const key = `${plugin.id}:${pack.id}`;
                        const active = activeIconPackKey === key;
                        const packLabel = resolvePluginText(plugin, pack.label, locale);
                        return (
                          <button
                            key={pack.id}
                            type="button"
                            onClick={() => void applyIconPack(active ? null : key)}
                            className={`h-6 px-2 rounded text-[11px] border flex items-center gap-1 transition-colors ${
                              active
                                ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            <ImageIcon className="w-3 h-3" />
                            <span>
                              {active
                                ? formatMessage(t.plugins.clearIconPack, {
                                    label: packLabel,
                                  })
                                : formatMessage(t.plugins.applyIconPack, {
                                    label: packLabel,
                                  })}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                {isConfigOpen && (
                  <div className="mt-2 pt-3 border-t border-[var(--border-subtle)] space-y-3">
                    {schema.map((field) => {
                      const val = activeDraft[field.key] ?? field.default;
                      const inputId = `plugin-cfg-${plugin.id}-${field.key}`;
                      const fieldTitle = resolvePluginText(plugin, field.title, locale);
                      const fieldDesc = resolvePluginText(plugin, field.description, locale);
                      const fieldPlaceholder = field.placeholder
                        ? resolvePluginText(plugin, field.placeholder, locale)
                        : undefined;

                      if (field.type === "boolean") {
                        const checked = Boolean(val);
                        return (
                          <div
                            key={field.key}
                            className="flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                                {fieldTitle}
                              </div>
                              {fieldDesc && (
                                <div className="text-[11px] text-[var(--text-secondary)]">
                                  {fieldDesc}
                                </div>
                              )}
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={checked}
                              aria-label={fieldTitle}
                              onClick={() => updateDraftField(plugin, field.key, !checked)}
                              className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none ${
                                checked
                                  ? "bg-[var(--accent)]"
                                  : "bg-[var(--border-strong)]"
                              }`}
                            >
                              <span
                                className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow transform transition-transform ${
                                  checked ? "translate-x-4" : "translate-x-0"
                                }`}
                              />
                            </button>
                          </div>
                        );
                      }

                      return (
                        <div key={field.key} className="space-y-1">
                          <label
                            htmlFor={inputId}
                            className="block text-[12px] font-medium text-[var(--text-primary)]"
                          >
                            {fieldTitle}
                          </label>
                          {fieldDesc && (
                            <div className="text-[11px] text-[var(--text-secondary)]">
                              {fieldDesc}
                            </div>
                          )}
                          {field.type === "select" ? (
                            <select
                              id={inputId}
                              value={String(val)}
                              onChange={(e) =>
                                updateDraftField(plugin, field.key, e.target.value)
                              }
                              className="w-full h-8 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                            >
                              {field.options.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {resolvePluginText(plugin, opt.label, locale)}
                                </option>
                              ))}
                            </select>
                          ) : field.type === "number" ? (
                            <input
                              id={inputId}
                              type="number"
                              value={typeof val === "number" ? val : Number(val) || 0}
                              min={field.min ?? undefined}
                              max={field.max ?? undefined}
                              onChange={(e) => {
                                const num = Number(e.target.value);
                                if (Number.isFinite(num)) {
                                  updateDraftField(plugin, field.key, num);
                                }
                              }}
                              className="w-36 h-8 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)] tabular-nums"
                            />
                          ) : (
                            <input
                              id={inputId}
                              type="text"
                              value={String(val)}
                              placeholder={fieldPlaceholder}
                              onChange={(e) =>
                                updateDraftField(plugin, field.key, e.target.value)
                              }
                              className={`w-full h-8 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)] ${
                                field.type === "path" ? "font-mono" : ""
                              }`}
                            />
                          )}
                        </div>
                      );
                    })}

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleResetDefaults(plugin)}
                        className="h-7 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[12px] text-[var(--text-secondary)] flex items-center gap-1.5"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{t.plugins.resetDefaults}</span>
                      </button>
                      <button
                        type="button"
                        disabled={savingId === plugin.id}
                        onClick={() => void handleSaveSettings(plugin)}
                        className="h-7 px-3 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-[12px] font-medium text-white"
                      >
                        {t.plugins.saveSettings}
                      </button>
                    </div>
                  </div>
                )}

                {uninstallingId === plugin.id && (
                  <div className="mt-2 pt-2.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-medium text-[var(--danger)]">
                        {formatMessage(t.plugins.uninstallConfirm, {
                          name: pluginName,
                        })}
                      </span>
                      <label className="flex items-center gap-1.5 text-[var(--text-secondary)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={removeDataOnUninstall}
                          onChange={(e) =>
                            setRemoveDataOnUninstall(e.target.checked)
                          }
                          className="accent-[var(--accent)]"
                        />
                        <span>{t.plugins.uninstallRemoveData}</span>
                      </label>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={uninstallBusy}
                        onClick={() => setUninstallingId(null)}
                        className="h-7 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                      >
                        {t.dialogs.cancel}
                      </button>
                      <button
                        type="button"
                        disabled={uninstallBusy}
                        onClick={() => void handleConfirmUninstall(plugin.id)}
                        className="h-7 px-2.5 rounded-md bg-[var(--danger)] text-white hover:opacity-90 disabled:opacity-50 font-medium"
                      >
                        {t.plugins.uninstall}
                      </button>
                    </div>
                  </div>
                )}

                {isLogsOpen && (
                  <div className="mt-2 pt-2.5 border-t border-[var(--border-subtle)] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                        {t.plugins.viewLogs} ({pluginLogs.length})
                      </span>
                      {pluginLogs.length > 0 && (
                        <button
                          type="button"
                          onClick={() => pluginWorkerHost.clearLogs(plugin.id)}
                          className="h-6 px-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-secondary)]"
                        >
                          {t.plugins.clearLogs}
                        </button>
                      )}
                    </div>
                    {pluginLogs.length === 0 ? (
                      <div className="text-[11.5px] text-[var(--text-muted)] py-2">
                        {t.plugins.noLogs}
                      </div>
                    ) : (
                      <div className="max-h-44 overflow-y-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 space-y-1 font-mono text-[11px]">
                        {pluginLogs.map((entry) => (
                          <div
                            key={entry.id}
                            className="flex items-start gap-2 leading-snug"
                          >
                            <span className="text-[var(--text-muted)] shrink-0 tabular-nums">
                              {new Date(entry.timestamp).toLocaleTimeString([], {
                                hour12: false,
                              })}
                            </span>
                            <span
                              className={`uppercase shrink-0 font-semibold ${
                                entry.level === "error"
                                  ? "text-[var(--danger)]"
                                  : entry.level === "warn"
                                  ? "text-amber-500"
                                  : entry.level === "debug"
                                  ? "text-[var(--text-muted)]"
                                  : "text-[var(--accent)]"
                              }`}
                            >
                              {entry.level}
                            </span>
                            <span className="text-[var(--text-primary)] break-all">
                              {entry.message}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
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
