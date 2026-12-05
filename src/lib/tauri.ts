import { invoke } from "@tauri-apps/api/core";
import type {
  PluginActionContext,
  PluginExecResult,
  PluginFileStat,
  PluginReadBytesResult,
  PluginReadTextResult,
  PluginSettingValue,
  PluginsOverview,
  ResolvedIconPackData,
} from "../plugins/types";
import type {
  AppInfo,
  AutostartState,
  ClipboardState,
  DirectoryListing,
  DriveInfo,
  FileEntry,
  KnownFolderInfo,
  NetworkEntry,
  PaneId,
  PreviewData,
  ProviderInfo,
  RecycleBinEntry,
  TerminalProfile,
  UpdateCheckResult,
  WslDistro,
} from "../types";

export const api = {
  getKnownFolders: () => invoke<KnownFolderInfo[]>("get_known_folders"),
  getDrives: () => invoke<DriveInfo[]>("get_drives"),
  getWslDistros: () => invoke<WslDistro[]>("get_wsl_distros"),
  getNetworkLocations: () => invoke<NetworkEntry[]>("get_network_locations"),
  resolveEnvPath: (input: string) => invoke<string>("resolve_env_path", { input }),
  ejectDrive: (path: string) => invoke<void>("eject_drive", { path }),
  disconnectNetworkDrive: (path: string) =>
    invoke<void>("disconnect_network_drive", { path }),

  scanDirectory: (path: string, showHidden: boolean) =>
    invoke<DirectoryListing>("scan_directory", { path, showHidden }),
  listSubfolders: (path: string, showHidden: boolean) =>
    invoke<FileEntry[]>("list_subfolders", { path, showHidden }),
  listProviders: () => invoke<ProviderInfo[]>("list_providers"),
  listPlugins: () => invoke<PluginsOverview>("list_plugins"),
  reloadPlugins: () => invoke<PluginsOverview>("reload_plugins"),
  setPluginEnabled: (pluginId: string, enabled: boolean) =>
    invoke<PluginsOverview>("set_plugin_enabled", { pluginId, enabled }),
  ensurePluginsDir: () => invoke<string>("ensure_plugins_dir"),
  getPluginThemeCss: (pluginId: string, themeId: string) =>
    invoke<string>("get_plugin_theme_css", { pluginId, themeId }),
  executePluginAction: (
    pluginId: string,
    actionId: string,
    context: PluginActionContext
  ) => invoke<PluginExecResult>("execute_plugin_action", { pluginId, actionId, context }),
  savePluginSettings: (
    pluginId: string,
    settings: Record<string, PluginSettingValue>
  ) => invoke<PluginsOverview>("save_plugin_settings", { pluginId, settings }),
  getPluginScript: (pluginId: string) =>
    invoke<string>("get_plugin_script", { pluginId }),
  pluginFsStat: (pluginId: string, path: string) =>
    invoke<PluginFileStat>("plugin_fs_stat", { pluginId, path }),
  pluginFsReadText: (pluginId: string, path: string, maxBytes?: number) =>
    invoke<PluginReadTextResult>("plugin_fs_read_text", {
      pluginId,
      path,
      maxBytes,
    }),
  pluginExecCommand: (
    pluginId: string,
    program: string,
    args: string[],
    cwd?: string,
    timeoutMs?: number
  ) =>
    invoke<PluginExecResult>("plugin_exec_command", {
      pluginId,
      program,
      args,
      cwd,
      timeoutMs,
    }),
  installPluginZip: (bytes: number[]) =>
    invoke<PluginsOverview>("install_plugin_zip", { bytes }),
  uninstallPlugin: (pluginId: string, removeData: boolean) =>
    invoke<PluginsOverview>("uninstall_plugin", { pluginId, removeData }),
  getPluginIconPack: (pluginId: string, packId: string) =>
    invoke<ResolvedIconPackData>("get_plugin_icon_pack", { pluginId, packId }),
  getPluginLocaleJson: (pluginId: string, code: string) =>
    invoke<Record<string, unknown>>("get_plugin_locale_json", { pluginId, code }),
  pluginFsReadBytes: (pluginId: string, path: string, offset?: number, length?: number) =>
    invoke<PluginReadBytesResult>("plugin_fs_read_bytes", { pluginId, path, offset, length }),
  pluginFsCopy: (pluginId: string, sources: string[], destDir: string) =>
    invoke<void>("plugin_fs_copy", { pluginId, sources, destDir }),
  pluginFsMove: (pluginId: string, sources: string[], destDir: string) =>
    invoke<void>("plugin_fs_move", { pluginId, sources, destDir }),
  pluginFsTrash: (pluginId: string, paths: string[]) =>
    invoke<void>("plugin_fs_trash", { pluginId, paths }),
  pluginStorageGet: (pluginId: string, key: string) =>
    invoke<unknown>("plugin_storage_get", { pluginId, key }),
  pluginStorageSet: (pluginId: string, key: string, value: unknown) =>
    invoke<void>("plugin_storage_set", { pluginId, key, value }),
  pluginStorageDelete: (pluginId: string, key: string) =>
    invoke<void>("plugin_storage_delete", { pluginId, key }),

  copyItems: (sources: string[], destDir: string) =>
    invoke<void>("copy_items", { sources, destDir }),
  moveItems: (sources: string[], destDir: string) =>
    invoke<void>("move_items", { sources, destDir }),
  deleteItems: (paths: string[], permanent: boolean) =>
    invoke<void>("delete_items", { paths, permanent }),
  renameItem: (path: string, newName: string) =>
    invoke<void>("rename_item", { path, newName }),
  createFolder: (parent: string, name: string) =>
    invoke<string>("create_folder", { parent, name }),
  createFile: (parent: string, name: string) =>
    invoke<string>("create_file", { parent, name }),

  openItem: (path: string) => invoke<void>("open_item", { path }),
  openExternalUrl: (url: string) => invoke<void>("open_external_url", { url }),
  openWith: (path: string) => invoke<void>("open_with", { path }),
  getAvailableTerminals: () => invoke<TerminalProfile[]>("get_available_terminals"),
  openInTerminal: (dir: string, profile?: string) =>
    invoke<void>("open_in_terminal", { dir, profile }),
  showProperties: (paths: string[]) => invoke<void>("show_properties", { paths }),
  filterDirectories: (paths: string[]) =>
    invoke<string[]>("filter_directories", { paths }),

  clipboardSetFiles: (paths: string[], isCut: boolean) =>
    invoke<void>("clipboard_set_files", { paths, isCut }),
  clipboardGetFiles: () => invoke<ClipboardState>("clipboard_get_files"),
  clipboardCopyText: (text: string) => invoke<void>("clipboard_copy_text", { text }),
  clipboardPasteVirtualFiles: (destDir: string) =>
    invoke<number>("clipboard_paste_virtual_files", { destDir }),

  listRecycleBin: () => invoke<RecycleBinEntry[]>("list_recycle_bin"),
  restoreRecycleItems: (items: RecycleBinEntry[]) =>
    invoke<void>("restore_recycle_items", { items }),
  emptyRecycleBin: () => invoke<void>("empty_recycle_bin"),

  showNativeContextMenu: (paths: string[], x: number, y: number) =>
    invoke<void>("show_native_context_menu", { paths, x, y }),

  getFilePreview: (path: string) => invoke<PreviewData>("get_file_preview", { path }),
  watchDirectory: (paneId: PaneId, path: string) =>
    invoke<void>("watch_directory", { paneId, path }),
  invalidateDirIcons: (path: string) =>
    invoke<void>("invalidate_dir_icons", { path }),

  setMinimizeToTray: (enabled: boolean) =>
    invoke<void>("set_minimize_to_tray", { enabled }),
  setGlobalShortcut: (shortcut: string) =>
    invoke<void>("set_global_shortcut", { shortcut }),
  getAutostartState: () => invoke<AutostartState>("get_autostart_state"),
  setAutostart: (enabled: boolean, startMinimized: boolean) =>
    invoke<AutostartState>("set_autostart", { enabled, startMinimized }),
  setTrayLabels: (showLabel: string, quitLabel: string) =>
    invoke<void>("set_tray_labels", { showLabel, quitLabel }),
  getAppInfo: () => invoke<AppInfo>("get_app_info"),
  checkForUpdate: () => invoke<UpdateCheckResult>("check_for_update"),
  downloadAndInstallUpdate: (
    downloadUrl: string,
    expectedSha256: string,
    expectedSize: number
  ) =>
    invoke<void>("download_and_install_update", {
      downloadUrl,
      expectedSha256,
      expectedSize,
    }),
  revealMainWindow: () => invoke<void>("reveal_main_window"),
  quitApp: () => invoke<void>("quit_app"),
};
