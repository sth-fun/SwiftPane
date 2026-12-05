import {
  SUPPORTED_LOCALES,
  clearCommunityLocales,
  detectSystemLocale,
  formatMessage,
  getCommunityLocales,
  getDictionary,
  registerCommunityLocale,
} from "../../i18n";
import { syncBackendDirectoryProviders } from "../../lib/directoryProvider";
import { normalizeFolderKey } from "../../lib/folderPrefs";
import { api } from "../../lib/tauri";
import { applyPluginThemeCss } from "../../plugins/registry";
import type { PluginsOverview } from "../../plugins/types";
import { pluginWorkerHost } from "../../plugins/workerHost";
import type { AppSlice, AppState } from "../types";

let toastSeq = 0;

export type OverlaySlice = Pick<
  AppState,
  | "previewTarget"
  | "contextMenu"
  | "renamingPath"
  | "typeAhead"
  | "dragState"
  | "overlayModalOpen"
  | "toastMessage"
  | "fsRevision"
  | "lastFsChangedPath"
  | "pluginsOverview"
  | "activeIconPack"
  | "activePluginThemeKey"
  | "communityLocales"
  | "setPreviewTarget"
  | "setContextMenu"
  | "setRenamingPath"
  | "setTypeAhead"
  | "setDragState"
  | "setOverlayModalOpen"
  | "showToast"
  | "notifyFsChanged"
  | "loadPlugins"
  | "reloadPlugins"
  | "setPluginEnabled"
  | "savePluginSettings"
  | "installPluginZip"
  | "uninstallPlugin"
  | "applyIconPack"
  | "applyPluginTheme"
>;

