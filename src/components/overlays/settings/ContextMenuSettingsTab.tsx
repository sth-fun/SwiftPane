import React, { useMemo, useSyncExternalStore } from "react";
import {
  AppWindow,
  Archive,
  ArrowDown,
  ArrowUp,
  ClipboardCopy,
  ClipboardPaste,
  Columns2,
  Copy,
  Edit3,
  Eye,
  FilePlus,
  FolderOpen,
  FolderPlus,
  Info,
  MoreHorizontal,
  Pin,
  Plus,
  Puzzle,
  RotateCcw,
  Scissors,
  SquareArrowOutUpRight,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { getDictionary } from "../../../i18n";
import {
  ALL_CONTEXT_MENU_ACTIONS,
  CONTEXT_MENU_ACTION_MAP,
  getPluginIdFromMenuItem,
  isPluginContextMenuItem,
  mergeInactivePluginsIntoContextMenuItems,
  resolveEffectiveContextMenuItems,
} from "../../../lib/contextMenuItems";
import {
  getActiveContextMenuPlugins,
  resolvePluginText,
} from "../../../plugins/registry";
import {
  getTrippedPluginIdsSnapshot,
  subscribeWorkerHost,
} from "../../../plugins/workerHost";
import { useAppStore } from "../../../stores/useAppStore";
import type { ContextMenuActionId, ContextMenuItem } from "../../../types";

const ContextMenuActionIcon: React.FC<{
  id: ContextMenuActionId;
  className?: string;
}> = ({ id, className }) => {
  switch (id) {
    case "open":
      return <FolderOpen className={className} />;
    case "browse-archive":
      return <Archive className={className} />;
    case "open-with":
      return <AppWindow className={className} />;
    case "quick-preview":
      return <Eye className={className} />;
    case "open-other-pane":
      return <Columns2 className={className} />;
    case "open-new-tab":
      return <SquareArrowOutUpRight className={className} />;
    case "cut":
      return <Scissors className={className} />;
    case "copy":
      return <Copy className={className} />;
    case "paste":
      return <ClipboardPaste className={className} />;
    case "copy-path":
      return <ClipboardCopy className={className} />;
    case "open-terminal":
      return <Terminal className={className} />;
    case "pin-sidebar":
      return <Pin className={className} />;
    case "new-folder":
      return <FolderPlus className={className} />;
    case "new-file":
      return <FilePlus className={className} />;
    case "rename":
      return <Edit3 className={className} />;
    case "delete":
      return <Trash2 className={className} />;
    case "properties":
      return <Info className={className} />;
    case "show-more-options":
      return <MoreHorizontal className={className} />;
  }
};

export const ContextMenuSettingsTab: React.FC = () => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const contextMenuItems = useAppStore((s) => s.contextMenuItems);
  const setContextMenuItems = useAppStore((s) => s.setContextMenuItems);
  const hiddenContextMenuPlugins = useAppStore(
    (s) => s.hiddenContextMenuPlugins
  );
  const setHiddenContextMenuPlugins = useAppStore(
    (s) => s.setHiddenContextMenuPlugins
  );
  const resetContextMenuItems = useAppStore((s) => s.resetContextMenuItems);
  const pluginsOverview = useAppStore((s) => s.pluginsOverview);
  const showToast = useAppStore((s) => s.showToast);

  const trippedIds = useSyncExternalStore(
    subscribeWorkerHost,
    getTrippedPluginIdsSnapshot
  );

  const activeContextPlugins = useMemo(
    () => getActiveContextMenuPlugins(pluginsOverview, trippedIds),
    [pluginsOverview, trippedIds]
  );

  const pluginById = useMemo(() => {
    const map = new Map<
      string,
      NonNullable<typeof pluginsOverview>["plugins"][number]
    >();
    for (const plugin of activeContextPlugins) {
      map.set(plugin.id.toLowerCase(), plugin);
    }
    return map;
  }, [activeContextPlugins]);

  const effectiveItems = useMemo(
    () =>
      resolveEffectiveContextMenuItems(
        Array.isArray(contextMenuItems) ? contextMenuItems : [],
        Array.isArray(hiddenContextMenuPlugins) ? hiddenContextMenuPlugins : [],
        activeContextPlugins.map((p) => p.id)
      ),
    [contextMenuItems, hiddenContextMenuPlugins, activeContextPlugins]
  );

  const hiddenSet = useMemo(
    () =>
      new Set(
        (hiddenContextMenuPlugins ?? []).map((id) => id.trim().toLowerCase())
      ),
    [hiddenContextMenuPlugins]
  );

  const availableBuiltins = ALL_CONTEXT_MENU_ACTIONS.filter(
    (act) => !effectiveItems.includes(act.id)
  );
  const hiddenPlugins = activeContextPlugins.filter((plugin) =>
    hiddenSet.has(plugin.id.toLowerCase())
  );

  const persistMenuItems = (
    nextVisible: ContextMenuItem[],
    nextHidden: readonly string[] = hiddenContextMenuPlugins
  ) => {
    setContextMenuItems(
      mergeInactivePluginsIntoContextMenuItems(
        nextVisible,
        contextMenuItems,
        nextHidden
      )
    );
  };

  const moveItem = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= effectiveItems.length) return;
    const copy = [...effectiveItems];
    const [moved] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, moved);
    persistMenuItems(copy);
  };

  const removeItem = (index: number) => {
    const target = effectiveItems[index];
    if (!target) return;
    const copy = [...effectiveItems];
    copy.splice(index, 1);
    let nextHidden = hiddenContextMenuPlugins;
    if (isPluginContextMenuItem(target)) {
      const lower = getPluginIdFromMenuItem(target).toLowerCase();
      nextHidden = hiddenContextMenuPlugins.some(
        (id) => id.toLowerCase() === lower
      )
        ? hiddenContextMenuPlugins
        : [...hiddenContextMenuPlugins, lower];
      setHiddenContextMenuPlugins(nextHidden);
    }
    persistMenuItems(copy, nextHidden);
  };

  const addItem = (item: ContextMenuItem) => {
    let nextHidden = hiddenContextMenuPlugins;
    if (isPluginContextMenuItem(item)) {
      const lower = getPluginIdFromMenuItem(item).toLowerCase();
      nextHidden = hiddenContextMenuPlugins.filter(
        (id) => id.toLowerCase() !== lower
      );
      setHiddenContextMenuPlugins(nextHidden);
    }
    persistMenuItems([...effectiveItems, item], nextHidden);
  };

  const hasAvailable = availableBuiltins.length > 0 || hiddenPlugins.length > 0;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {t.settings.contextMenuActiveItems} ({effectiveItems.length})
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => addItem("separator")}
              className="h-7 px-2.5 rounded-md text-[12px] flex items-center gap-1 bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Plus className="w-3 h-3" />
              <span>{t.settings.addSeparator}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                resetContextMenuItems();
                showToast(t.settings.contextMenuResetToast);
              }}
              className="h-7 px-2.5 rounded-md text-[12px] flex items-center gap-1 bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{t.settings.resetToolbar}</span>
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] divide-y divide-[var(--border-subtle)] max-h-[260px] overflow-y-auto">
          {effectiveItems.map((item, idx) => {
            const isSep = item === "separator";
            const isPlugin = isPluginContextMenuItem(item);
            const builtinMeta =
              !isSep && !isPlugin ? CONTEXT_MENU_ACTION_MAP[item] : null;

            return (
              <div
                key={`${item}-${idx}`}
                className="flex items-center justify-between px-3 py-1.5 text-[12.5px]"
              >
                {builtinMeta ? (
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ContextMenuActionIcon
                      id={builtinMeta.id}
                      className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0"
                    />
                    <span className="text-[var(--text-primary)] truncate">
                      {t.contextMenu[builtinMeta.labelKey]}
                    </span>
                    {builtinMeta.shortcut && (
                      <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] mono-font text-[10.5px] text-[var(--text-muted)]">
                        {builtinMeta.shortcut}
                      </kbd>
                    )}
                  </div>
                ) : isPlugin ? (
                  (() => {
                    const pluginId = getPluginIdFromMenuItem(item);
                    const plugin = pluginById.get(pluginId.toLowerCase());
                    const label = plugin
                      ? resolvePluginText(plugin, plugin.name, locale)
                      : pluginId;
                    return (
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Puzzle className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                        <span className="text-[var(--text-primary)] truncate">
                          {label}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10.5px] text-[var(--text-muted)]">
                          {t.settings.contextMenuPinnedPluginBadge}
                        </span>
                      </div>
                    );
                  })()
                ) : (
                  <div className="flex items-center gap-2 flex-1 pr-4">
                    <span className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      {t.toolbarActions.separator}
                    </span>
                    <div className="flex-1 border-t border-dashed border-[var(--border-strong)]" />
                  </div>
                )}

                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveItem(idx, -1)}
                    aria-label={t.settings.moveUp}
                    title={t.settings.moveUp}
                    className="w-6 h-6 rounded flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === effectiveItems.length - 1}
                    onClick={() => moveItem(idx, 1)}
                    aria-label={t.settings.moveDown}
                    title={t.settings.moveDown}
                    className="w-6 h-6 rounded flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeItem(idx)}
                    aria-label={t.settings.removeItem}
                    title={t.settings.removeItem}
                    className="w-6 h-6 rounded flex items-center justify-center text-[var(--text-muted)] hover:bg-red-500/10 hover:text-[var(--danger)]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          {t.settings.availableActions}
        </div>
        {!hasAvailable ? (
          <div className="px-3.5 py-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[12px] text-[var(--text-muted)]">
            {t.settings.contextMenuAllAdded}
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {availableBuiltins.map((act) => (
              <button
                key={act.id}
                type="button"
                onClick={() => addItem(act.id)}
                className="h-7 px-2.5 rounded-md text-[12px] flex items-center gap-1.5 bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] transition-colors"
              >
                <Plus className="w-3 h-3 text-[var(--accent)]" />
                <ContextMenuActionIcon
                  id={act.id}
                  className="w-3.5 h-3.5 text-[var(--text-secondary)]"
                />
                <span>{t.contextMenu[act.labelKey]}</span>
              </button>
            ))}
            {hiddenPlugins.map((plugin) => (
              <button
                key={`add-${plugin.id}`}
                type="button"
                onClick={() => addItem(`plugin:${plugin.id}`)}
                className="h-7 px-2.5 rounded-md text-[12px] flex items-center gap-1.5 bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] transition-colors"
              >
                <Plus className="w-3 h-3 text-[var(--accent)]" />
                <Puzzle className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>{resolvePluginText(plugin, plugin.name, locale)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
