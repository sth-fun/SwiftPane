import { useEffect } from "react";
import { getDictionary } from "../i18n";
import {
  copyPathsToClipboard,
  deleteSelectedPaths,
  performPaste,
  refreshBothPanes,
  setClipboardFiles,
  sortAndFilterEntries,
  transferToOtherPane,
} from "../lib/fileActions";
import { isVirtualPath } from "../lib/folderPrefs";
import { getParentPath } from "../lib/format";
import { getNextPane, isMultiPaneLayout } from "../lib/paneLayout";
import { api } from "../lib/tauri";
import { useAppStore } from "../stores/useAppStore";
import {
  getPaneGridColumns,
  stepGridIndex,
  type GridNavKey,
} from "../components/views/fileList/gridMetrics";
import type { FileEntry } from "../types";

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

function isInteractiveControl(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return Boolean(
    el.closest('button, a[href], [role="button"], [role="menuitem"], [role="tab"]')
  );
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
      if (e.defaultPrevented || e.metaKey) return;
      const store = useAppStore.getState();
      if (
        modalOpen ||
        store.overlayModalOpen ||
        store.previewTarget ||
        store.contextMenu
      ) {
        return;
      }
      if (isTypingTarget(e.target)) return;

      const pane = store.activePane;
      const tab = store.getActiveTab(pane);
      const runtime = store.paneRuntime[pane];
      const isVirtual = isVirtualPath(tab.path);
      const keyLower = e.key.toLowerCase();
      const ctrlOnly = e.ctrlKey && !e.altKey && !e.shiftKey;

      if (e.key === "F3" || (ctrlOnly && e.key === "\\")) {
        e.preventDefault();
        store.toggleDualPane();
        return;
      }

      if (e.key === "Tab" && !e.ctrlKey && !e.altKey) {
        if (isMultiPaneLayout(store.paneLayout)) {
          e.preventDefault();
          store.setActivePane(
            getNextPane(store.paneLayout, pane, e.shiftKey ? -1 : 1)
          );
        }
        return;
      }

      if (ctrlOnly && keyLower === "t") {
        e.preventDefault();
        void store.openNewTab(pane);
        return;
      }

      if (ctrlOnly && keyLower === "w") {
        e.preventDefault();
        store.closeTab(pane, tab.id);
        return;
      }

      if (e.ctrlKey && e.shiftKey && !e.altKey && keyLower === "t") {
        e.preventDefault();
        void store.reopenClosedTab(pane);
        return;
      }

      if (e.ctrlKey && !e.altKey && e.key === "Tab") {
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

      if ((ctrlOnly && keyLower === "l") || (e.altKey && !e.ctrlKey && keyLower === "d")) {
        e.preventDefault();
        onFocusAddress();
        return;
      }

      if (ctrlOnly && keyLower === "f") {
        e.preventDefault();
        onFocusFilter();
        return;
      }

      if (e.altKey && !e.ctrlKey && e.key === "ArrowLeft") {
        e.preventDefault();
        void store.goBack(pane);
        return;
      }
      if (e.altKey && !e.ctrlKey && e.key === "ArrowRight") {
        e.preventDefault();
        void store.goForward(pane);
        return;
      }
      if (e.altKey && !e.ctrlKey && e.key === "ArrowUp") {
        e.preventDefault();
        const p = getParentPath(tab.path);
        if (p) void store.navigatePane(pane, p, true);
        return;
      }

      if (ctrlOnly && keyLower === "r") {
        e.preventDefault();
        onRefreshPane();
        return;
      }

      if (isVirtual) return;

      if (e.altKey && !e.ctrlKey && !e.shiftKey && e.key === "Enter") {
        e.preventDefault();
        const targets =
          runtime.selectedPaths.length > 0 ? runtime.selectedPaths : [tab.path];
        void api
          .showProperties(targets)
          .then(refreshBothPanes)
          .catch((err) => store.showToast(String(err), "error"));
        return;
      }

      if (e.ctrlKey && e.shiftKey && !e.altKey) {
        if (e.code === "Digit1") {
          e.preventDefault();
          store.setTabViewMode(pane, "details");
          return;
        }
        if (e.code === "Digit2") {
          e.preventDefault();
          store.setTabViewMode(pane, "grid-medium");
          return;
        }
        if (e.code === "Digit3") {
          e.preventDefault();
          store.setTabViewMode(pane, "grid-large");
          return;
        }
        if (keyLower === "c") {
          e.preventDefault();
          const targets =
            runtime.selectedPaths.length > 0 ? runtime.selectedPaths : [tab.path];
          void copyPathsToClipboard(targets);
          return;
        }
        if (keyLower === "n") {
          e.preventDefault();
          onOpenNewFolder();
          return;
        }
      }

      let cachedSorted: FileEntry[] | null = null;
      const getSorted = (): FileEntry[] => {
        if (!cachedSorted) {
          cachedSorted = sortAndFilterEntries(
            runtime.entries,
            tab.filter,
            tab.sortField,
            tab.sortDirection,
            store.foldersFirst,
            getDictionary(store.locale),
            store.locale
          );
        }
        return cachedSorted;
      };

      if (ctrlOnly && keyLower === "a") {
        e.preventDefault();
        const sorted = getSorted();
        const validFocused =
          runtime.focusedPath && sorted.some((x) => x.path === runtime.focusedPath)
            ? runtime.focusedPath
            : sorted[0]?.path ?? null;
        store.setSelection(
          pane,
          sorted.map((x) => x.path),
          validFocused,
          sorted[0]?.path ?? null
        );
        return;
      }

      if (ctrlOnly && keyLower === "c") {
        if (runtime.selectedPaths.length > 0) {
          e.preventDefault();
          void setClipboardFiles(runtime.selectedPaths, false);
        }
        return;
      }

      if (ctrlOnly && keyLower === "x") {
        if (runtime.selectedPaths.length > 0) {
          e.preventDefault();
          void setClipboardFiles(runtime.selectedPaths, true);
        }
        return;
      }

      if (ctrlOnly && keyLower === "v") {
        e.preventDefault();
        void performPaste(tab.path);
        return;
      }

      if (e.key === "F5" && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        void transferToOtherPane(pane, "copy");
        return;
      }
      if (e.key === "F6" && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        void transferToOtherPane(pane, "move");
        return;
      }

      if (e.key === "F2" && !e.ctrlKey && !e.altKey) {
        if (runtime.selectedPaths.length === 1) {
          e.preventDefault();
          store.setRenamingPath({ paneId: pane, path: runtime.selectedPaths[0] });
        }
        return;
      }

      if (e.key === "Delete" && !e.ctrlKey && !e.altKey) {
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

      const interactiveTarget = isInteractiveControl(e.target);

      if (e.key === " " && !e.ctrlKey && !e.altKey) {
        if (interactiveTarget) return;
        const sorted = getSorted();
        const activePath = runtime.focusedPath ?? runtime.selectedPaths[0];
        const target = sorted.find((x) => x.path === activePath);
        if (target && !target.isDir) {
          e.preventDefault();
          store.setPreviewTarget({ paneId: pane, entry: target });
        }
        return;
      }

      if (e.key === "Backspace" && !e.ctrlKey && !e.altKey) {
        if (interactiveTarget) return;
        e.preventDefault();
        const p = getParentPath(tab.path);
        if (p) void store.navigatePane(pane, p, true);
        return;
      }

      if (e.key === "Enter" && !e.ctrlKey && !e.altKey) {
        if (interactiveTarget) return;
        const sorted = getSorted();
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

      const isGridMode = tab.viewMode !== "details";
      const isNavKey =
        e.key === "ArrowDown" ||
        e.key === "ArrowUp" ||
        e.key === "Home" ||
        e.key === "End" ||
        (isGridMode && (e.key === "ArrowLeft" || e.key === "ArrowRight"));

      if (isNavKey && !e.ctrlKey && !e.altKey) {
        if (interactiveTarget) return;
        const sorted = getSorted();
        if (sorted.length === 0) return;
        e.preventDefault();
        const curIdx = sorted.findIndex((x) => x.path === runtime.focusedPath);
        const cols = isGridMode ? getPaneGridColumns(pane) : 1;
        const nextIdx = stepGridIndex(
          curIdx,
          e.key as GridNavKey,
          sorted.length,
          cols
        );
        if (nextIdx < 0) return;
        const nextEntry = sorted[nextIdx];
        if (e.shiftKey && runtime.anchorPath) {
          const aIdx = sorted.findIndex((x) => x.path === runtime.anchorPath);
          if (aIdx >= 0) {
            const [lo, hi] = aIdx < nextIdx ? [aIdx, nextIdx] : [nextIdx, aIdx];
            store.setSelection(
              pane,
              sorted.slice(lo, hi + 1).map((x) => x.path),
              nextEntry.path,
              runtime.anchorPath
            );
            return;
          }
        }
        store.setSelection(pane, [nextEntry.path], nextEntry.path, nextEntry.path);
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