export const createOverlaySlice: AppSlice<OverlaySlice> = (set, get) => ({
  previewTarget: null,
  contextMenu: null,
  renamingPath: null,
  typeAhead: null,
  dragState: null,
  overlayModalOpen: false,
  toastMessage: null,
  fsRevision: 0,
  lastFsChangedPath: null,
  pluginsOverview: null,
  activeIconPack: null,
  activePluginThemeKey: null,
  communityLocales: [],

  setPreviewTarget: (previewTarget) => set({ previewTarget }),
  setContextMenu: (contextMenu) => set({ contextMenu }),
  setRenamingPath: (renamingPath) => set({ renamingPath }),
  setTypeAhead: (typeAhead) => set({ typeAhead }),
  setDragState: (dragState) => set({ dragState }),
  setOverlayModalOpen: (overlayModalOpen) => set({ overlayModalOpen }),
  showToast: (text, kind = "info") => {
    const id = ++toastSeq;
    set({ toastMessage: { id, text, kind } });
    window.setTimeout(() => {
      if (get().toastMessage?.id === id) {
        set({ toastMessage: null });
      }
    }, 3000);
  },
  notifyFsChanged: (changedPath = null) =>
    set((s) => ({
      fsRevision: s.fsRevision + 1,
      lastFsChangedPath: changedPath
        ? normalizeFolderKey(changedPath) || null
        : null,
    })),
  loadPlugins: async () => {
    pluginWorkerHost.setToastHandler((msg, kind) => get().showToast(msg, kind));
    pluginWorkerHost.setCircuitBreakerHandler((pluginId, err) => {
      const dict = getDictionary(get().locale);
      get().showToast(
        formatMessage(dict.plugins.circuitBreakerTripped, {
          plugin: pluginId,
          error: err,
        }),
        "error"
      );
    });
    try {
      const pluginsOverview = await api.listPlugins();
      pluginWorkerHost.syncWithOverview(pluginsOverview);
      set({ pluginsOverview });
      await syncDeclarativeAssets(pluginsOverview, get, set);
      void api.listProviders?.()?.then(syncBackendDirectoryProviders).catch(() => {});
    } catch {
      // Non-fatal during startup or tests without plugin backend
    }
  },
  reloadPlugins: async () => {
    pluginWorkerHost.setToastHandler((msg, kind) => get().showToast(msg, kind));
    pluginWorkerHost.setCircuitBreakerHandler((pluginId, err) => {
      const dict = getDictionary(get().locale);
      get().showToast(
        formatMessage(dict.plugins.circuitBreakerTripped, {
          plugin: pluginId,
          error: err,
        }),
        "error"
      );
    });
    try {
      const pluginsOverview = await api.reloadPlugins();
      pluginWorkerHost.reloadAll();
      pluginWorkerHost.syncWithOverview(pluginsOverview);
      set({ pluginsOverview });
      await syncDeclarativeAssets(pluginsOverview, get, set);
      void api.listProviders?.()?.then(syncBackendDirectoryProviders).catch(() => {});
    } catch (err) {
      get().showToast(String(err), "error");
    }
  },
  setPluginEnabled: async (pluginId, enabled) => {
    try {
      const pluginsOverview = await api.setPluginEnabled(pluginId, enabled);
      pluginWorkerHost.syncWithOverview(pluginsOverview);
      set({ pluginsOverview });
      await syncDeclarativeAssets(pluginsOverview, get, set);
      void api.listProviders?.()?.then(syncBackendDirectoryProviders).catch(() => {});
    } catch (err) {
      get().showToast(String(err), "error");
    }
  },
  savePluginSettings: async (pluginId, settings) => {
    try {
      const pluginsOverview = await api.savePluginSettings(pluginId, settings);
      pluginWorkerHost.syncWithOverview(pluginsOverview);
      set({ pluginsOverview });
      return true;
    } catch (err) {
      get().showToast(String(err), "error");
      return false;
    }
  },
  installPluginZip: async (bytes) => {
    pluginWorkerHost.setToastHandler((msg, kind) => get().showToast(msg, kind));
    pluginWorkerHost.setCircuitBreakerHandler((pluginId, err) => {
      const dict = getDictionary(get().locale);
      get().showToast(
        formatMessage(dict.plugins.circuitBreakerTripped, {
          plugin: pluginId,
          error: err,
        }),
        "error"
      );
    });
    try {
      const pluginsOverview = await api.installPluginZip(bytes);
      pluginWorkerHost.reloadAll();
      pluginWorkerHost.syncWithOverview(pluginsOverview);
      set({ pluginsOverview });
      await syncDeclarativeAssets(pluginsOverview, get, set);
      void api.listProviders?.()?.then(syncBackendDirectoryProviders).catch(() => {});
      return true;
    } catch (err) {
      get().showToast(String(err), "error");
      return false;
    }
  },
  uninstallPlugin: async (pluginId, removeData) => {
    try {
      const pluginsOverview = await api.uninstallPlugin(pluginId, removeData);
      pluginWorkerHost.resetPlugin(pluginId);
      pluginWorkerHost.syncWithOverview(pluginsOverview);
      if (get().activeIconPackKey?.startsWith(`${pluginId}:`)) {
        get().setActiveIconPackKey(null);
      }
      if (get().activePluginThemeKey?.startsWith(`${pluginId}:`)) {
        applyPluginThemeCss(null);
        set({ activePluginThemeKey: null });
      }
      set({ pluginsOverview });
      await syncDeclarativeAssets(pluginsOverview, get, set);
      void api.listProviders?.()?.then(syncBackendDirectoryProviders).catch(() => {});
      return true;
    } catch (err) {
      get().showToast(String(err), "error");
      return false;
    }
  },
  applyIconPack: async (key) => {
    if (!key) {
      get().setActiveIconPackKey(null);
      set({ activeIconPack: null });
      return;
    }
    const sep = key.indexOf(":");
    if (sep <= 0) return;
    const pluginId = key.slice(0, sep);
    const packId = key.slice(sep + 1);
    try {
      const data = await api.getPluginIconPack(pluginId, packId);
      get().setActiveIconPackKey(key);
      set({ activeIconPack: data });
    } catch (err) {
      get().showToast(String(err), "error");
    }
  },
  applyPluginTheme: async (key) => {
    if (!key) {
      applyPluginThemeCss(null);
      set({ activePluginThemeKey: null });
      return;
    }
    const sep = key.indexOf(":");
    if (sep <= 0) return;
    const pluginId = key.slice(0, sep);
    const themeId = key.slice(sep + 1);
    try {
      const css = await api.getPluginThemeCss(pluginId, themeId);
      applyPluginThemeCss(css);
      set({ activePluginThemeKey: key });
    } catch (err) {
      get().showToast(String(err), "error");
    }
  },
});

