import { describe, expect, it } from "vitest";
import {
  computeGridLayout,
  getMarqueeGridIndices,
  stepGridIndex,
  stepViewMode,
} from "./gridMetrics";

describe("gridMetrics", () => {
  it("computes grid columns and tile widths cleanly across container widths", () => {
    const narrow = computeGridLayout(100, "grid-medium");
    expect(narrow.columns).toBe(1);
    expect(narrow.tileWidth).toBeGreaterThanOrEqual(112);
    expect(narrow.thumbRequestSize).toBe(128);
    expect(narrow.rowStride).toBe(narrow.tileHeight + narrow.gapY);

    const zero = computeGridLayout(0, "grid-large");
    expect(zero.columns).toBe(1);
    expect(zero.tileWidth).toBe(168);
    expect(zero.thumbRequestSize).toBe(256);

    const medium = computeGridLayout(520, "grid-medium");
    expect(medium.columns).toBe(4);
    expect(medium.tileWidth).toBeGreaterThan(112);

    const large = computeGridLayout(760, "grid-large");
    expect(large.columns).toBe(4);
    expect(large.tileWidth).toBeGreaterThan(168);
  });

  it("intersects 2D grid tiles accurately and ignores gaps and trailing empty cells", () => {
    const layout = computeGridLayout(520, "grid-medium");
    // 4 columns, 6 items => row 0 has [0,1,2,3], row 1 has [4,5]
    expect(layout.columns).toBe(4);

    // Pure gap between col 0 and col 1 should hit nothing
    const col0Right = layout.paddingX + layout.tileWidth;
    expect(
      getMarqueeGridIndices(
        {
          left: col0Right + 1,
          top: layout.paddingY + 10,
          right: col0Right + layout.gapX - 1,
          bottom: layout.paddingY + 50,
        },
        6,
        layout
      )
    ).toEqual([]);

    // Pure vertical gap between row 0 and row 1 should hit nothing
    const row0Bottom = layout.paddingY + layout.tileHeight;
    expect(
      getMarqueeGridIndices(
        {
          left: layout.paddingX + 10,
          top: row0Bottom + 1,
          right: layout.paddingX + 150,
          bottom: row0Bottom + layout.gapY - 1,
        },
        6,
        layout
      )
    ).toEqual([]);

    // Spanning col 1..2 across row 0..1 should hit [1, 2, 5] (slot 6 does not exist)
    const col1Left = layout.paddingX + (layout.tileWidth + layout.gapX) * 1 + 10;
    const col2Left = layout.paddingX + (layout.tileWidth + layout.gapX) * 2 + 10;
    expect(
      getMarqueeGridIndices(
        {
          left: col1Left,
          top: layout.paddingY + 20,
          right: col2Left,
          bottom: row0Bottom + layout.gapY + 20,
        },
        6,
        layout
      )
    ).toEqual([1, 2, 5]);

    // Trailing empty slots only (col 2..3 on row 1) -> []
    expect(
      getMarqueeGridIndices(
        {
          left: col2Left,
          top: row0Bottom + layout.gapY + 10,
          right: col2Left + 100,
          bottom: row0Bottom + layout.gapY + 40,
        },
        6,
        layout
      )
    ).toEqual([]);
  });

  it("steps 2D grid keyboard navigation cleanly including incomplete final rows", () => {
    // 4 columns, 6 items:
    // Row 0: [0, 1, 2, 3]
    // Row 1: [4, 5]
    expect(stepGridIndex(-1, "ArrowDown", 0, 4)).toBe(-1);
    expect(stepGridIndex(-1, "ArrowRight", 6, 4)).toBe(0);
    expect(stepGridIndex(-1, "End", 6, 4)).toBe(5);
    expect(stepGridIndex(2, "Home", 6, 4)).toBe(0);
    expect(stepGridIndex(2, "End", 6, 4)).toBe(5);
    expect(stepGridIndex(2, "ArrowLeft", 6, 4)).toBe(1);
    expect(stepGridIndex(0, "ArrowLeft", 6, 4)).toBe(0);
    expect(stepGridIndex(3, "ArrowRight", 6, 4)).toBe(4);
    expect(stepGridIndex(5, "ArrowRight", 6, 4)).toBe(5);
    expect(stepGridIndex(1, "ArrowUp", 6, 4)).toBe(1);
    expect(stepGridIndex(5, "ArrowUp", 6, 4)).toBe(1);
    expect(stepGridIndex(1, "ArrowDown", 6, 4)).toBe(5);
    // Row 0 col 3 -> incomplete last row clamps to last item 5
    expect(stepGridIndex(3, "ArrowDown", 6, 4)).toBe(5);
    // Already on last row -> stays put
    expect(stepGridIndex(4, "ArrowDown", 6, 4)).toBe(4);
  });

  it("steps view modes monotonically and clamps at ends", () => {
    expect(stepViewMode("details", -1)).toBe("details");
    expect(stepViewMode("details", 1)).toBe("grid-medium");
    expect(stepViewMode("grid-medium", 1)).toBe("grid-large");
    expect(stepViewMode("grid-large", 1)).toBe("grid-large");
    expect(stepViewMode("grid-large", -1)).toBe("grid-medium");
    expect(stepViewMode("grid-medium", -1)).toBe("details");
  });
});
