import { useEffect, useRef } from "react";
import type { FileEntry, PaneId, ViewMode } from "../../../types";
import { getMarqueeGridIndices, type GridLayoutMetrics } from "./gridMetrics";

interface UseFileListMarqueeOptions {
  paneId: PaneId;
  scrollParentRef: React.RefObject<HTMLDivElement | null>;
  headerRowRef: React.RefObject<HTMLDivElement | null>;
  sortedEntries: FileEntry[];
  rowHeight: number;
  viewMode: ViewMode;
  gridLayout: GridLayoutMetrics | null;
  isRenamingThisPane: boolean;
  selectedPaths: string[];
  setActivePane: (pane: PaneId) => void;
  setSelection: (
    pane: PaneId,
    selectedPaths: string[],
    focusedPath?: string | null,
    anchorPath?: string | null
  ) => void;
}

export function useFileListMarquee({
  paneId,
  scrollParentRef,
  headerRowRef,
  sortedEntries,
  rowHeight,
  viewMode,
  gridLayout,
  isRenamingThisPane,
  selectedPaths,
  setActivePane,
  setSelection,
}: UseFileListMarqueeOptions) {
  const marqueeRef = useRef<HTMLDivElement | null>(null);
  const marqueeCleanupRef = useRef<(() => void) | null>(null);
  const suppressNextClickRef = useRef(false);
  const sortedEntriesRef = useRef(sortedEntries);
  sortedEntriesRef.current = sortedEntries;

  useEffect(() => {
    return () => {
      marqueeCleanupRef.current?.();
    };
  }, []);

  const startMarquee = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || isRenamingThisPane || sortedEntriesRef.current.length === 0) {
      return;
    }
    const el = scrollParentRef.current;
    if (!el) return;
    const target = e.target as HTMLElement | null;
    if (
      (headerRowRef.current && target && headerRowRef.current.contains(target)) ||
      target?.closest("input, button")
    ) {
      return;
    }

    const rect = el.getBoundingClientRect();
    // Ignore pointer downs on native scrollbars
    if (
      e.clientX >= rect.left + el.clientWidth ||
      e.clientY >= rect.top + el.clientHeight
    ) {
      return;
    }

    marqueeCleanupRef.current?.();

    const HEADER_HEIGHT = viewMode === "details" ? 30 : 0;
    const activeGrid = gridLayout;
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startContentX = e.clientX - rect.left + el.scrollLeft;
    const startContentY = Math.max(
      HEADER_HEIGHT,
      e.clientY - rect.top + el.scrollTop
    );
    const initialSelection = [...selectedPaths];
    const isCtrl = e.ctrlKey || e.metaKey;
    const isShift = e.shiftKey;

    let currClientX = e.clientX;
    let currClientY = e.clientY;
    let dragging = false;
    let rafId: number | null = null;
    let lastRangeKey = "";

    const prevUserSelect = document.body.style.userSelect;

    const updateMarquee = (): boolean => {
      const boxRect = el.getBoundingClientRect();
      let didAutoScroll = false;

      const topEdge = boxRect.top + HEADER_HEIGHT + 28;
      const bottomEdge = boxRect.bottom - 28;
      if (currClientY < topEdge && el.scrollTop > 0) {
        const speed = Math.min(18, Math.max(4, Math.ceil((topEdge - currClientY) / 4)));
        el.scrollTop = Math.max(0, el.scrollTop - speed);
        didAutoScroll = true;
      } else if (currClientY > bottomEdge) {
        const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
        if (el.scrollTop < maxScrollTop) {
          const speed = Math.min(18, Math.max(4, Math.ceil((currClientY - bottomEdge) / 4)));
          el.scrollTop = Math.min(maxScrollTop, el.scrollTop + speed);
          didAutoScroll = true;
        }
      }

      const currContentX = Math.max(
        0,
        Math.min(el.scrollWidth, currClientX - boxRect.left + el.scrollLeft)
      );
      const currContentY = Math.max(
        HEADER_HEIGHT,
        Math.min(el.scrollHeight, currClientY - boxRect.top + el.scrollTop)
      );

      const left = Math.min(startContentX, currContentX);
      const top = Math.max(HEADER_HEIGHT, Math.min(startContentY, currContentY));
      const right = Math.max(startContentX, currContentX);
      const bottom = Math.max(startContentY, currContentY);

      const boxEl = marqueeRef.current;
      if (boxEl) {
        boxEl.style.display = "block";
        boxEl.style.transform = `translate3d(${left}px, ${top}px, 0)`;
        boxEl.style.width = `${right - left}px`;
        boxEl.style.height = `${bottom - top}px`;
      }

      const entries = sortedEntriesRef.current;
      let hitIndices: number[] = [];
      let rangeKey = "empty";
      if (activeGrid) {
        hitIndices = getMarqueeGridIndices(
          { left, top, right, bottom },
          entries.length,
          activeGrid
        );
        rangeKey = hitIndices.length > 0 ? hitIndices.join(",") : "empty";
      } else {
        const rowTop = top - HEADER_HEIGHT;
        const rowBottom = bottom - HEADER_HEIGHT;
        let firstIdx = -1;
        let lastIdx = -2;
        if (rowBottom > rowTop && rowBottom > 0) {
          firstIdx = Math.max(0, Math.floor(rowTop / rowHeight));
          lastIdx = Math.min(
            entries.length - 1,
            Math.floor((rowBottom - 0.5) / rowHeight)
          );
        }
        if (firstIdx <= lastIdx) {
          rangeKey = `${firstIdx}:${lastIdx}`;
          for (let idx = firstIdx; idx <= lastIdx; idx++) {
            hitIndices.push(idx);
          }
        }
      }

      if (rangeKey !== lastRangeKey) {
        lastRangeKey = rangeKey;
        const intersected = hitIndices.map((idx) => entries[idx].path);

        let nextPaths: string[];
        if (isCtrl) {
          const nextSet = new Set(initialSelection);
          for (const p of intersected) {
            if (nextSet.has(p)) {
              nextSet.delete(p);
            } else {
              nextSet.add(p);
            }
          }
          nextPaths = Array.from(nextSet);
        } else if (isShift) {
          const nextSet = new Set(initialSelection);
          for (const p of intersected) {
            nextSet.add(p);
          }
          nextPaths = Array.from(nextSet);
        } else {
          nextPaths = intersected;
        }

        const focusPath =
          intersected.length > 0
            ? currContentY >= startContentY
              ? intersected[intersected.length - 1]
              : intersected[0]
            : null;
        const anchorPath = intersected.length > 0 ? intersected[0] : null;
        setSelection(paneId, nextPaths, focusPath, anchorPath);
      }

      return didAutoScroll;
    };

    const scheduleFrame = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (!dragging) return;
        const keepScrolling = updateMarquee();
        if (keepScrolling) {
          scheduleFrame();
        }
      });
    };

    const onMove = (ev: PointerEvent) => {
      currClientX = ev.clientX;
      currClientY = ev.clientY;
      if (!dragging) {
        if (Math.hypot(ev.clientX - startClientX, ev.clientY - startClientY) < 5) {
          return;
        }
        dragging = true;
        setActivePane(paneId);
        document.body.style.userSelect = "none";
      }
      scheduleFrame();
    };

    const cleanup = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      window.removeEventListener("blur", onEnd);
      if (dragging) {
        document.body.style.userSelect = prevUserSelect;
        suppressNextClickRef.current = true;
        window.setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 0);
      }
      if (marqueeCleanupRef.current === cleanup) {
        marqueeCleanupRef.current = null;
      }
      if (marqueeRef.current) {
        marqueeRef.current.style.display = "none";
      }
    };

    const onEnd = () => {
      cleanup();
    };

    marqueeCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    window.addEventListener("blur", onEnd);
  };

  return {
    marqueeRef,
    suppressNextClickRef,
    startMarquee,
  };
}
