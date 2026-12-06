import { useEffect, useRef, useState } from "react";
import type {
  PluginContextMenuEntry,
  PluginDynamicSubmenuItem,
  PluginsOverview,
  ResolvedPluginAction,
} from "../../../plugins/types";
import { pluginWorkerHost } from "../../../plugins/workerHost";

export type OpenPluginSubmenu =
  | {
      kind: "group";
      key: string;
      label: string;
      x: number;
      y: number;
      items: ResolvedPluginAction[];
    }
  | {
      kind: "dynamic";
      key: string;
      label: string;
      x: number;
      y: number;
      item: ResolvedPluginAction;
      loadingLabel: string | null;
      status: "loading" | "ready" | "timeout" | "error";
      items: PluginDynamicSubmenuItem[];
    };

interface UsePluginSubmenuParams {
  contextMenu: unknown;
  locale: string;
  pluginsOverview: PluginsOverview | null;
  cwd: string;
  targetPaths: string[];
  isBlankArea: boolean;
}

const SUBMENU_WIDTH = 224;

function computeSubmenuPosition(el: HTMLElement): { x: number; y: number } {
  const rect = el.getBoundingClientRect();
  const x =
    rect.right + SUBMENU_WIDTH + 8 <= window.innerWidth
      ? rect.right - 2
      : Math.max(8, rect.left - SUBMENU_WIDTH + 2);
  return { x, y: rect.top - 4 };
}

/**
 * Manages level-2 plugin submenu state, hover close timers, dynamic RPC cancellation,
 * and per-menu-session dynamic item caching.
 */
export function usePluginSubmenu({
  contextMenu,
  locale,
  pluginsOverview,
  cwd,
  targetPaths,
  isBlankArea,
}: UsePluginSubmenuParams) {
  const [openSubmenu, setOpenSubmenu] = useState<OpenPluginSubmenu | null>(null);
  const submenuCloseTimerRef = useRef<number | null>(null);
  const dynamicSubmenuAbortRef = useRef<AbortController | null>(null);
  const dynamicSubmenuSeqRef = useRef(0);
  const dynamicSubmenuCacheRef = useRef<Map<string, PluginDynamicSubmenuItem[]>>(
    new Map()
  );

  const abortDynamicSubmenuLoad = () => {
    dynamicSubmenuSeqRef.current += 1;
    if (dynamicSubmenuAbortRef.current) {
      dynamicSubmenuAbortRef.current.abort();
      dynamicSubmenuAbortRef.current = null;
    }
  };

  const cancelSubmenuClose = () => {
    if (submenuCloseTimerRef.current !== null) {
      window.clearTimeout(submenuCloseTimerRef.current);
      submenuCloseTimerRef.current = null;
    }
  };

  const scheduleSubmenuClose = () => {
    cancelSubmenuClose();
    submenuCloseTimerRef.current = window.setTimeout(() => {
      submenuCloseTimerRef.current = null;
      abortDynamicSubmenuLoad();
      setOpenSubmenu(null);
    }, 120);
  };

  useEffect(() => {
    cancelSubmenuClose();
    abortDynamicSubmenuLoad();
    dynamicSubmenuCacheRef.current.clear();
    setOpenSubmenu(null);
    return () => {
      cancelSubmenuClose();
      abortDynamicSubmenuLoad();
    };
  }, [contextMenu]);

  useEffect(() => {
    dynamicSubmenuCacheRef.current.clear();
    abortDynamicSubmenuLoad();
    setOpenSubmenu((prev) => (prev?.kind === "dynamic" ? null : prev));
  }, [locale, pluginsOverview]);

  const openGroupSubmenu = (
    groupEntry: Extract<PluginContextMenuEntry, { kind: "group" }>,
    el: HTMLElement
  ) => {
    cancelSubmenuClose();
    abortDynamicSubmenuLoad();
    const { x, y } = computeSubmenuPosition(el);
    setOpenSubmenu({
      kind: "group",
      key: groupEntry.key,
      label: groupEntry.label,
      x,
      y,
      items: groupEntry.items,
    });
  };

  const openDynamicSubmenu = (
    entry: Extract<PluginContextMenuEntry, { kind: "dynamic-submenu" }>,
    el: HTMLElement
  ) => {
    cancelSubmenuClose();
    if (
      openSubmenu?.kind === "dynamic" &&
      openSubmenu.key === entry.key &&
      (openSubmenu.status === "loading" || openSubmenu.status === "ready")
    ) {
      return;
    }

    const { x, y } = computeSubmenuPosition(el);
    const cached = dynamicSubmenuCacheRef.current.get(entry.key);
    if (cached) {
      abortDynamicSubmenuLoad();
      setOpenSubmenu({
        kind: "dynamic",
        key: entry.key,
        label: entry.label,
        x,
        y,
        item: entry.item,
        loadingLabel: entry.loadingLabel,
        status: "ready",
        items: cached,
      });
      return;
    }

    const pluginRecord = pluginsOverview?.plugins.find(
      (p) => p.id === entry.item.pluginId
    );
    if (!pluginRecord) {
      abortDynamicSubmenuLoad();
      setOpenSubmenu({
        kind: "dynamic",
        key: entry.key,
        label: entry.label,
        x,
        y,
        item: entry.item,
        loadingLabel: entry.loadingLabel,
        status: "error",
        items: [],
      });
      return;
    }

    abortDynamicSubmenuLoad();
    const seq = dynamicSubmenuSeqRef.current;
    const controller = new AbortController();
    dynamicSubmenuAbortRef.current = controller;

    setOpenSubmenu({
      kind: "dynamic",
      key: entry.key,
      label: entry.label,
      x,
      y,
      item: entry.item,
      loadingLabel: entry.loadingLabel,
      status: "loading",
      items: [],
    });

    void pluginWorkerHost
      .invokeSubmenu(
        pluginRecord,
        entry.item.action.id,
        {
          cwd,
          paths: targetPaths,
          isBlankArea,
        },
        entry.timeoutMs ?? undefined,
        controller.signal
      )
      .then((items) => {
        if (seq !== dynamicSubmenuSeqRef.current || controller.signal.aborted) {
          return;
        }
        dynamicSubmenuCacheRef.current.set(entry.key, items);
        setOpenSubmenu({
          kind: "dynamic",
          key: entry.key,
          label: entry.label,
          x,
          y,
          item: entry.item,
          loadingLabel: entry.loadingLabel,
          status: "ready",
          items,
        });
      })
      .catch((err) => {
        if (seq !== dynamicSubmenuSeqRef.current || controller.signal.aborted) {
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        const isTimeout = /timed out/i.test(msg);
        setOpenSubmenu({
          kind: "dynamic",
          key: entry.key,
          label: entry.label,
          x,
          y,
          item: entry.item,
          loadingLabel: entry.loadingLabel,
          status: isTimeout ? "timeout" : "error",
          items: [],
        });
      });
  };

  return {
    openSubmenu,
    openGroupSubmenu,
    openDynamicSubmenu,
    cancelSubmenuClose,
    scheduleSubmenuClose,
  };
}
