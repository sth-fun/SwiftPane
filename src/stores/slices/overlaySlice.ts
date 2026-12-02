import { normalizeFolderKey } from "../../lib/folderPrefs";
import type { AppSlice, AppState } from "../types";

let toastSeq = 0;

export type OverlaySlice = Pick<
  AppState,
  | "previewTarget"
  | "contextMenu"
  | "renamingPath"
  | "typeAhead"
  | "dragState"
  | "overlayModalOpen"
  | "toastMessage"
  | "fsRevision"
  | "lastFsChangedPath"
  | "setPreviewTarget"
  | "setContextMenu"
  | "setRenamingPath"
  | "setTypeAhead"
  | "setDragState"
  | "setOverlayModalOpen"
  | "showToast"
  | "notifyFsChanged"
>;

export const createOverlaySlice: AppSlice<OverlaySlice> = (set, get) => ({
  previewTarget: null,
  contextMenu: null,
  renamingPath: null,
  typeAhead: null,
  dragState: null,
  overlayModalOpen: false,
  toastMessage: null,
  fsRevision: 0,
  lastFsChangedPath: null,

  setPreviewTarget: (previewTarget) => set({ previewTarget }),
  setContextMenu: (contextMenu) => set({ contextMenu }),
  setRenamingPath: (renamingPath) => set({ renamingPath }),
  setTypeAhead: (typeAhead) => set({ typeAhead }),
  setDragState: (dragState) => set({ dragState }),
  setOverlayModalOpen: (overlayModalOpen) => set({ overlayModalOpen }),
  showToast: (text, kind = "info") => {
    const id = ++toastSeq;
    set({ toastMessage: { id, text, kind } });
    window.setTimeout(() => {
      if (get().toastMessage?.id === id) {
        set({ toastMessage: null });
      }
    }, 3000);
  },
  notifyFsChanged: (changedPath = null) =>
    set((s) => ({
      fsRevision: s.fsRevision + 1,
      lastFsChangedPath: changedPath
        ? normalizeFolderKey(changedPath) || null
        : null,
    })),
});
