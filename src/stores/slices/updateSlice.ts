import { api } from "../../lib/tauri";
import type { UpdateProgress, UpdateStatus } from "../../types";
import type { AppSlice, AppState } from "../types";

export type UpdateSlice = Pick<
  AppState,
  | "updateStatus"
  | "updateInfo"
  | "updateProgress"
  | "updateError"
  | "checkForUpdates"
  | "setUpdateProgress"
  | "installUpdate"
>;

function isActiveInstallStatus(status: UpdateStatus): boolean {
  return (
    status === "downloading" ||
    status === "verifying" ||
    status === "installing" ||
    status === "restarting"
  );
}

function formatErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export const createUpdateSlice: AppSlice<UpdateSlice> = (set, get) => ({
  updateStatus: "idle",
  updateInfo: null,
  updateProgress: null,
  updateError: null,

  checkForUpdates: async (options) => {
    const silent = options?.silent ?? false;
    const status = get().updateStatus;
    if (status === "checking" || isActiveInstallStatus(status)) {
      return;
    }
    if (!silent) {
      set({ updateStatus: "checking", updateError: null });
    }
    try {
      const result = await api.checkForUpdate();
      if (isActiveInstallStatus(get().updateStatus)) {
        return;
      }
      set({
        updateInfo: result,
        updateStatus: result.updateAvailable ? "available" : "up-to-date",
        updateProgress: null,
        updateError: null,
      });
    } catch (err) {
      if (!silent) {
        set({
          updateStatus: "error",
          updateError: formatErrorMessage(err),
        });
      }
    }
  },

  setUpdateProgress: (progress: UpdateProgress) =>
    set({
      updateProgress: progress,
      updateStatus: progress.stage,
    }),

  installUpdate: async () => {
    const state = get();
    const info = state.updateInfo;
    if (
      !info ||
      !info.updateAvailable ||
      !info.canSelfUpdate ||
      isActiveInstallStatus(state.updateStatus)
    ) {
      return;
    }

    set({
      updateStatus: "downloading",
      updateError: null,
      updateProgress: {
        stage: "downloading",
        downloadedBytes: 0,
        totalBytes: info.assetSize,
        percent: 0,
      },
    });

    try {
      await api.downloadAndInstallUpdate(
        info.downloadUrl,
        info.sha256,
        info.assetSize
      );
    } catch (err) {
      const msg = formatErrorMessage(err);
      set({
        updateStatus: "available",
        updateProgress: null,
        updateError: msg,
      });
      get().showToast(msg, "error");
    }
  },
});
