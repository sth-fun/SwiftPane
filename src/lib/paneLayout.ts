import { ALL_PANE_IDS, type PaneId, type PaneLayout } from "../types";

export const PANE_LAYOUTS: readonly PaneLayout[] = [
  "single",
  "dual-horizontal",
  "dual-vertical",
  "grid",
];

const VISIBLE_PANES_BY_LAYOUT: Record<PaneLayout, readonly PaneId[]> = {
  single: ["left"],
  "dual-horizontal": ["left", "right"],
  "dual-vertical": ["left", "right"],
  grid: ALL_PANE_IDS,
};

export function getVisiblePanes(layout: PaneLayout): readonly PaneId[] {
  return VISIBLE_PANES_BY_LAYOUT[layout];
}

export function isMultiPaneLayout(layout: PaneLayout): boolean {
  return layout !== "single";
}

export function getNextPane(
  layout: PaneLayout,
  current: PaneId,
  delta: 1 | -1 = 1
): PaneId {
  const visible = getVisiblePanes(layout);
  const idx = visible.indexOf(current);
  if (idx < 0) return visible[0];
  return visible[(idx + delta + visible.length) % visible.length];
}

export function getTransferTargetPane(
  layout: PaneLayout,
  source: PaneId,
  isBrowsable: (pane: PaneId) => boolean
): PaneId | null {
  if (!isMultiPaneLayout(layout)) return null;
  const visible = getVisiblePanes(layout);
  const sourceIdx = visible.indexOf(source);
  if (sourceIdx < 0) return visible[0] ?? null;

  for (let offset = 1; offset < visible.length; offset++) {
    const candidate = visible[(sourceIdx + offset) % visible.length];
    if (isBrowsable(candidate)) {
      return candidate;
    }
  }
  return getNextPane(layout, source, 1);
}

export function getOpenInOtherTarget(
  layout: PaneLayout,
  source: PaneId
): { nextLayout: PaneLayout; targetPane: PaneId } {
  if (layout === "single") {
    return { nextLayout: "dual-horizontal", targetPane: "right" };
  }
  return { nextLayout: layout, targetPane: getNextPane(layout, source, 1) };
}
