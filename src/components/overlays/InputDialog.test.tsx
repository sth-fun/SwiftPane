import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { InputDialog } from "./InputDialog";

describe("InputDialog", () => {
  it("trims submitted input, blocks whitespace-only submits, and resets on reopen", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(
      <InputDialog
        open
        title="New Folder"
        placeholder="Enter folder name"
        initialValue=""
        confirmLabel="Create"
        cancelLabel="Cancel"
        onConfirm={onConfirm}
        onClose={onClose}
      />
    );

    const dialog = screen.getByRole("dialog", { name: "New Folder" });
    expect(dialog).toHaveAttribute("aria-modal", "true");

    const input = screen.getByPlaceholderText("Enter folder name");
    const submitBtn = screen.getByRole("button", { name: "Create" });
    expect(submitBtn).toBeDisabled();

    await user.type(input, "   ");
    expect(submitBtn).toBeDisabled();

    await user.clear(input);
    await user.type(input, "  Project Docs  ");
    expect(submitBtn).toBeEnabled();
    await user.click(submitBtn);
    expect(onConfirm).toHaveBeenCalledWith("Project Docs");

    rerender(
      <InputDialog
        open={false}
        title="New Folder"
        placeholder="Enter folder name"
        initialValue=""
        confirmLabel="Create"
        cancelLabel="Cancel"
        onConfirm={onConfirm}
        onClose={onClose}
      />
    );
    rerender(
      <InputDialog
        open
        title="New Folder"
        placeholder="Enter folder name"
        initialValue="fresh.txt"
        confirmLabel="Create"
        cancelLabel="Cancel"
        onConfirm={onConfirm}
        onClose={onClose}
      />
    );
    expect(screen.getByPlaceholderText("Enter folder name")).toHaveValue("fresh.txt");
  });

  it("closes on Escape even when focus is on a button and on cancel click", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <InputDialog
        open
        title="Rename"
        placeholder="Name"
        initialValue="notes.txt"
        confirmLabel="Save"
        cancelLabel="Cancel"
        onConfirm={vi.fn()}
        onClose={onClose}
      />
    );

    const cancelBtn = screen.getByRole("button", { name: "Cancel" });
    cancelBtn.focus();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(cancelBtn);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
