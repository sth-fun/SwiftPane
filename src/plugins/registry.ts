import { extractUriScheme } from "../lib/directoryProvider";
import type { FileEntry } from "../types";
import type {
  ActionMatchInput,
  PluginContextMenuEntry,
  PluginWhenClause,
  PluginsOverview,
  ResolvedIconPackData,
  ResolvedPluginAction,
  ResolvedPluginColumn,
  ResolvedPluginPreviewer,
  ResolvedPluginSearchProvider,
} from "./types";

const PLUGIN_THEME_STYLE_ID = "swiftpane-plugin-theme";

function normalizeExt(val: string): string {
  return val.trim().replace(/^\./, "").toLowerCase();
}

export function matchesPluginWhen(
  when: PluginWhenClause | null | undefined,
  ctx: ActionMatchInput
): boolean {
  if (!when) return true;

  const { isBlankArea, entries, cwd } = ctx;
  const selectionMode = when.selection?.trim();
  if (selectionMode) {
    if (selectionMode === "none") {
      if (!isBlankArea || entries.length > 0) return false;
    } else if (selectionMode === "singleFile") {
      if (isBlankArea || entries.length !== 1 || entries[0].isDir) return false;
    } else if (selectionMode === "singleFolder") {
      if (isBlankArea || entries.length !== 1 || !entries[0].isDir) return false;
    } else if (selectionMode === "multi") {
      if (isBlankArea || entries.length === 0) return false;
    }
  }

  if (when.extensions && when.extensions.length > 0) {
    if (isBlankArea || entries.length === 0) return false;
    const allowed = new Set(when.extensions.map(normalizeExt).filter(Boolean));
    if (allowed.size > 0) {
      const allMatch = entries.every(
        (entry) => !entry.isDir && allowed.has(entry.extension.toLowerCase())
      );
      if (!allMatch) return false;
    }
  }

  if (when.schemes && when.schemes.length > 0) {
    const scheme = extractUriScheme(cwd) ?? "file";
    const allowedSchemes = new Set(
      when.schemes.map((s) => s.trim().toLowerCase()).filter(Boolean)
    );
    if (!allowedSchemes.has(scheme)) return false;
  }

  return true;
}

function collectMatchingActionsForLocation(
  overview: PluginsOverview | null,
  ctx: ActionMatchInput,
  location: "contextMenu" | "toolbar",
  defaultWhenOmitted: boolean,
  trippedIds?: ReadonlySet<string>
): ResolvedPluginAction[] {
  if (!overview || overview.safeMode) return [];
  const results: ResolvedPluginAction[] = [];

  for (const plugin of overview.plugins) {
    if (
      !plugin.enabled ||
      plugin.status === "disabled" ||
      plugin.status === "error" ||
      plugin.status === "tripped" ||
      trippedIds?.has(plugin.id)
    ) {
      continue;
    }
    for (const action of plugin.contributes.actions) {
      const matchesLocation =
        action.locations.length === 0
          ? defaultWhenOmitted
          : action.locations.includes(location);
      if (!matchesLocation) {
        continue;
      }
      if (plugin.kind === "declarative" && !action.command) continue;
      if (!matchesPluginWhen(action.when, ctx)) continue;
      results.push({
        key: `${plugin.id}:${action.id}`,
        pluginId: plugin.id,
        pluginName: plugin.name,
        action,
      });
    }
  }
  return results;
}

export function collectMatchingContextActions(
  overview: PluginsOverview | null,
  ctx: ActionMatchInput,
  trippedIds?: ReadonlySet<string>
): ResolvedPluginAction[] {
  return collectMatchingActionsForLocation(
    overview,
    ctx,
    "contextMenu",
    true,
    trippedIds
  );
}

export function collectMatchingToolbarActions(
  overview: PluginsOverview | null,
  ctx: ActionMatchInput,
  trippedIds?: ReadonlySet<string>
): ResolvedPluginAction[] {
  return collectMatchingActionsForLocation(
    overview,
    ctx,
    "toolbar",
    false,
    trippedIds
  );
}

export function makePluginColumnKey(pluginId: string, colId: string): string {
  return `plugin:${pluginId}:${colId}`;
}

