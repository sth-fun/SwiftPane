import { useCallback, useEffect, useRef } from "react";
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
import { getPathCapabilities } from "../lib/directoryProvider";
import { isVirtualPath } from "../lib/folderPrefs";
import { getParentPath } from "../lib/format";
import { getNextPane, isMultiPaneLayout } from "../lib/paneLayout";
import { api } from "../lib/tauri";
import {
  TYPE_AHEAD_TIMEOUT_MS,
  extractTypeAheadChar,
  findTypeAheadMatch,
  resolveNextTypeAhead,
} from "../lib/typeAhead";
import { useAppStore } from "../stores/useAppStore";
import {
  getPaneGridColumns,
  stepGridIndex,
  type GridNavKey,
} from "../components/views/fileList/gridMetrics";
import type { FileEntry, PaneId } from "../types";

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
  const typeAheadTimerRef = useRef<number | null>(null);
  const typeAheadContextRef = useRef<{
    paneId: PaneId;
    tabId: string;
    path: string;
  } | null>(null);

  const clearTypeAhead = useCallback(() => {
    if (typeAheadTimerRef.current !== null) {
      window.clearTimeout(typeAheadTimerRef.current);
      typeAheadTimerRef.current = null;
    }
    typeAheadContextRef.current = null;
    if (useAppStore.getState().typeAhead) {
      useAppStore.getState().setTypeAhead(null);
    }
  }, []);

  const armTypeAheadTimer = useCallback(() => {
    if (typeAheadTimerRef.current !== null) {
      window.clearTimeout(typeAheadTimerRef.current);
    }
    typeAheadTimerRef.current = window.setTimeout(() => {
      typeAheadTimerRef.current = null;
      typeAheadContextRef.current = null;
      if (useAppStore.getState().typeAhead) {
        useAppStore.getState().setTypeAhead(null);
      }
    }, TYPE_AHEAD_TIMEOUT_MS);
  }, []);

  useEffect(() => {
    if (modalOpen) {
      clearTypeAhead();
    }
    const unsubscribe = useAppStore.subscribe((state) => {
      if (!state.typeAhead) return;
      if (
        state.overlayModalOpen ||
        state.previewTarget ||
        state.contextMenu ||
        state.renamingPath ||
        state.activePane !== state.typeAhead.paneId
      ) {
        clearTypeAhead();
        return;
      }
      const ctx = typeAheadContextRef.current;
      if (ctx) {
        const activeTab = state.getActiveTab(state.typeAhead.paneId);
        if (activeTab.id !== ctx.tabId || activeTab.path !== ctx.path) {
          clearTypeAhead();
        }
      }
    });
    const onPointerOrBlur = () => clearTypeAhead();
    window.addEventListener("mousedown", onPointerOrBlur);
    window.addEventListener("blur", onPointerOrBlur);
    return () => {
      unsubscribe();
      window.removeEventListener("mousedown", onPointerOrBlur);
      window.removeEventListener("blur", onPointerOrBlur);
      clearTypeAhead();
    };
  }, [modalOpen, clearTypeAhead]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey) return;
      const store = useAppStore.getState();
      if (
        modalOpen ||
        store.overlayModalOpen ||
        store.previewTarget ||
        store.contextMenu ||
        store.renamingPath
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
        clearTypeAhead();
        store.toggleDualPane();
        return;
      }

      if (e.key === "Tab" && !e.ctrlKey && !e.altKey) {
        if (isMultiPaneLayout(store.paneLayout)) {
          e.preventDefault();
          clearTypeAhead();
          store.setActivePane(
            getNextPane(store.paneLayout, pane, e.shiftKey ? -1 : 1)
          );
        }
        return;
      }

      if (ctrlOnly && keyLower === "t") {
        e.preventDefault();
        clearTypeAhead();
        void store.openNewTab(pane);
        return;
      }

      if (ctrlOnly && keyLower === "w") {
        e.preventDefault();
        clearTypeAhead();
        store.closeTab(pane, tab.id);
        return;
      }

      if (e.ctrlKey && e.shiftKey && !e.altKey && keyLower === "t") {
        e.preventDefault();
        clearTypeAhead();
        void store.reopenClosedTab(pane);
        return;
      }

      if (e.ctrlKey && !e.altKey && e.key === "Tab") {
        e.preventDefault();
        clearTypeAhead();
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
        clearTypeAhead();
        onFocusAddress();
        return;
      }

      if (ctrlOnly && keyLower === "f") {
        e.preventDefault();
        clearTypeAhead();
        onFocusFilter();
        return;
      }

      if (e.altKey && !e.ctrlKey && e.key === "ArrowLeft") {
        e.preventDefault();
        clearTypeAhead();
        void store.goBack(pane);
        return;
      }
      if (e.altKey && !e.ctrlKey && e.key === "ArrowRight") {
        e.preventDefault();
        clearTypeAhead();
        void store.goForward(pane);
        return;
      }
      if (e.altKey && !e.ctrlKey && e.key === "ArrowUp") {
        e.preventDefault();
        clearTypeAhead();
        const p = getParentPath(tab.path);
        if (p) void store.navigatePane(pane, p, true);
        return;
      }

      if (ctrlOnly && keyLower === "r") {
        e.preventDefault();
        clearTypeAhead();
        onRefreshPane();
        return;
      }

      if (isVirtual) return;
      const cwdCaps = getPathCapabilities(tab.path);

      if (e.altKey && !e.ctrlKey && !e.shiftKey && e.key === "Enter") {
        e.preventDefault();
        clearTypeAhead();
        const targets =
          runtime.selectedPaths.length > 0 ? runtime.selectedPaths : [tab.path];
        if (!getPathCapabilities(targets[0]).properties) return;
        void api
          .showProperties(targets)
          .then(refreshBothPanes)
          .catch((err) => store.showToast(String(err), "error"));
        return;
      }

      if (e.ctrlKey && e.shiftKey && !e.altKey) {
        if (e.code === "Digit1") {
          e.preventDefault();
          clearTypeAhead();
          store.setTabViewMode(pane, "details");
          return;
        }
        if (e.code === "Digit2") {
          e.preventDefault();
          clearTypeAhead();
          store.setTabViewMode(pane, "grid-medium");
          return;
        }
        if (e.code === "Digit3") {
          e.preventDefault();
          clearTypeAhead();
          store.setTabViewMode(pane, "grid-large");
          return;
        }
        if (keyLower === "c") {
          e.preventDefault();
          clearTypeAhead();
          const targets =
            runtime.selectedPaths.length > 0 ? runtime.selectedPaths : [tab.path];
          void copyPathsToClipboard(targets);
          return;
        }
        if (keyLower === "n") {
          if (!cwdCaps.write) return;
          e.preventDefault();
          clearTypeAhead();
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
        clearTypeAhead();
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
          clearTypeAhead();
          void setClipboardFiles(runtime.selectedPaths, false);
        }
        return;
      }

      if (ctrlOnly && keyLower === "x") {
        if (runtime.selectedPaths.length > 0) {
          const caps = getPathCapabilities(runtime.selectedPaths[0]);
          if (!caps.delete && !caps.trash) return;
          e.preventDefault();
          clearTypeAhead();
          void setClipboardFiles(runtime.selectedPaths, true);
        }
        return;
      }

      if (ctrlOnly && keyLower === "v") {
        if (!cwdCaps.write) return;
        e.preventDefault();
        clearTypeAhead();
        void performPaste(tab.path);
        return;
      }

      if (e.key === "F5" && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        clearTypeAhead();
        void transferToOtherPane(pane, "copy");
        return;
      }
      if (e.key === "F6" && !e.ctrlKey && !e.altKey) {
        if (runtime.selectedPaths.length > 0) {
          const caps = getPathCapabilities(runtime.selectedPaths[0]);
          if (!caps.delete && !caps.trash) return;
        }
        e.preventDefault();
        clearTypeAhead();
        void transferToOtherPane(pane, "move");
        return;
      }

      if (e.key === "F2" && !e.ctrlKey && !e.altKey) {
        if (runtime.selectedPaths.length === 1) {
          if (!getPathCapabilities(runtime.selectedPaths[0]).rename) return;
          e.preventDefault();
          clearTypeAhead();
          store.setRenamingPath({ paneId: pane, path: runtime.selectedPaths[0] });
        }
        return;
      }

      if (e.key === "Delete" && !e.ctrlKey && !e.altKey) {
        if (runtime.selectedPaths.length > 0) {
          const caps = getPathCapabilities(runtime.selectedPaths[0]);
          if (e.shiftKey ? !caps.delete : !caps.delete && !caps.trash) return;
          e.preventDefault();
          clearTypeAhead();
          if (e.shiftKey) {
            onRequestPermanentDelete(runtime.selectedPaths);
          } else {
            void deleteSelectedPaths(runtime.selectedPaths, false);
          }
        }
        return;
      }

      const interactiveTarget = isInteractiveControl(e.target);
      const activeTypeAhead =
        store.typeAhead?.paneId === pane ? store.typeAhead : null;

      if (activeTypeAhead && !interactiveTarget && !e.ctrlKey && !e.altKey) {
        if (e.key === "Escape") {
          e.preventDefault();
          clearTypeAhead();
          return;
        }

        if (e.key === "Backspace") {
          e.preventDefault();
          if (activeTypeAhead.query.length <= 1) {
            clearTypeAhead();
            return;
          }
          const nextQuery = activeTypeAhead.query.slice(0, -1);
          const hit = findTypeAheadMatch(
            getSorted(),
            nextQuery,
            runtime.focusedPath,
            false
          );
          typeAheadContextRef.current = {
            paneId: pane,
            tabId: tab.id,
            path: tab.path,
          };
          store.setTypeAhead({
            paneId: pane,
            query: nextQuery,
            matched: Boolean(hit),
          });
          armTypeAheadTimer();
          if (hit) {
            store.setSelection(pane, [hit.path], hit.path, hit.path);
          }
          return;
        }

        if (e.key === " " || (e.key === "Process" && e.code === "Space")) {
          e.preventDefault();
          const res = resolveNextTypeAhead(
            getSorted(),
            activeTypeAhead.query,
            " ",
            runtime.focusedPath
          );
          typeAheadContextRef.current = {
            paneId: pane,
            tabId: tab.id,
            path: tab.path,
          };
          store.setTypeAhead({
            paneId: pane,
            query: res.query,
            matched: Boolean(res.match),
          });
          armTypeAheadTimer();
          if (res.match) {
            store.setSelection(pane, [res.match.path], res.match.path, res.match.path);
          }
          return;
        }
      }

      if (e.key === " " && !e.ctrlKey && !e.altKey) {
        if (interactiveTarget) return;
        const sorted = getSorted();
        const activePath = runtime.focusedPath ?? runtime.selectedPaths[0];
        const target = sorted.find((x) => x.path === activePath);
        if (target && !target.isDir) {
          e.preventDefault();
          clearTypeAhead();
          store.setPreviewTarget({ paneId: pane, entry: target });
        }
        return;
      }

      if (e.key === "Backspace" && !e.ctrlKey && !e.altKey) {
        if (interactiveTarget) return;
        e.preventDefault();
        clearTypeAhead();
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
          clearTypeAhead();
          if (target.isDir) {
            void store.navigatePane(pane, target.path, true);
          } else if (!getPathCapabilities(target.path).openExternal) {
            store.setPreviewTarget({ paneId: pane, entry: target });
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
        clearTypeAhead();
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
        return;
      }

      if (!interactiveTarget) {
        const ch = extractTypeAheadChar(e, false);
        if (ch !== null) {
          const sorted = getSorted();
          if (sorted.length === 0) return;
          e.preventDefault();
          const res = resolveNextTypeAhead(
            sorted,
            activeTypeAhead?.query ?? "",
            ch,
            runtime.focusedPath
          );
          typeAheadContextRef.current = {
            paneId: pane,
            tabId: tab.id,
            path: tab.path,
          };
          store.setTypeAhead({
            paneId: pane,
            query: res.query,
            matched: Boolean(res.match),
          });
          armTypeAheadTimer();
          if (res.match) {
            store.setSelection(pane, [res.match.path], res.match.path, res.match.path);
          }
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
    clearTypeAhead,
    armTypeAheadTimer,
  ]);
}
