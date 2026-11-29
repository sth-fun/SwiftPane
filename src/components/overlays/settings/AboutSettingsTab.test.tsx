import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppInfo } from "../../../types";

const mockedApi = vi.hoisted(() => ({
  getAppInfo: vi.fn<() => Promise<AppInfo>>(async () => ({
    version: "0.2.3",
    buildNumber: "128",
    tauriVersion: "2.5.0",
    arch: "ARM64",
    os: "Windows",
  })),
  clipboardCopyText: vi.fn<(text: string) => Promise<void>>(async () => undefined),
  openExternalUrl: vi.fn<(url: string) => Promise<void>>(async () => undefined),
}));

vi.mock("../../../lib/tauri", () => ({
  api: mockedApi,
}));

import { useAppStore } from "../../../stores/useAppStore";
import {
  AboutSettingsTab,
  formatSystemInfo,
  formatVersionDisplay,
} from "./AboutSettingsTab";

const INITIAL_STATE = useAppStore.getState();

describe("AboutSettingsTab", () => {
  beforeEach(() => {
    useAppStore.setState(INITIAL_STATE, true);
    vi.clearAllMocks();
  });

  it("formats version strings with or without valid build numbers", () => {
    expect(formatVersionDisplay("0.1.0", "0")).toBe("v0.1.0");
    expect(formatVersionDisplay("0.1.0", "")).toBe("v0.1.0");
    expect(formatVersionDisplay("0.1.0", "52")).toBe("v0.1.0 (build 52)");
  });

  it("loads app metadata, copies diagnostic info, and opens external links", async () => {
    const user = userEvent.setup();
    render(<AboutSettingsTab />);

    expect(await screen.findByText("Windows (ARM64)")).toBeInTheDocument();
    expect(screen.getAllByText("v0.2.3 (build 128)").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Tauri 2.5.0 · Rust · WebView2")).toBeInTheDocument();
    expect(screen.getByText("MIT License")).toBeInTheDocument();
    expect(screen.getByText("Tauri")).toBeInTheDocument();
    expect(screen.getByText("windows-rs")).toBeInTheDocument();
    expect(
      screen.getByText("Copyright © 2026 SwiftPane Contributors · Released under the MIT License.")
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Copy System Info" }));
    expect(mockedApi.clipboardCopyText).toHaveBeenCalledWith(
      formatSystemInfo({
        version: "0.2.3",
        buildNumber: "128",
        tauriVersion: "2.5.0",
        arch: "ARM64",
        os: "Windows",
      })
    );
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(useAppStore.getState().toastMessage).toMatchObject({
      text: "System info copied to clipboard",
      kind: "info",
    });

    await user.click(screen.getByRole("button", { name: /GitHub Repository/i }));
    await user.click(screen.getByRole("button", { name: /Releases & Changelog/i }));
    await user.click(screen.getByRole("button", { name: /Report an Issue/i }));
    await user.click(screen.getByRole("button", { name: /Open-Source License/i }));

    expect(mockedApi.openExternalUrl).toHaveBeenNthCalledWith(
      1,
      "https://github.com/sth-fun/SwiftPane"
    );
    expect(mockedApi.openExternalUrl).toHaveBeenNthCalledWith(
      2,
      "https://github.com/sth-fun/SwiftPane/releases"
    );
    expect(mockedApi.openExternalUrl).toHaveBeenNthCalledWith(
      3,
      "https://github.com/sth-fun/SwiftPane/issues/new"
    );
    expect(mockedApi.openExternalUrl).toHaveBeenNthCalledWith(
      4,
      "https://github.com/sth-fun/SwiftPane/blob/main/LICENSE"
    );
  });
});
