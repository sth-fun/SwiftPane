import { normalizeFolderKey } from "../../lib/folderPrefs";
import { api } from "../../lib/tauri";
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
    try {
      const pluginsOverview = await api.listPlugins();
      pluginWorkerHost.syncWithOverview(pluginsOverview);
      set({ pluginsOverview });
    } catch {
      // Non-fatal during startup or tests without plugin backend
    }
  },
  reloadPlugins: async () => {
    pluginWorkerHost.setToastHandler((msg, kind) => get().showToast(msg, kind));
    try {
      const pluginsOverview = await api.reloadPlugins();
      pluginWorkerHost.reloadAll();
      pluginWorkerHost.syncWithOverview(pluginsOverview);
      set({ pluginsOverview });
    } catch (err) {
      get().showToast(String(err), "error");
    }
  },
  setPluginEnabled: async (pluginId, enabled) => {
    try {
      const pluginsOverview = await api.setPluginEnabled(pluginId, enabled);
      pluginWorkerHost.syncWithOverview(pluginsOverview);
      set({ pluginsOverview });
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
    try {
      const pluginsOverview = await api.installPluginZip(bytes);
      pluginWorkerHost.reloadAll();
      pluginWorkerHost.syncWithOverview(pluginsOverview);
      set({ pluginsOverview });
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
      set({ pluginsOverview });
      return true;
    } catch (err) {
      get().showToast(String(err), "error");
      return false;
    }
  },
});
