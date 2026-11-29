import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FileEntry } from "../../../types";

const mockedApi = vi.hoisted(() => ({
  listSubfolders: vi.fn<(...args: unknown[]) => Promise<FileEntry[]>>(async () => []),
}));

vi.mock("../../../lib/tauri", () => ({
  api: mockedApi,
}));

import { TreeBranch } from "./SidebarTreeBranch";

function makeDir(name: string, path: string): FileEntry {
  return {
    name,
    path,
    isDir: true,
    isHidden: false,
    isSystem: false,
    size: 0,
    createdMs: 0,
    modifiedMs: 0,
    accessedMs: 0,
    extension: "",
    fileType: "Folder",
    attributes: 0,
    syncStatus: "",
  };
}

describe("TreeBranch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps expand and select buttons separate and handles left/middle click + expand", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onMiddleClick = vi.fn();
    mockedApi.listSubfolders.mockResolvedValueOnce([
      makeDir("ChildOne", "D:\\Work\\ChildOne"),
    ]);

    render(
      <TreeBranch
        path={"D:\\Work"}
        label="Work"
        depth={0}
        icon={<span data-testid="folder-icon" />}
        activePath={"C:\\"}
        onSelect={onSelect}
        onMiddleClick={onMiddleClick}
      />
    );

    const expandBtn = screen.getByRole("button", { name: "Expand" });
    const selectBtn = screen.getByRole("button", { name: "Work" });
    expect(expandBtn).toHaveAttribute("aria-expanded", "false");
    expect(selectBtn.contains(expandBtn)).toBe(false);
    expect(expandBtn.contains(selectBtn)).toBe(false);

    await user.click(selectBtn);
    expect(onSelect).toHaveBeenCalledWith("D:\\Work");

    fireEvent.mouseUp(selectBtn, { button: 1 });
    // Dispatch auxClick directly since jsdom mouseUp does not synthesize auxclick
    fireEvent(
      selectBtn,
      new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 })
    );
    expect(onMiddleClick).toHaveBeenCalledWith("D:\\Work");

    await user.click(expandBtn);
    expect(mockedApi.listSubfolders).toHaveBeenCalledWith("D:\\Work", false);
    expect(await screen.findByRole("button", { name: "ChildOne" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Collapse" })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});
