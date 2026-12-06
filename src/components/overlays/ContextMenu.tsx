import React, { useEffect, useState, useSyncExternalStore } from "react";
import { formatMessage, getDictionary, getTerminalLabel } from "../../i18n";
import {
  getPluginIdFromMenuItem,
  isPluginContextMenuItem,
  normalizeMenuEntries,
  resolveEffectiveContextMenuItems,
} from "../../lib/contextMenuItems";
import {
  extractUriScheme,
  getPathCapabilities,
} from "../../lib/directoryProvider";
import { isPathPinned } from "../../lib/folderPrefs";
import {
  collectMatchingContextActions,
  getActiveContextMenuPlugins,
  groupContextMenuActions,
} from "../../plugins/registry";
import { runResolvedPluginAction } from "../../plugins/runAction";
import type {
  PluginContextMenuEntry,
  ResolvedPluginAction,
} from "../../plugins/types";
import {
  getTrippedPluginIdsSnapshot,
  subscribeWorkerHost,
} from "../../plugins/workerHost";
import { useAppStore } from "../../stores/useAppStore";
import { PopupMenuContainer, PopupMenuDivider } from "../common/PopupMenu";
import {
  PluginContextMenuRow,
  PluginSubmenuPopup,
} from "./contextMenu/PluginSubmenuPopup";
import { renderBuiltinContextMenuItem } from "./contextMenu/renderBuiltinContextMenuItem";
import { usePluginSubmenu } from "./contextMenu/usePluginSubmenu";

interface ContextMenuProps {
  onRequestNewFolder: () => void;
  onRequestNewFile: () => void;
  onRequestPermanentDelete: (paths: string[]) => void;
}

function getEntryPluginId(entry: PluginContextMenuEntry): string {
  return (
    entry.kind === "action" || entry.kind === "dynamic-submenu"
      ? entry.item.pluginId
      : entry.items[0]?.pluginId ?? ""
  ).toLowerCase();
}

