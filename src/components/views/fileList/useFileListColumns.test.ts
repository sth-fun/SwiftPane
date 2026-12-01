import { describe, expect, it } from "vitest";
import { DEFAULT_COLUMN_WIDTHS } from "../../../lib/columns";
import type { ColumnKey } from "../../../types";
import {
  computeFileListColumnLayout,
  resolveResizeCommit,
} from "./useFileListColumns";

describe("computeFileListColumnLayout", () => {
  const cols: ColumnKey[] = ["name", "modified", "size"];

  it("keeps Name 1fr while idle so columns fill pane width", () => {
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

  it("uses fixed px tracks while actively resizing Name so widening and narrowing track 1:1", () => {
    const widths = {
      ...DEFAULT_COLUMN_WIDTHS,
      name: 500,
      modified: 200,
      size: 120,
    };
    const narrowed = computeFileListColumnLayout(cols, widths, {
      col: "name",
      width: 240,
      lockNameWidth: 820,
    });
    expect(narrowed.gridTemplate).toBe("240px 200px 120px");
    expect(narrowed.containerMinWidth).toBe(240 + 200 + 120 + 20);

    const widened = computeFileListColumnLayout(cols, widths, {
      col: "name",
      width: 960,
      lockNameWidth: 820,
    });
    expect(widened.gridTemplate).toBe("960px 200px 120px");
    expect(widened.containerMinWidth).toBe(960 + 200 + 120 + 20);
  });

  it("locks Name at lockNameWidth while resizing non-Name columns and updates containerMinWidth live", () => {
    const widths = {
      ...DEFAULT_COLUMN_WIDTHS,
      name: 260,
      modified: 240,
      size: 100,
    };

    const shrunk = computeFileListColumnLayout(cols, widths, {
      col: "modified",
      width: 110,
      lockNameWidth: 620,
    });
    expect(shrunk.gridTemplate).toBe("620px 110px 100px");
    expect(shrunk.containerMinWidth).toBe(620 + 110 + 100 + 20);

    const expanded = computeFileListColumnLayout(cols, widths, {
      col: "modified",
      width: 420,
      lockNameWidth: 620,
    });
    expect(expanded.gridTemplate).toBe("620px 420px 100px");
    expect(expanded.containerMinWidth).toBe(620 + 420 + 100 + 20);
  });
});

describe("resolveResizeCommit", () => {
  const cols: ColumnKey[] = ["name", "modified", "size"];

  it("persists locked Name width when widening a non-Name column past pane width so it never snaps back", () => {
    const widths = {
      ...DEFAULT_COLUMN_WIDTHS,
      name: 260,
      modified: 148,
      size: 96,
    };
    const next = resolveResizeCommit(cols, widths, "modified", 400, 620, 900);
    // 620 + 400 + 96 + 20 = 1136 > 900
    expect(next.modified).toBe(400);
    expect(next.name).toBe(620);
  });

  it("preserves prior Name width when narrowing a non-Name column within pane width so 1fr fills remaining space", () => {
    const widths = {
      ...DEFAULT_COLUMN_WIDTHS,
      name: 260,
      modified: 350,
      size: 96,
    };
    const next = resolveResizeCommit(cols, widths, "modified", 150, 620, 900);
    // 620 + 150 + 96 + 20 = 886 <= 900
    expect(next.modified).toBe(150);
    expect(next.name).toBe(260);
  });

  it("persists dragged Name width directly when resizing Name", () => {
    const widths = {
      ...DEFAULT_COLUMN_WIDTHS,
      name: 260,
      modified: 148,
      size: 96,
    };

    const widened = resolveResizeCommit(cols, widths, "name", 950, 620, 900);
    expect(widened.name).toBe(950);

    const narrowed = resolveResizeCommit(cols, widths, "name", 300, 620, 900);
    expect(narrowed.name).toBe(300);
  });
});
