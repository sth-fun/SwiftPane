import { extractUriScheme } from "../lib/directoryProvider";
import type { FileEntry } from "../types";
import type {
  ActionMatchInput,
  PluginContextMenuEntry,
  PluginRecord,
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

export function resolvePluginMessage(
  i18n: Record<string, Record<string, string>> | null | undefined,
  locale: string | null | undefined,
  key: string,
  params?: Record<string, string | number>
): string | null {
  if (!i18n || typeof i18n !== "object") return null;
  const cleanKey = key.trim();
  if (!cleanKey) return null;

  const candidates: string[] = [];
  const normalized = (locale ?? "").trim().toLowerCase();
  if (normalized) {
    candidates.push(normalized);
    const dashIdx = normalized.indexOf("-");
    if (dashIdx > 0) {
      const primary = normalized.slice(0, dashIdx);
      if (primary && !candidates.includes(primary)) {
        candidates.push(primary);
      }
    }
  }
  if (!candidates.includes("en")) {
    candidates.push("en");
  }

  let rawTemplate: string | null = null;
  for (const code of candidates) {
    if (!Object.prototype.hasOwnProperty.call(i18n, code)) continue;
    const dict = i18n[code];
    if (!dict || typeof dict !== "object") continue;
    if (
      Object.prototype.hasOwnProperty.call(dict, cleanKey) &&
      typeof dict[cleanKey] === "string"
    ) {
      rawTemplate = dict[cleanKey];
      break;
    }
  }
  if (rawTemplate === null) return null;
  if (!params) return rawTemplate;

  return rawTemplate.replace(
    /\{([a-zA-Z0-9_.-]+)\}/g,
    (match, token: string) => {
      if (
        Object.prototype.hasOwnProperty.call(params, token) &&
        params[token] !== undefined &&
        params[token] !== null
      ) {
        return String(params[token]);
      }
      return match;
    }
  );
}

export function resolvePluginText(
  plugin: Pick<PluginRecord, "i18n"> | null | undefined,
  raw: string | null | undefined,
  locale?: string | null
): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  const m = trimmed.match(/^%([^%]+)%$/);
  if (!m) return raw;
  const key = m[1].trim();
  if (!key) return raw;
  return resolvePluginMessage(plugin?.i18n, locale, key) ?? raw;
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

function isPluginActiveForUi(
  plugin: PluginRecord,
  trippedIds?: ReadonlySet<string>
): boolean {
  return (
    plugin.enabled &&
    plugin.status !== "disabled" &&
    plugin.status !== "error" &&
    plugin.status !== "tripped" &&
    !trippedIds?.has(plugin.id)
  );
}

export function getActiveContextMenuPlugins(
  overview: PluginsOverview | null,
  trippedIds?: ReadonlySet<string>
): PluginRecord[] {
  if (!overview || overview.safeMode) return [];
  return overview.plugins.filter(
    (plugin) =>
      isPluginActiveForUi(plugin, trippedIds) &&
      plugin.contributes.actions.some(
        (action) =>
          (action.locations.length === 0 ||
            action.locations.includes("contextMenu")) &&
          (plugin.kind !== "declarative" || Boolean(action.command)) &&
          (!action.submenu?.dynamic || plugin.kind === "script")
      )
  );
}

function collectMatchingActionsForLocation(
  overview: PluginsOverview | null,
  ctx: ActionMatchInput,
  location: "contextMenu" | "toolbar",
  defaultWhenOmitted: boolean,
  trippedIds?: ReadonlySet<string>,
  locale?: string
): ResolvedPluginAction[] {
  if (!overview || overview.safeMode) return [];
  const results: ResolvedPluginAction[] = [];

  for (const plugin of overview.plugins) {
    if (!isPluginActiveForUi(plugin, trippedIds)) {
      continue;
    }
    const pluginName = resolvePluginText(plugin, plugin.name, locale);
    for (const action of plugin.contributes.actions) {
      const matchesLocation =
        action.locations.length === 0
          ? defaultWhenOmitted
          : action.locations.includes(location);
      if (!matchesLocation) {
        continue;
      }
      if (action.submenu?.dynamic) {
        if (location === "toolbar" || plugin.kind !== "script") {
          continue;
        }
      }
      if (plugin.kind === "declarative" && !action.command) continue;
      if (!matchesPluginWhen(action.when, ctx)) continue;
      results.push({
        key: `${plugin.id}:${action.id}`,
        pluginId: plugin.id,
        pluginName,
        action: {
          ...action,
          title: resolvePluginText(plugin, action.title, locale),
          group: action.group
            ? resolvePluginText(plugin, action.group, locale)
            : action.group,
          submenu: action.submenu
            ? {
                ...action.submenu,
                loadingLabel: action.submenu.loadingLabel
                  ? resolvePluginText(
                      plugin,
                      action.submenu.loadingLabel,
                      locale
                    )
                  : action.submenu.loadingLabel,
              }
            : action.submenu,
        },
      });
    }
  }
  return results;
}

export function collectMatchingContextActions(
  overview: PluginsOverview | null,
  ctx: ActionMatchInput,
  trippedIds?: ReadonlySet<string>,
  locale?: string
): ResolvedPluginAction[] {
  return collectMatchingActionsForLocation(
    overview,
    ctx,
    "contextMenu",
    true,
    trippedIds,
    locale
  );
}

export function collectMatchingToolbarActions(
  overview: PluginsOverview | null,
  ctx: ActionMatchInput,
  trippedIds?: ReadonlySet<string>,
  locale?: string
): ResolvedPluginAction[] {
  return collectMatchingActionsForLocation(
    overview,
    ctx,
    "toolbar",
    false,
    trippedIds,
    locale
  );
}

export function makePluginColumnKey(pluginId: string, colId: string): string {
  return `plugin:${pluginId}:${colId}`;
}

export function getActivePluginColumns(
  overview: PluginsOverview | null,
  trippedIds?: ReadonlySet<string>,
  locale?: string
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
    const pluginName = resolvePluginText(plugin, plugin.name, locale);
    for (const column of plugin.contributes.columns ?? []) {
      cols.push({
        fullKey: makePluginColumnKey(plugin.id, column.id),
        pluginId: plugin.id,
        pluginName,
        column: {
          ...column,
          label: resolvePluginText(plugin, column.label, locale),
        },
      });
    }
  }
  return cols;
}

