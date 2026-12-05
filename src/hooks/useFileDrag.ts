import { useCallback, useEffect, useRef } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { startDrag } from "@crabnebula/tauri-plugin-drag";
import { formatMessage, getDictionary } from "../i18n";
import {
  filterValidTransferSources,
  isSameDrive,
  refreshBothPanes,
} from "../lib/fileActions";
import { extractUriScheme, getPathCapabilities } from "../lib/directoryProvider";
import { isVirtualPath, normalizeFolderKey } from "../lib/folderPrefs";
import { getTabTitle } from "../lib/format";
import { api } from "../lib/tauri";
import { useAppStore } from "../stores/useAppStore";
import type { FileEntry, PaneId } from "../types";

function isWritableDropDir(path: string | undefined): path is string {
  return Boolean(path && !isVirtualPath(path) && getPathCapabilities(path).write);
}

function pinFolderList(dirPaths: string[]): void {
  if (dirPaths.length === 0) return;
  const store = useAppStore.getState();
  let added = 0;
  for (const p of dirPaths) {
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
}

async function transferDroppedItems(
  paths: string[],
  destDir: string,
  forceCopy = false,
  forceMove = false
): Promise<void> {
  if (!normalizeFolderKey(destDir) || paths.length === 0 || !getPathCapabilities(destDir).write) {
    return;
  }

  const shouldMove = forceMove || (!forceCopy && isSameDrive(paths[0], destDir));
  const validSources = filterValidTransferSources(paths, destDir, shouldMove);
  if (validSources.length === 0) return;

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
          try {
            const dirPaths = await api.filterDirectories(paths);
            pinFolderList(dirPaths);
          } catch (err) {
            store.showToast(String(err), "error");
          }
          return;
        }

        let targetDir: string | null = null;
        for (const el of els) {
          const folderAttr = el.getAttribute("data-drop-folder");
          if (folderAttr && getPathCapabilities(folderAttr).write) {
            targetDir = folderAttr;
            break;
          }
          const paneAttr = el.getAttribute("data-drop-pane") as PaneId | null;
          if (paneAttr) {
            const tab = store.getActiveTab(paneAttr);
            if (isWritableDropDir(tab?.path)) {
              targetDir = tab.path;
            }
            break;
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
    const cancelDrag = () => {
      pendingDragRef.current = null;
      if (useAppStore.getState().dragState) {
        setDragState(null);
      }
    };

    const onMove = (e: PointerEvent) => {
      const pending = pendingDragRef.current;
      const currentDrag = useAppStore.getState().dragState;

      if ((pending || currentDrag) && e.buttons === 0) {
        cancelDrag();
        return;
      }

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
        if (paths.every((p) => extractUriScheme(p) === null)) {
          void startDrag({ item: paths, icon: "" }).catch(() => {});
        }
        return;
      }

      const badge = document.getElementById("swiftpane-drag-badge");
      if (badge) {
        badge.style.transform = `translate3d(${e.clientX + 14}px, ${e.clientY + 14}px, 0)`;
      }

      const els = document.elementsFromPoint(e.clientX, e.clientY);
      const dragKeys = currentDrag.paths.map((p) => normalizeFolderKey(p)).filter(Boolean);
      let hoverTargetPath: string | null = null;
      let hoverPane: PaneId | null = null;
      let hoverPinSection = false;
      let hoveredBlockedFolder = false;

      for (const el of els) {
        if (el.getAttribute("data-drop-pinned") === "true") {
          hoverPinSection = true;
          break;
        }
        const f = el.getAttribute("data-drop-folder");
        if (f) {
          const targetKey = normalizeFolderKey(f);
          const blocked =
            !getPathCapabilities(f).write ||
            dragKeys.some((srcKey) => {
              const sep = srcKey.includes("://") ? "/" : "\\";
              const srcPrefix = srcKey.endsWith(sep) ? srcKey : `${srcKey}${sep}`;
              return targetKey === srcKey || targetKey.startsWith(srcPrefix);
            });
          if (blocked) {
            hoveredBlockedFolder = true;
          } else if (!hoverTargetPath && !hoveredBlockedFolder) {
            hoverTargetPath = f;
          }
        }
        const p = el.getAttribute("data-drop-pane") as PaneId | null;
        if (p) {
          if (hoverTargetPath || !hoveredBlockedFolder) {
            hoverPane = p;
          }
          break;
        }
      }

      if (
        hoverTargetPath !== currentDrag.hoverTargetPath ||
        hoverPane !== currentDrag.hoverPane ||
        hoverPinSection !== currentDrag.hoverPinSection
      ) {
        setDragState({
          ...currentDrag,
          x: e.clientX,
          y: e.clientY,
          hoverTargetPath,
          hoverPane,
          hoverPinSection,
        });
      }
    };

    const onUp = async (e: PointerEvent) => {
      pendingDragRef.current = null;
      const currentDrag = useAppStore.getState().dragState;
      if (!currentDrag || !currentDrag.active) return;

      const store = useAppStore.getState();
      setDragState(null);
      if (currentDrag.handedOffToOs) return;

      if (currentDrag.hoverPinSection) {
        const entryByKey = new Map(
          store.paneRuntime[currentDrag.sourcePane].entries.map((item) => [
            normalizeFolderKey(item.path),
            item,
          ])
        );
        const dirPaths = currentDrag.paths.filter(
          (p) => entryByKey.get(normalizeFolderKey(p))?.isDir
        );
        pinFolderList(dirPaths);
        return;
      }

      let destDir = currentDrag.hoverTargetPath;
      if (!destDir && currentDrag.hoverPane) {
        const targetTab = store.getActiveTab(currentDrag.hoverPane);
        if (isWritableDropDir(targetTab?.path)) {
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
    window.addEventListener("pointercancel", cancelDrag);
    window.addEventListener("blur", cancelDrag);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", cancelDrag);
      window.removeEventListener("blur", cancelDrag);
    };
  }, [setDragState]);

  return { handleStartPointerDrag };
}