export const ContextMenu: React.FC<ContextMenuProps> = ({
  onRequestNewFolder,
  onRequestNewFile,
  onRequestPermanentDelete,
}) => {
  const locale = useAppStore((s) => s.locale);
  const t = getDictionary(locale);

  const contextMenu = useAppStore((s) => s.contextMenu);
  const setContextMenu = useAppStore((s) => s.setContextMenu);
  const knownFolders = useAppStore((s) => s.knownFolders);
  const hiddenKnownIds = useAppStore((s) => s.hiddenKnownIds);
  const customPinned = useAppStore((s) => s.customPinned);
  const navigatePane = useAppStore((s) => s.navigatePane);
  const openNewTab = useAppStore((s) => s.openNewTab);
  const setPaneLayout = useAppStore((s) => s.setPaneLayout);
  const pinFolder = useAppStore((s) => s.pinFolder);
  const unpinFolder = useAppStore((s) => s.unpinFolder);
  const setRenamingPath = useAppStore((s) => s.setRenamingPath);
  const setPreviewTarget = useAppStore((s) => s.setPreviewTarget);
  const defaultTerminal = useAppStore((s) => s.defaultTerminal);
  const availableTerminals = useAppStore((s) => s.availableTerminals);
  const pluginsOverview = useAppStore((s) => s.pluginsOverview);
  const contextMenuItems = useAppStore((s) => s.contextMenuItems);
  const hiddenContextMenuPlugins = useAppStore(
    (s) => s.hiddenContextMenuPlugins
  );
  const showToast = useAppStore((s) => s.showToast);

  const [shiftHeld, setShiftHeld] = useState(false);

  const trippedIds = useSyncExternalStore(
    subscribeWorkerHost,
    getTrippedPluginIdsSnapshot
  );

  const cwd = contextMenu?.cwd ?? "";
  const entries = contextMenu?.entries ?? [];
  const isBlankArea = contextMenu?.isBlankArea ?? true;
  const paths = entries.map((e) => e.path);
  const targetPaths = paths.length > 0 ? paths : cwd ? [cwd] : [];

  const {
    openSubmenu,
    openGroupSubmenu,
    openDynamicSubmenu,
    cancelSubmenuClose,
    scheduleSubmenuClose,
  } = usePluginSubmenu({
    contextMenu,
    locale,
    pluginsOverview,
    cwd,
    targetPaths,
    isBlankArea,
  });

  useEffect(() => {
    if (!contextMenu) return;
    setShiftHeld(false);
    const close = () => setContextMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "Shift") setShiftHeld(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Shift") setShiftHeld(false);
    };
    const onBlur = () => setShiftHeld(false);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("resize", close);
    };
  }, [contextMenu, setContextMenu]);

  if (!contextMenu) return null;

  const { paneId } = contextMenu;
  const single = entries.length === 1 ? entries[0] : null;
  const isFolderTarget = isBlankArea || Boolean(single?.isDir);
  const folderTargetPath = single?.isDir ? single.path : cwd;
  const cwdCaps = getPathCapabilities(cwd);
  const folderCaps = getPathCapabilities(folderTargetPath);
  const targetCaps = getPathCapabilities(single ? single.path : cwd);
  const singleCaps = single ? getPathCapabilities(single.path) : null;
  const canRemoveTargets = targetCaps.delete || targetCaps.trash;
  const isPinned = Boolean(
    single?.isDir &&
      isPathPinned(single.path, knownFolders, hiddenKnownIds, customPinned)
  );
  const activeTerminal = availableTerminals.find(
    (item) => item.id === defaultTerminal
  );
  const openTerminalLabel = activeTerminal
    ? formatMessage(t.contextMenu.openTerminalTemplate, {
        terminal: getTerminalLabel(activeTerminal, t),
      })
    : t.contextMenu.openTerminal;
  const canBrowseZip = Boolean(
    !isBlankArea &&
      single &&
      !single.isDir &&
      single.extension.toLowerCase() === "zip" &&
      extractUriScheme(single.path) === null
  );

  const closeAndRun = (fn: () => void | Promise<void>) => {
    setContextMenu(null);
    void fn();
  };

  const runPluginAction = (
    item: ResolvedPluginAction,
    extra?: { submenuItemId?: string; payload?: unknown }
  ) => {
    const pluginRecord = pluginsOverview?.plugins.find(
      (p) => p.id === item.pluginId
    );
    return closeAndRun(() =>
      runResolvedPluginAction(
        item,
        pluginRecord,
        { cwd, paths: targetPaths, isBlankArea, ...(extra ?? {}) },
        t,
        showToast
      )
    );
  };

  const pluginEntries = groupContextMenuActions(
    collectMatchingContextActions(
      pluginsOverview,
      { isBlankArea, entries, cwd },
      trippedIds,
      locale
    )
  );

  const activeContextPluginIds = getActiveContextMenuPlugins(
    pluginsOverview,
    trippedIds
  ).map((p) => p.id);

  const effectiveItems = resolveEffectiveContextMenuItems(
    contextMenuItems,
    hiddenContextMenuPlugins,
    activeContextPluginIds
  );

  type RenderableEntry =
    | { kind: "separator"; key: string }
    | { kind: "item"; key: string; node: React.ReactNode };

  const rawEntries: RenderableEntry[] = [];
  for (let i = 0; i < effectiveItems.length; i += 1) {
    const item = effectiveItems[i];
    if (item === "separator") {
      rawEntries.push({ kind: "separator", key: `sep-${i}` });
      continue;
    }
    if (isPluginContextMenuItem(item)) {
      const targetPluginId = getPluginIdFromMenuItem(item).toLowerCase();
      const matched = pluginEntries.filter(
        (entry) => getEntryPluginId(entry) === targetPluginId
      );
      if (matched.length > 0) {
        rawEntries.push({
          kind: "item",
          key: `plugin-${targetPluginId}-${i}`,
          node: (
            <React.Fragment key={`plugin-${targetPluginId}-${i}`}>
              {matched.map((entry) => (
                <PluginContextMenuRow
                  key={entry.key}
                  entry={entry}
                  openSubmenu={openSubmenu}
                  onRunPluginAction={(act) => runPluginAction(act)}
                  onOpenGroupSubmenu={openGroupSubmenu}
                  onOpenDynamicSubmenu={openDynamicSubmenu}
                  onScheduleSubmenuClose={scheduleSubmenuClose}
                />
              ))}
            </React.Fragment>
          ),
        });
      }
      continue;
    }
    const node = renderBuiltinContextMenuItem(item, {
      t,
      paneId,
      cwd,
      menuX: contextMenu.x,
      menuY: contextMenu.y,
      entries,
      single,
      isBlankArea,
      isFolderTarget,
      folderTargetPath,
      paths,
      targetPaths,
      cwdCaps,
      folderCaps,
      targetCaps,
      singleCaps,
      canRemoveTargets,
      canBrowseZip,
      isPinned,
      shiftHeld,
      defaultTerminal,
      openTerminalLabel,
      closeAndRun,
      navigatePane,
      openNewTab,
      getPaneLayout: () => useAppStore.getState().paneLayout,
      setPaneLayout,
      pinFolder,
      unpinFolder,
      setRenamingPath,
      setPreviewTarget,
      showToast,
      onRequestNewFolder,
      onRequestNewFile,
      onRequestPermanentDelete,
    });
    if (node) {
      rawEntries.push({ kind: "item", key: `${item}-${i}`, node });
    }
  }

  const normalizedEntries = normalizeMenuEntries(rawEntries);
  if (normalizedEntries.length === 0) return null;

  return (
    <>
      <PopupMenuContainer x={contextMenu.x} y={contextMenu.y}>
        {normalizedEntries.map((entry) =>
          entry.kind === "separator" ? (
            <PopupMenuDivider key={entry.key} />
          ) : (
            entry.node
          )
        )}
      </PopupMenuContainer>

      <PluginSubmenuPopup
        openSubmenu={openSubmenu}
        t={t}
        onMouseEnter={cancelSubmenuClose}
        onMouseLeave={scheduleSubmenuClose}
        onRunPluginAction={runPluginAction}
      />
    </>
  );
};