export function getActivePluginColumns(
  overview: PluginsOverview | null,
  trippedIds?: ReadonlySet<string>
): ResolvedPluginColumn[] {
  if (!overview || overview.safeMode) return [];
  const cols: ResolvedPluginColumn[] = [];
  for (const plugin of overview.plugins) {
    if (
      !plugin.enabled ||
      plugin.kind !== "script" ||
      plugin.status === "disabled" ||
      plugin.status === "error" ||
      plugin.status === "tripped" ||
      trippedIds?.has(plugin.id)
    ) {
      continue;
    }
    for (const column of plugin.contributes.columns ?? []) {
      cols.push({
        fullKey: makePluginColumnKey(plugin.id, column.id),
        pluginId: plugin.id,
        pluginName: plugin.name,
        column,
      });
    }
  }
  return cols;
}

export function getMatchingPluginPreviewer(
  overview: PluginsOverview | null,
  entry: FileEntry | null,
  trippedIds?: ReadonlySet<string>
): ResolvedPluginPreviewer | null {
  if (!overview || overview.safeMode || !entry || entry.isDir) return null;
  const ext = normalizeExt(entry.extension);
  let best: ResolvedPluginPreviewer | null = null;

  for (const plugin of overview.plugins) {
    if (
      !plugin.enabled ||
      plugin.kind !== "script" ||
      plugin.status === "disabled" ||
      plugin.status === "error" ||
      plugin.status === "tripped" ||
      trippedIds?.has(plugin.id)
    ) {
      continue;
    }
    for (const previewer of plugin.contributes.previewers ?? []) {
      const normalizedExts = previewer.extensions.map(normalizeExt).filter(Boolean);
      const matches =
        normalizedExts.includes("*") ||
        (ext.length > 0 && normalizedExts.includes(ext));
      if (!matches) continue;
      if (!best || previewer.priority > best.previewer.priority) {
        best = {
          pluginId: plugin.id,
          pluginName: plugin.name,
          previewer,
        };
      }
    }
  }
  return best;
}

export function groupContextMenuActions(
  actions: readonly ResolvedPluginAction[]
): PluginContextMenuEntry[] {
  const entries: PluginContextMenuEntry[] = [];
  const groups = new Map<
    string,
    { kind: "group"; key: string; label: string; items: ResolvedPluginAction[] }
  >();

  for (const item of actions) {
    const groupLabel = item.action.group?.trim();
    if (!groupLabel) {
      entries.push({ kind: "action", key: item.key, item });
      continue;
    }
    const groupKey = `${item.pluginId}::${groupLabel.toLowerCase()}`;
    let group = groups.get(groupKey);
    if (!group) {
      group = {
        kind: "group",
        key: groupKey,
        label: groupLabel,
        items: [],
      };
      groups.set(groupKey, group);
      entries.push(group);
    }
    group.items.push(item);
  }

  return entries;
}

export function applyPluginThemeCss(css: string | null): void {
  if (typeof document === "undefined") return;
  const existing = document.getElementById(PLUGIN_THEME_STYLE_ID);
  if (!css || !css.trim()) {
    existing?.remove();
    return;
  }
  if (existing) {
    existing.textContent = css;
    return;
  }
  const style = document.createElement("style");
  style.id = PLUGIN_THEME_STYLE_ID;
  style.textContent = css;
  document.head.appendChild(style);
}

export function getActiveSearchProviders(
  overview: PluginsOverview | null,
  trippedIds?: ReadonlySet<string>
): ResolvedPluginSearchProvider[] {
  if (!overview || overview.safeMode) return [];
  const providers: ResolvedPluginSearchProvider[] = [];
  for (const plugin of overview.plugins) {
    if (
      !plugin.enabled ||
      plugin.kind !== "script" ||
      plugin.status === "disabled" ||
      plugin.status === "error" ||
      plugin.status === "tripped" ||
      trippedIds?.has(plugin.id)
    ) {
      continue;
    }
    for (const provider of plugin.contributes.searchProviders ?? []) {
      providers.push({
        key: `${plugin.id}:${provider.id}`,
        pluginId: plugin.id,
        pluginName: plugin.name,
        plugin,
        provider,
      });
    }
  }
  return providers;
}

export function resolvePluginIconUrl(
  pack: ResolvedIconPackData | null,
  entry: Pick<FileEntry, "name" | "isDir" | "extension">
): string | null {
  if (!pack) return null;
  if (entry.isDir) {
    const folderKey = entry.name.trim().toLowerCase();
    return pack.folders[folderKey] ?? pack.defaultFolder ?? null;
  }
  const extKey = normalizeExt(entry.extension);
  if (extKey && pack.extensions[extKey]) {
    return pack.extensions[extKey];
  }
  return pack.defaultFile ?? null;
}
