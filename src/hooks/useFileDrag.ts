import { useCallback, useEffect, useRef } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { startDrag } from "@crabnebula/tauri-plugin-drag";
import { formatMessage, getDictionary } from "../i18n";
import { isSameDrive, refreshBothPanes } from "../lib/fileActions";
import { getParentPath, getTabTitle } from "../lib/format";
import { api } from "../lib/tauri";
import { useAppStore } from "../stores/useAppStore";
import {
  VIRTUAL_HOME,
  VIRTUAL_RECYCLE_BIN,
  type FileEntry,
  type PaneId,
} from "../types";

function isBrowsableDir(path: string | undefined): path is string {
  return Boolean(path && path !== VIRTUAL_HOME && path !== VIRTUAL_RECYCLE_BIN);
}

async function transferDroppedItems(
  paths: string[],
  destDir: string,
  forceCopy = false,
  forceMove = false
): Promise<void> {
  const validSources = paths.filter(
    (src) =>
      src.toLowerCase() !== destDir.toLowerCase() &&
      getParentPath(src)?.toLowerCase() !== destDir.toLowerCase()
  );
  if (validSources.length === 0) return;

  const shouldMove = forceMove || (!forceCopy && isSameDrive(validSources[0], destDir));
  if (shouldMove) {
    await api.moveItems(validSources, destDir);
    useAppStore.getState().remapMovedPaths(validSources, destDir);
  } else {
    await api.copyItems(validSources, destDir);
  }
  await refreshBothPanes();
}

export function useFileDrag() {
  const setDragState = useAppStore((s) => s.setDragState);
  const pendingDragRef = useRef<{
    paneId: PaneId;
    paths: string[];
    startX: number;
    startY: number;
  } | null>(null);

  // External OS file drop-in listener
  useEffect(() => {
    const win = getCurrentWebviewWindow();
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    void win
      .onDragDropEvent(async (event) => {
        if (event.payload.type !== "drop") return;
        const paths = event.payload.paths;
        if (!paths || paths.length === 0) return;

        const cssX = event.payload.position.x / window.devicePixelRatio;
        const cssY = event.payload.position.y / window.devicePixelRatio;
        const els = document.elementsFromPoint(cssX, cssY);
        const store = useAppStore.getState();

        if (els.some((el) => el.getAttribute("data-drop-pinned") === "true")) {
          let added = 0;
          for (const p of paths) {
            if (store.pinFolder(getTabTitle(p), p)) {
              added++;
            }
          }
          const t = getDictionary(store.locale);
          store.showToast(
            added > 0
              ? formatMessage(t.toasts.pinnedItems, { count: added })
              : t.toasts.alreadyPinned
          );
          return;
        }

        let targetDir: string | null = null;
        for (const el of els) {
          const folderAttr = el.getAttribute("data-drop-folder");
          if (folderAttr) {
            targetDir = folderAttr;
            break;
          }
          const paneAttr = el.getAttribute("data-drop-pane") as PaneId | null;
          if (paneAttr) {
            const tab = store.getActiveTab(paneAttr);
            if (isBrowsableDir(tab?.path)) {
              targetDir = tab.path;
            }
            break;
          }
        }

        if (!targetDir) {
          const activeTab = store.getActiveTab(store.activePane);
          if (isBrowsableDir(activeTab?.path)) {
            targetDir = activeTab.path;
          }
        }

        if (!targetDir) return;
        try {
          await transferDroppedItems(paths, targetDir);
        } catch (err) {
          store.showToast(String(err), "error");
        }
      })
      .then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      });

    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  const handleStartPointerDrag = useCallback(
    (e: React.PointerEvent, _entry: FileEntry, selectedPaths: string[]) => {
      if (selectedPaths.length === 0) return;
      const paneId = useAppStore.getState().activePane;
      pendingDragRef.current = {
        paneId,
        paths: selectedPaths,
        startX: e.clientX,
        startY: e.clientY,
      };
    },
    []
  );

  // Pointer-based internal drag + automatic OS OLE handoff near window edge
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const pending = pendingDragRef.current;
      const currentDrag = useAppStore.getState().dragState;

      if (!currentDrag && pending) {
        const dist = Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY);
        if (dist < 7) return;
        setDragState({
          active: true,
          sourcePane: pending.paneId,
          paths: pending.paths,
          x: e.clientX,
          y: e.clientY,
          startX: pending.startX,
          startY: pending.startY,
          hoverTargetPath: null,
          hoverPane: null,
          hoverPinSection: false,
          handedOffToOs: false,
        });
        return;
      }

      if (!currentDrag || !currentDrag.active || currentDrag.handedOffToOs) return;

      const nearEdge =
        e.clientX <= 2 ||
        e.clientY <= 2 ||
        e.clientX >= window.innerWidth - 2 ||
        e.clientY >= window.innerHeight - 2;

      if (nearEdge) {
        const paths = currentDrag.paths;
        pendingDragRef.current = null;
        setDragState(null);
        void startDrag({ item: paths, icon: "" }).catch(() => {});
        return;
      }

      const els = document.elementsFromPoint(e.clientX, e.clientY);
      let hoverTargetPath: string | null = null;
      let hoverPane: PaneId | null = null;
      let hoverPinSection = false;

      for (const el of els) {
        if (el.getAttribute("data-drop-pinned") === "true") {
          hoverPinSection = true;
          break;
        }
        const f = el.getAttribute("data-drop-folder");
        if (f && !currentDrag.paths.includes(f)) {
          hoverTargetPath = f;
        }
        const p = el.getAttribute("data-drop-pane") as PaneId | null;
        if (p) {
          hoverPane = p;
          break;
        }
      }

      setDragState({
        ...currentDrag,
        x: e.clientX,
        y: e.clientY,
        hoverTargetPath,
        hoverPane,
        hoverPinSection,
      });
    };

    const onUp = async (e: PointerEvent) => {
      pendingDragRef.current = null;
      const currentDrag = useAppStore.getState().dragState;
      if (!currentDrag || !currentDrag.active) return;

      const store = useAppStore.getState();
      setDragState(null);
      if (currentDrag.handedOffToOs) return;

      if (currentDrag.hoverPinSection) {
        let added = 0;
        for (const p of currentDrag.paths) {
          if (store.pinFolder(getTabTitle(p), p)) {
            added++;
          }
        }
        const t = getDictionary(store.locale);
        store.showToast(
          added > 0
            ? formatMessage(t.toasts.pinnedItems, { count: added })
            : t.toasts.alreadyPinned
        );
        return;
      }

      let destDir = currentDrag.hoverTargetPath;
      if (!destDir && currentDrag.hoverPane) {
        const targetTab = store.getActiveTab(currentDrag.hoverPane);
        if (isBrowsableDir(targetTab?.path)) {
          destDir = targetTab.path;
        }
      }

      if (!destDir) return;
      try {
        await transferDroppedItems(currentDrag.paths, destDir, e.ctrlKey, e.shiftKey);
      } catch (err) {
        store.showToast(String(err), "error");
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [setDragState]);

  return { handleStartPointerDrag };
}