export function getMatchingPluginPreviewer(
  overview: PluginsOverview | null,
  entry: FileEntry | null,
  trippedIds?: ReadonlySet<string>,
  locale?: string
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
    const pluginName = resolvePluginText(plugin, plugin.name, locale);
    for (const previewer of plugin.contributes.previewers ?? []) {
      const normalizedExts = previewer.extensions.map(normalizeExt).filter(Boolean);
      const matches =
        normalizedExts.includes("*") ||
        (ext.length > 0 && normalizedExts.includes(ext));
      if (!matches) continue;
      if (!best || previewer.priority > best.previewer.priority) {
        best = {
          pluginId: plugin.id,
          pluginName,
          previewer: {
            ...previewer,
            title: resolvePluginText(plugin, previewer.title, locale),
          },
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
    if (item.action.submenu?.dynamic) {
      const loadingLabel = item.action.submenu.loadingLabel?.trim() || null;
      entries.push({
        kind: "dynamic-submenu",
        key: item.key,
        label: item.action.title,
        item,
        loadingLabel,
        timeoutMs: item.action.submenu.timeoutMs ?? null,
      });
      continue;
    }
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
  trippedIds?: ReadonlySet<string>,
  locale?: string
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
    const pluginName = resolvePluginText(plugin, plugin.name, locale);
    for (const provider of plugin.contributes.searchProviders ?? []) {
      providers.push({
        key: `${plugin.id}:${provider.id}`,
        pluginId: plugin.id,
        pluginName,
        plugin,
        provider: {
          ...provider,
          label: resolvePluginText(plugin, provider.label, locale),
          placeholder: provider.placeholder
            ? resolvePluginText(plugin, provider.placeholder, locale)
            : provider.placeholder,
        },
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
