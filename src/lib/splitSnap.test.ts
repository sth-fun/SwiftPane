import { describe, expect, it } from "vitest";
import {
  SPLIT_CENTER_RATIO,
  SPLIT_MAX_RATIO,
  SPLIT_MIN_RATIO,
  SPLIT_SNAP_ENTER_PX,
  SPLIT_SNAP_EXIT_PX,
  computeAxisSplitRatio,
  computeSplitRatio,
} from "./splitSnap";

describe("computeSplitRatio", () => {
  const containerLeft = 200;
  const containerWidth = 1000;
  const centerClientX = containerLeft + containerWidth * SPLIT_CENTER_RATIO;

  it("clamps ratios below min and above max", () => {
    expect(
      computeSplitRatio({
        clientX: 0,
        containerLeft,
        containerWidth,
        wasSnapped: false,
      })
    ).toEqual({ ratio: SPLIT_MIN_RATIO, snapped: false });

    expect(
      computeSplitRatio({
        clientX: 2000,
        containerLeft,
        containerWidth,
        wasSnapped: false,
      })
    ).toEqual({ ratio: SPLIT_MAX_RATIO, snapped: false });
  });

  it("snaps cleanly to 0.5 within enter threshold on either side", () => {
    expect(
      computeSplitRatio({
        clientX: centerClientX - SPLIT_SNAP_ENTER_PX,
        containerLeft,
        containerWidth,
        wasSnapped: false,
      })
    ).toEqual({ ratio: SPLIT_CENTER_RATIO, snapped: true });

    expect(
      computeSplitRatio({
        clientX: centerClientX + SPLIT_SNAP_ENTER_PX,
        containerLeft,
        containerWidth,
        wasSnapped: false,
      })
    ).toEqual({ ratio: SPLIT_CENTER_RATIO, snapped: true });
  });

  it("applies hysteresis between enter and exit thresholds", () => {
    // 14px away: outside enter (12px), should NOT snap if not already snapped
    expect(
      computeSplitRatio({
        clientX: centerClientX + 14,
        containerLeft,
        containerWidth,
        wasSnapped: false,
      })
    ).toEqual({ ratio: 0.514, snapped: false });

    // 15px away: inside exit (16px), stays snapped if already snapped
    expect(
      computeSplitRatio({
        clientX: centerClientX - 15,
        containerLeft,
        containerWidth,
        wasSnapped: true,
      })
    ).toEqual({ ratio: SPLIT_CENTER_RATIO, snapped: true });

    // 17px away: outside exit (16px), releases snap cleanly
    expect(
      computeSplitRatio({
        clientX: centerClientX + (SPLIT_SNAP_EXIT_PX + 1),
        containerLeft,
        containerWidth,
        wasSnapped: true,
      })
    ).toEqual({ ratio: 0.517, snapped: false });
  });

  it("bypasses midpoint snap when disableSnap is true", () => {
    expect(
      computeSplitRatio({
        clientX: centerClientX + 2,
        containerLeft,
        containerWidth,
        wasSnapped: true,
        disableSnap: true,
      })
    ).toEqual({ ratio: 0.502, snapped: false });
  });

  it("returns safe default for non-positive or invalid container width", () => {
    expect(
      computeSplitRatio({
        clientX: 500,
        containerLeft,
        containerWidth: 0,
        wasSnapped: false,
      })
    ).toEqual({ ratio: SPLIT_CENTER_RATIO, snapped: false });

    expect(
      computeSplitRatio({
        clientX: 500,
        containerLeft,
        containerWidth: Number.NaN,
        wasSnapped: true,
      })
    ).toEqual({ ratio: SPLIT_CENTER_RATIO, snapped: false });
  });

  it("computes vertical axis split ratio with clamp and midpoint snap", () => {
    expect(
      computeAxisSplitRatio({
        clientPos: 50 + 600 * 0.5 + 8,
        containerStart: 50,
        containerSize: 600,
        wasSnapped: false,
      })
    ).toEqual({ ratio: SPLIT_CENTER_RATIO, snapped: true });

    expect(
      computeAxisSplitRatio({
        clientPos: 0,
        containerStart: 50,
        containerSize: 600,
        wasSnapped: false,
      })
    ).toEqual({ ratio: SPLIT_MIN_RATIO, snapped: false });

    expect(
      computeAxisSplitRatio({
        clientPos: 900,
        containerStart: 50,
        containerSize: 600,
        wasSnapped: false,
      })
    ).toEqual({ ratio: SPLIT_MAX_RATIO, snapped: false });
  });
});
