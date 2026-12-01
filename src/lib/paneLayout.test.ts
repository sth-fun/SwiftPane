import { describe, expect, it } from "vitest";
import {
  getNextPane,
  getOpenInOtherTarget,
  getTransferTargetPane,
  getVisiblePanes,
  isMultiPaneLayout,
} from "./paneLayout";

describe("paneLayout helpers", () => {
  it("returns expected visible panes and multi-pane flags per layout", () => {
    expect(getVisiblePanes("single")).toEqual(["left"]);
    expect(getVisiblePanes("dual-horizontal")).toEqual(["left", "right"]);
    expect(getVisiblePanes("dual-vertical")).toEqual(["left", "right"]);
    expect(getVisiblePanes("grid")).toEqual([
      "left",
      "right",
      "bottomLeft",
      "bottomRight",
    ]);

    expect(isMultiPaneLayout("single")).toBe(false);
    expect(isMultiPaneLayout("dual-horizontal")).toBe(true);
    expect(isMultiPaneLayout("dual-vertical")).toBe(true);
    expect(isMultiPaneLayout("grid")).toBe(true);
  });

  it("cycles focus forward and backward with wrap-around", () => {
    expect(getNextPane("dual-vertical", "left", 1)).toBe("right");
    expect(getNextPane("dual-vertical", "right", 1)).toBe("left");
    expect(getNextPane("grid", "bottomRight", 1)).toBe("left");
    expect(getNextPane("grid", "left", -1)).toBe("bottomRight");
    expect(getNextPane("dual-horizontal", "bottomRight", 1)).toBe("left");
  });

  it("picks the first browsable transfer target pane in multi-pane layouts", () => {
    expect(getTransferTargetPane("single", "left", () => true)).toBeNull();
    expect(
      getTransferTargetPane(
        "grid",
        "left",
        (pane) => pane === "bottomLeft" || pane === "left"
      )
    ).toBe("bottomLeft");
    expect(getTransferTargetPane("grid", "left", () => false)).toBe("right");
  });

  it("expands single pane when opening in another pane and cycles otherwise", () => {
    expect(getOpenInOtherTarget("single", "left")).toEqual({
      nextLayout: "dual-horizontal",
      targetPane: "right",
    });
    expect(getOpenInOtherTarget("dual-vertical", "right")).toEqual({
      nextLayout: "dual-vertical",
      targetPane: "left",
    });
    expect(getOpenInOtherTarget("grid", "right")).toEqual({
      nextLayout: "grid",
      targetPane: "bottomLeft",
    });
  });
});
