export const SPLIT_MIN_RATIO = 0.22;
export const SPLIT_MAX_RATIO = 0.78;
export const SPLIT_CENTER_RATIO = 0.5;
export const SPLIT_SNAP_ENTER_PX = 12;
export const SPLIT_SNAP_EXIT_PX = 16;

export interface SplitSnapInput {
  clientX: number;
  containerLeft: number;
  containerWidth: number;
  wasSnapped: boolean;
  disableSnap?: boolean;
}

export interface SplitSnapResult {
  ratio: number;
  snapped: boolean;
}

/**
 * Computes the clamped split ratio for a drag pointer position, applying a
 * pixel-distance magnetic snap around 50% with enter/exit hysteresis to avoid
 * boundary jitter. Holding Alt (`disableSnap`) bypasses snapping for fine adjustment.
 */
export function computeSplitRatio({
  clientX,
  containerLeft,
  containerWidth,
  wasSnapped,
  disableSnap = false,
}: SplitSnapInput): SplitSnapResult {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) {
    return { ratio: SPLIT_CENTER_RATIO, snapped: false };
  }

  const offsetX = clientX - containerLeft;
  const centerX = containerWidth * SPLIT_CENTER_RATIO;
  const distPx = Math.abs(offsetX - centerX);

  if (!disableSnap) {
    const threshold = wasSnapped ? SPLIT_SNAP_EXIT_PX : SPLIT_SNAP_ENTER_PX;
    if (distPx <= threshold) {
      return { ratio: SPLIT_CENTER_RATIO, snapped: true };
    }
  }

  const rawRatio = offsetX / containerWidth;
  return {
    ratio: Math.max(SPLIT_MIN_RATIO, Math.min(SPLIT_MAX_RATIO, rawRatio)),
    snapped: false,
  };
}