async function syncDeclarativeAssets(
  overview: PluginsOverview | null,
  get: () => AppState,
  set: (partial: Partial<AppState>) => void
): Promise<void> {
  clearCommunityLocales();
  if (!overview || overview.safeMode) {
    applyPluginThemeCss(null);
    const curLocale = get().locale;
    const isBuiltinLocale = (SUPPORTED_LOCALES as readonly string[]).includes(curLocale);
    set({
      communityLocales: [],
      activeIconPack: null,
      activePluginThemeKey: null,
      ...(isBuiltinLocale ? {} : { locale: detectSystemLocale() }),
    });
    return;
  }

  for (const plugin of overview.plugins) {
    if (!plugin.enabled || plugin.status === "error") continue;
    for (const loc of plugin.contributes.locales ?? []) {
      try {
        const rawJson = await api.getPluginLocaleJson(plugin.id, loc.code);
        registerCommunityLocale(loc.code, loc.label, rawJson, {
          pluginId: plugin.id,
          pluginName: plugin.name,
        });
      } catch {
        // Ignore broken community locale individually so other plugins continue loading
      }
    }
  }
  const loadedLocales = getCommunityLocales();
  const curLocale = get().locale;
  const preferredCommunity = get().communityLocaleKey;
  if (
    preferredCommunity &&
    loadedLocales.some((loc) => loc.code === preferredCommunity) &&
    curLocale !== preferredCommunity
  ) {
    set({ communityLocales: loadedLocales, locale: preferredCommunity });
  } else if (
    !(SUPPORTED_LOCALES as readonly string[]).includes(curLocale) &&
    !loadedLocales.some((loc) => loc.code === curLocale)
  ) {
    set({
      communityLocales: loadedLocales,
      locale: detectSystemLocale(),
      communityLocaleKey: null,
    });
  } else {
    set({ communityLocales: loadedLocales });
  }

  const activeThemeKey = get().activePluginThemeKey;
  if (activeThemeKey) {
    const tSep = activeThemeKey.indexOf(":");
    const tPluginId = tSep > 0 ? activeThemeKey.slice(0, tSep) : "";
    const tThemeId = tSep > 0 ? activeThemeKey.slice(tSep + 1) : "";
    const themeOwner = overview.plugins.find(
      (p) => p.id === tPluginId && p.enabled && p.status !== "error"
    );
    const hasTheme = themeOwner?.contributes.themes.some((th) => th.id === tThemeId);
    if (!themeOwner || !hasTheme) {
      applyPluginThemeCss(null);
      set({ activePluginThemeKey: null });
    }
  }

  const activeKey = get().activeIconPackKey;
  if (!activeKey) {
    set({ activeIconPack: null });
    return;
  }
  const sep = activeKey.indexOf(":");
  if (sep <= 0) {
    set({ activeIconPack: null });
    return;
  }
  const pluginId = activeKey.slice(0, sep);
  const packId = activeKey.slice(sep + 1);
  const owner = overview.plugins.find(
    (p) => p.id === pluginId && p.enabled && p.status !== "error"
  );
  const hasPack = owner?.contributes.iconPacks?.some((pk) => pk.id === packId);
  if (!owner || !hasPack) {
    set({ activeIconPack: null });
    return;
  }
  try {
    const packData = await api.getPluginIconPack(pluginId, packId);
    set({ activeIconPack: packData });
  } catch {
    set({ activeIconPack: null });
  }
}
