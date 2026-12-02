import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutostartState } from "../../../types";

const mockedApi = vi.hoisted(() => ({
  getAutostartState: vi.fn<() => Promise<AutostartState>>(async () => ({
    enabled: false,
    startMinimized: true,
  })),
  setAutostart: vi.fn<
    (enabled: boolean, startMinimized: boolean) => Promise<AutostartState>
  >(async (enabled, startMinimized) => ({ enabled, startMinimized })),
  setGlobalShortcut: vi.fn(async () => undefined),
}));

vi.mock("../../../lib/tauri", () => ({
  api: mockedApi,
}));

import { useAppStore } from "../../../stores/useAppStore";
import { GeneralSettingsTab } from "./GeneralSettingsTab";

const INITIAL_STATE = useAppStore.getState();

describe("GeneralSettingsTab autostart", () => {
  beforeEach(() => {
    useAppStore.setState({ ...INITIAL_STATE, locale: "en" }, true);
    vi.clearAllMocks();
    mockedApi.getAutostartState.mockResolvedValue({
      enabled: false,
      startMinimized: true,
    });
    mockedApi.setAutostart.mockImplementation(async (enabled, startMinimized) => ({
      enabled,
      startMinimized,
    }));
  });

  afterEach(() => {
    useAppStore.setState(INITIAL_STATE, true);
    vi.clearAllMocks();
  });

  it("loads autostart state, toggles startup & silent tray options, and reports errors cleanly", async () => {
    const user = userEvent.setup();
    render(<GeneralSettingsTab />);

    const launchBox = await screen.findByRole("checkbox", {
      name: /Launch SwiftPane at Windows startup/i,
    });
    const silentBox = screen.getByRole("checkbox", {
      name: /Start minimized to system tray/i,
    });

    await vi.waitFor(() => expect(launchBox).not.toBeDisabled());
    expect(launchBox).not.toBeChecked();
    expect(silentBox).toBeChecked();
    expect(silentBox).toBeDisabled();

    // Enable autostart (preserves default startMinimized: true)
    await user.click(launchBox);
    expect(mockedApi.setAutostart).toHaveBeenLastCalledWith(true, true);
    expect(launchBox).toBeChecked();
    expect(silentBox).not.toBeDisabled();

    // Toggle silent-to-tray off while startup remains enabled
    await user.click(silentBox);
    expect(mockedApi.setAutostart).toHaveBeenLastCalledWith(true, false);
    expect(silentBox).not.toBeChecked();

    // Error toast preserves prior checkbox state
    mockedApi.setAutostart.mockRejectedValueOnce(new Error("Registry access denied"));
    await user.click(launchBox);
    expect(useAppStore.getState().toastMessage).toMatchObject({
      text: "Error: Registry access denied",
      kind: "error",
    });
    expect(launchBox).toBeChecked();

    // Disable autostart successfully (retains startMinimized: false preference)
    await user.click(launchBox);
    expect(mockedApi.setAutostart).toHaveBeenLastCalledWith(false, false);
    expect(launchBox).not.toBeChecked();
    expect(silentBox).toBeDisabled();
  });
});
