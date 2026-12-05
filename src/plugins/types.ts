import type { FileEntry } from "../types";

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

export interface PluginActionContribution {
  id: string;
  title: string;
  locations: string[];
  group?: string | null;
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

export interface PluginContributes {
  actions: PluginActionContribution[];
  themes: PluginThemeContribution[];
  settings: PluginSettingField[];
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
}

export interface PluginExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface ResolvedPluginAction {
  key: string;
  pluginId: string;
  pluginName: string;
  action: PluginActionContribution;
}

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
    };

export interface ActionMatchInput {
  isBlankArea: boolean;
  entries: FileEntry[];
  cwd: string;
}
