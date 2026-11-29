import { useEffect } from "react";
import {
  deleteSelectedPaths,
  performPaste,
  sortAndFilterEntries,
  transferToOtherPane,
} from "../lib/fileActions";
import { getParentPath } from "../lib/format";
import { api } from "../lib/tauri";
import { useAppStore } from "../stores/useAppStore";
import { VIRTUAL_HOME, VIRTUAL_RECYCLE_BIN } from "../types";

interface UseKeyboardShortcutsOptions {
  modalOpen: boolean;
  onFocusAddress: () => void;
  onFocusFilter: () => void;
  onRefreshPane: () => void;
  onOpenNewFolder: () => void;
  onRequestPermanentDelete: (paths: string[]) => void;
}

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

export function useKeyboardShortcuts({
  modalOpen,
  onFocusAddress,
  onFocusFilter,
  onRefreshPane,
  onOpenNewFolder,
  onRequestPermanentDelete,
}: UseKeyboardShortcutsOptions) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const store = useAppStore.getState();
      if (modalOpen || store.previewTarget) return;
      if (isTypingTarget(e.target)) return;

      const pane = store.activePane;
      const tab = store.getActiveTab(pane);
      const runtime = store.paneRuntime[pane];
      const isVirtual =
        tab.path === VIRTUAL_HOME || tab.path === VIRTUAL_RECYCLE_BIN;

      if (e.key === "F3" || (e.ctrlKey && e.key === "\\")) {
        e.preventDefault();
        store.toggleDualPane();
        return;
      }

      if (e.key === "Tab" && !e.ctrlKey && !e.altKey) {
        if (store.isDualPane) {
          e.preventDefault();
          store.setActivePane(pane === "left" ? "right" : "left");
        }
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        void store.openNewTab(pane);
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === "w") {
        e.preventDefault();
        store.closeTab(pane, tab.id);
        return;
      }

      if (e.ctrlKey && e.key === "Tab") {
        e.preventDefault();
        const tabsList = store.tabs[pane];
        if (tabsList.length > 1) {
          const curIdx = tabsList.findIndex((tb) => tb.id === tab.id);
          const nextIdx =
            (curIdx + (e.shiftKey ? -1 : 1) + tabsList.length) % tabsList.length;
          void store.switchTab(pane, tabsList[nextIdx].id);
        }
        return;
      }

      if (
        (e.ctrlKey && e.key.toLowerCase() === "l") ||
        (e.altKey && e.key.toLowerCase() === "d")
      ) {
        e.preventDefault();
        onFocusAddress();
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        onFocusFilter();
        return;
      }

      if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        void store.goBack(pane);
        return;
      }
      if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        void store.goForward(pane);
        return;
      }
      if (e.altKey && e.key === "ArrowUp") {
        e.preventDefault();
        const p = getParentPath(tab.path);
        if (p) void store.navigatePane(pane, p, true);
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === "r") {
        e.preventDefault();
        onRefreshPane();
        return;
      }

      if (isVirtual) return;

      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        onOpenNewFolder();
        return;
      }

      const sorted = sortAndFilterEntries(
        runtime.entries,
        tab.filter,
        tab.sortField,
        tab.sortDirection,
        store.foldersFirst
      );

      if (e.ctrlKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        store.setSelection(
          pane,
          sorted.map((x) => x.path),
          runtime.focusedPath ?? sorted[0]?.path ?? null,
          sorted[0]?.path ?? null
        );
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === "c") {
        if (runtime.selectedPaths.length > 0) {
          e.preventDefault();
          void api.clipboardSetFiles(runtime.selectedPaths, false);
          store.showToast(`Copied ${runtime.selectedPaths.length} item(s)`);
        }
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === "x") {
        if (runtime.selectedPaths.length > 0) {
          e.preventDefault();
          void api.clipboardSetFiles(runtime.selectedPaths, true);
          store.showToast(`Cut ${runtime.selectedPaths.length} item(s)`);
        }
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === "v") {
        e.preventDefault();
        void performPaste(tab.path);
        return;
      }

      if (e.key === "F5" && !e.ctrlKey) {
        e.preventDefault();
        void transferToOtherPane(pane, "copy");
        return;
      }
      if (e.key === "F6") {
        e.preventDefault();
        void transferToOtherPane(pane, "move");
        return;
      }

      if (e.key === "F2") {
        if (runtime.selectedPaths.length === 1) {
          e.preventDefault();
          store.setRenamingPath({ paneId: pane, path: runtime.selectedPaths[0] });
        }
        return;
      }

      if (e.key === "Delete") {
        if (runtime.selectedPaths.length > 0) {
          e.preventDefault();
          if (e.shiftKey) {
            onRequestPermanentDelete(runtime.selectedPaths);
          } else {
            void deleteSelectedPaths(runtime.selectedPaths, false);
          }
        }
        return;
      }

      if (e.key === " ") {
        const activePath = runtime.focusedPath ?? runtime.selectedPaths[0];
        const target = sorted.find((x) => x.path === activePath);
        if (target && !target.isDir) {
          e.preventDefault();
          store.setPreviewTarget({ paneId: pane, entry: target });
        }
        return;
      }

      if (e.key === "Backspace") {
        e.preventDefault();
        const p = getParentPath(tab.path);
        if (p) void store.navigatePane(pane, p, true);
        return;
      }

      if (e.key === "Enter") {
        const activePath = runtime.focusedPath ?? runtime.selectedPaths[0];
        const target = sorted.find((x) => x.path === activePath);
        if (target) {
          e.preventDefault();
          if (target.isDir) {
            void store.navigatePane(pane, target.path, true);
          } else {
            void api
              .openItem(target.path)
              .catch((err) => store.showToast(String(err), "error"));
          }
        }
        return;
      }

      if (
        e.key === "ArrowDown" ||
        e.key === "ArrowUp" ||
        e.key === "Home" ||
        e.key === "End"
      ) {
        if (sorted.length === 0) return;
        e.preventDefault();
        const curIdx = sorted.findIndex((x) => x.path === runtime.focusedPath);
        let nextIdx = 0;
        if (e.key === "ArrowDown") {
          nextIdx = curIdx < 0 ? 0 : Math.min(sorted.length - 1, curIdx + 1);
        } else if (e.key === "ArrowUp") {
          nextIdx = curIdx < 0 ? 0 : Math.max(0, curIdx - 1);
        } else if (e.key === "End") {
          nextIdx = sorted.length - 1;
        }
        const nextEntry = sorted[nextIdx];
        if (e.shiftKey && runtime.anchorPath) {
          const aIdx = sorted.findIndex((x) => x.path === runtime.anchorPath);
          const [lo, hi] = aIdx < nextIdx ? [aIdx, nextIdx] : [nextIdx, aIdx];
          store.setSelection(
            pane,
            sorted.slice(Math.max(0, lo), hi + 1).map((x) => x.path),
            nextEntry.path,
            runtime.anchorPath
          );
        } else {
          store.setSelection(pane, [nextEntry.path], nextEntry.path, nextEntry.path);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    modalOpen,
    onFocusAddress,
    onFocusFilter,
    onRefreshPane,
    onOpenNewFolder,
    onRequestPermanentDelete,
  ]);
}
