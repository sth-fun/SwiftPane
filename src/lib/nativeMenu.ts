import { api } from "./tauri";
import { useAppStore } from "../stores/useAppStore";

function openNativeMenuAtScreen(
  paths: string[],
  sx: number,
  sy: number,
  onAfter?: () => void | Promise<void>
): void {
  if (paths.length === 0) return;
  void api
    .showNativeContextMenu(paths, sx, sy)
    .then(() => onAfter?.())
    .catch((err) => useAppStore.getState().showToast(String(err), "error"));
}

export function openNativeMenuFromClient(
  paths: string[],
  clientX: number,
  clientY: number,
  onAfter?: () => void | Promise<void>
): void {
  const sx = Math.round((clientX + window.screenX) * window.devicePixelRatio);
  const sy = Math.round((clientY + window.screenY) * window.devicePixelRatio);
  openNativeMenuAtScreen(paths, sx, sy, onAfter);
}

export function openNativeMenuFromEvent(
  paths: string[],
  e: { screenX: number; screenY: number },
  onAfter?: () => void | Promise<void>
): void {
  const sx = Math.round(e.screenX * window.devicePixelRatio);
  const sy = Math.round(e.screenY * window.devicePixelRatio);
  openNativeMenuAtScreen(paths, sx, sy, onAfter);
}
