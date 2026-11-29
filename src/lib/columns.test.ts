import { describe, expect, it } from "vitest";
import {
  COLUMN_MAP,
  DEFAULT_COLUMN_WIDTHS,
  DEFAULT_VISIBLE_COLUMNS,
  mergeColumnWidths,
  sanitizeVisibleColumns,
} from "./columns";

describe("columns helpers", () => {
  it("keeps 'name' locked first, dedupes, and filters unknown columns", () => {
    expect(sanitizeVisibleColumns("invalid")).toEqual(DEFAULT_VISIBLE_COLUMNS);
    expect(sanitizeVisibleColumns(["size", "name", "size", "unknown", "created"])).toEqual([
      "name",
      "size",
      "created",
    ]);
  });

  it("clamps column widths within declared bounds and ignores invalid numbers", () => {
    const merged = mergeColumnWidths({
      name: 50, // minWidth is 160
      size: 9999, // maxWidth is 200
      created: 175.6,
      modified: Number.NaN,
      extension: Number.POSITIVE_INFINITY,
    });
    expect(merged.name).toBe(COLUMN_MAP.name.minWidth);
    expect(merged.size).toBe(COLUMN_MAP.size.maxWidth);
    expect(merged.created).toBe(176);
    expect(merged.modified).toBe(DEFAULT_COLUMN_WIDTHS.modified);
    expect(merged.extension).toBe(DEFAULT_COLUMN_WIDTHS.extension);
  });
});
