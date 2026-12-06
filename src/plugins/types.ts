import type { FileEntry, PaneId, ProviderCapabilities, ViewMode } from "../types";

export type PluginKind = "declarative" | "script" | "native-vfs";
export type PluginSource = "builtin" | "user";
export type PluginRuntimeStatus =
  | "disabled"
  | "idle"
  | "active"
  | "tripped"
  | "error";

export interface PluginWhenClause {
  selection?: string | null;
  extensions?: string[];
  schemes?: string[];
}

export interface PluginCommandSpec {
  program: string;
  args: string[];
  cwd?: string | null;
  timeoutMs?: number | null;
  detached?: boolean;
}

export interface PluginActionSubmenuSpec {
  dynamic: boolean;
  loadingLabel?: string | null;
  timeoutMs?: number | null;
}

export interface PluginActionContribution {
  id: string;
  title: string;
  locations: string[];
  group?: string | null;
  submenu?: PluginActionSubmenuSpec | null;
  when?: PluginWhenClause | null;
  command?: PluginCommandSpec | null;
}

export interface PluginThemeContribution {
  id: string;
  label: string;
  base: string;
  cssFile: string;
}

export type PluginSettingType =
  | "string"
  | "path"
  | "number"
  | "boolean"
  | "select";

export type PluginSettingValue = string | number | boolean;

export interface PluginSettingOption {
  value: string;
  label: string;
}

export interface PluginSettingField {
  key: string;
  title: string;
  description: string;
  type: PluginSettingType;
  default: PluginSettingValue;
  placeholder?: string | null;
  min?: number | null;
  max?: number | null;
  options: PluginSettingOption[];
}

export interface PluginPreviewerContribution {
  id: string;
  title: string;
  extensions: string[];
  priority: number;
}

export interface PluginColumnContribution {
  id: string;
  label: string;
  defaultWidth: number;
  align: "left" | "right";
}

export interface PluginVfsContribution {
  scheme: string;
  label: string;
  capabilities: ProviderCapabilities;
}

export interface PluginIconPackContribution {
  id: string;
  label: string;
  mapFile: string;
}

export interface PluginLocaleContribution {
  code: string;
  label: string;
  file: string;
}

export interface ResolvedIconPackData {
  id: string;
  label: string;
  extensions: Record<string, string>;
  folders: Record<string, string>;
  defaultFile?: string | null;
  defaultFolder?: string | null;
}

export interface CommunityLocaleInfo {
  code: string;
  label: string;
  pluginId: string;
  pluginName: string;
}

export interface PluginSearchProviderContribution {
  id: string;
  label: string;
  placeholder?: string;
}

export interface PluginContributes {
  actions: PluginActionContribution[];
  themes: PluginThemeContribution[];
  settings: PluginSettingField[];
  previewers?: PluginPreviewerContribution[];
  columns?: PluginColumnContribution[];
  vfs?: PluginVfsContribution[];
  iconPacks?: PluginIconPackContribution[];
  locales?: PluginLocaleContribution[];
  searchProviders?: PluginSearchProviderContribution[];
}

export interface PluginRecord {
  id: string;
  name: string;
  version: string;
  description: string;
  maintainer: string;
  kind: PluginKind;
  source: PluginSource;
  status: PluginRuntimeStatus;
  enabled: boolean;
  permissions: string[];
  contributes: PluginContributes;
  settings: Record<string, PluginSettingValue>;
  i18n?: Record<string, Record<string, string>>;
  error: string | null;
}

export interface PluginsOverview {
  safeMode: boolean;
  pluginsDir: string;
  plugins: PluginRecord[];
}

export interface PluginActionContext {
  cwd: string;
  paths: string[];
  isBlankArea: boolean;
  submenuItemId?: string;
  payload?: unknown;
}

export interface PluginExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface PluginFileStat {
  path: string;
  name: string;
  size: number;
  isDir: boolean;
  modifiedMs: number;
  createdMs: number;
}

export interface PluginReadTextResult {
  content: string;
  truncated: boolean;
  size: number;
}

export type PluginPreviewOutput =
  | {
      kind: "text";
      content: string;
      language?: string;
    }
  | {
      kind: "table";
      headers: string[];
      rows: string[][];
    }
  | {
      kind: "keyValue";
      pairs: Array<{ label: string; value: string }>;
    }
  | {
      kind: "html";
      html: string;
    }
  | {
      kind: "iframe";
      html: string;
    };

export interface PluginActionResult {
  message?: string;
  refresh?: boolean;
}

export interface ResolvedPluginPreviewer {
  pluginId: string;
  pluginName: string;
  previewer: PluginPreviewerContribution;
}

export interface ResolvedPluginColumn {
  fullKey: string;
  pluginId: string;
  pluginName: string;
  column: PluginColumnContribution;
}

export interface PluginWorkerStats {
  status: "idle" | "active" | "tripped";
  lastDurationMs: number | null;
  errorCount: number;
  lastError: string | null;
}

export interface ResolvedPluginAction {
  key: string;
  pluginId: string;
  pluginName: string;
  action: PluginActionContribution;
}

export type PluginDynamicSubmenuItem =
  | {
      kind: "divider";
    }
  | {
      kind: "item";
      id: string;
      title: string;
      disabled?: boolean;
      danger?: boolean;
      shortcut?: string;
      payload?: unknown;
    };

export type PluginContextMenuEntry =
  | {
      kind: "action";
      key: string;
      item: ResolvedPluginAction;
    }
  | {
      kind: "group";
      key: string;
      label: string;
      items: ResolvedPluginAction[];
    }
  | {
      kind: "dynamic-submenu";
      key: string;
      label: string;
      item: ResolvedPluginAction;
      loadingLabel: string | null;
      timeoutMs: number | null;
    };

export interface ActionMatchInput {
  isBlankArea: boolean;
  entries: FileEntry[];
  cwd: string;
}

export interface PluginReadBytesResult {
  bytes: number[];
  size: number;
  offset: number;
  eof: boolean;
}

export interface PluginSearchResultItem {
  name: string;
  path: string;
  isDir?: boolean;
  subtitle?: string;
}

export interface ResolvedPluginSearchProvider {
  key: string;
  pluginId: string;
  pluginName: string;
  plugin: PluginRecord;
  provider: PluginSearchProviderContribution;
}

export type PluginLogLevel = "debug" | "info" | "warn" | "error";

export interface PluginLogEntry {
  id: number;
  timestamp: number;
  level: PluginLogLevel;
  message: string;
}

export interface PluginWorkspaceSnapshot {
  activePane: PaneId;
  currentPath: string;
  selection: string[];
  viewMode: ViewMode;
}

export interface PluginInputDialogRequest {
  title: string;
  placeholder?: string;
  initialValue?: string;
  resolve: (value: string | null) => void;
}

export interface PluginConfirmDialogRequest {
  title: string;
  message: string;
  danger?: boolean;
  resolve: (confirmed: boolean) => void;
}
