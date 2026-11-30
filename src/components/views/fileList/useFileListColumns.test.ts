import { describe, expect, it } from "vitest";
import { DEFAULT_COLUMN_WIDTHS } from "../../../lib/columns";
import type { ColumnKey } from "../../../types";
import { computeFileListColumnLayout } from "./useFileListColumns";

describe("computeFileListColumnLayout", () => {
  const cols: ColumnKey[] = ["name", "modified", "size"];

  it("computes idle grid template and minimum container width", () => {
    const widths = {
      ...DEFAULT_COLUMN_WIDTHS,
      name: 300,
      modified: 150,
      size: 100,
    };
    const layout = computeFileListColumnLayout(cols, widths, null);
    expect(layout.gridTemplate).toBe("minmax(300px, 1fr) 150px 100px");
    expect(layout.containerMinWidth).toBe(300 + 150 + 100 + 20);
  });

  it("shrinks containerMinWidth immediately when reducing name column width", () => {
    const widths = {
      ...DEFAULT_COLUMN_WIDTHS,
      name: 500,
      modified: 200,
      size: 120,
    };
    const layout = computeFileListColumnLayout(cols, widths, {
      col: "name",
      width: 240,
      lockNameWidth: 500,
    });
    expect(layout.gridTemplate).toBe("240px 200px 120px");
    expect(layout.containerMinWidth).toBe(240 + 200 + 120 + 20);
  });

  it("shrinks and expands containerMinWidth for non-name columns while locking name width", () => {
    const widths = {
      ...DEFAULT_COLUMN_WIDTHS,
      name: 260,
      modified: 240,
      size: 100,
    };

    const shrunk = computeFileListColumnLayout(cols, widths, {
      col: "modified",
      width: 110,
      lockNameWidth: 380,
    });
    expect(shrunk.gridTemplate).toBe("380px 110px 100px");
    expect(shrunk.containerMinWidth).toBe(380 + 110 + 100 + 20);

    const expanded = computeFileListColumnLayout(cols, widths, {
      col: "modified",
      width: 260,
      lockNameWidth: 380,
    });
    expect(expanded.gridTemplate).toBe("380px 260px 100px");
    expect(expanded.containerMinWidth).toBe(380 + 260 + 100 + 20);
  });
});
