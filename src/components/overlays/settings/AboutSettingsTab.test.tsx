import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppInfo, UpdateCheckResult } from "../../../types";

const mockedApi = vi.hoisted(() => ({
  getAppInfo: vi.fn<() => Promise<AppInfo>>(async () => ({
    version: "0.2.3",
    buildNumber: "128",
    tauriVersion: "2.5.0",
    arch: "ARM64",
    os: "Windows",
  })),
  checkForUpdate: vi.fn<() => Promise<UpdateCheckResult>>(async () => ({
    updateAvailable: false,
    currentVersion: "0.2.3",
    currentBuild: 128,
    latestVersion: "0.2.3",
    latestBuild: 128,
    releaseName: "SwiftPane v0.2.3 (build 128)",
    publishedAt: "2026-12-01T00:00:00Z",
    releaseUrl: "https://github.com/sth-fun/SwiftPane/releases/tag/v0.2.3",
    assetName: "swift-pane-v0.2.3-build128-windows-arm64.exe",
    assetSize: 6400000,
    downloadUrl:
      "https://github.com/sth-fun/SwiftPane/releases/download/v0.2.3/swift-pane-v0.2.3-build128-windows-arm64.exe",
    sha256: "a".repeat(64),
    canSelfUpdate: true,
  })),
  downloadAndInstallUpdate: vi.fn<
    (url: string, sha256: string, size: number) => Promise<void>
  >(async () => undefined),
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
    expect(screen.getAllByText("v0.2.3 (build 128)")).toHaveLength(1);
    expect(screen.getByText("Tauri 2.5.0 · Rust · WebView2")).toBeInTheDocument();
    expect(screen.getByText("MIT License")).toBeInTheDocument();
    expect(screen.getByText("Tauri")).toBeInTheDocument();
    expect(screen.getByText("windows-rs")).toBeInTheDocument();
    expect(
      screen.getByText("Copyright © 2026 SthFun Studio · Released under the MIT License.")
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

  it("checks for updates manually and shows Up to date when no newer release exists", async () => {
    const user = userEvent.setup();
    render(<AboutSettingsTab />);

    await user.click(screen.getByRole("button", { name: "Check for updates" }));
    expect(mockedApi.checkForUpdate).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Up to date")).toBeInTheDocument();
  });

  it("starts self-update and renders live download progress when update is available", async () => {
    const user = userEvent.setup();
    let resolveInstall!: () => void;
    mockedApi.downloadAndInstallUpdate.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveInstall = resolve;
        })
    );

    useAppStore.setState({
      updateStatus: "available",
      updateInfo: {
        updateAvailable: true,
        currentVersion: "0.2.3",
        currentBuild: 128,
        latestVersion: "0.3.0",
        latestBuild: 140,
        releaseName: "SwiftPane v0.3.0 (build 140)",
        publishedAt: "2026-12-01T00:00:00Z",
        releaseUrl: "https://github.com/sth-fun/SwiftPane/releases/tag/v0.3.0",
        assetName: "swift-pane-v0.3.0-build140-windows-arm64.exe",
        assetSize: 6500000,
        downloadUrl:
          "https://github.com/sth-fun/SwiftPane/releases/download/v0.3.0/swift-pane-v0.3.0-build140-windows-arm64.exe",
        sha256: "b".repeat(64),
        canSelfUpdate: true,
      },
    });

    render(<AboutSettingsTab />);
    await user.click(screen.getByRole("button", { name: "Update to v0.3.0" }));

    expect(mockedApi.downloadAndInstallUpdate).toHaveBeenCalledWith(
      "https://github.com/sth-fun/SwiftPane/releases/download/v0.3.0/swift-pane-v0.3.0-build140-windows-arm64.exe",
      "b".repeat(64),
      6500000
    );

    act(() => {
      useAppStore.getState().setUpdateProgress({
        stage: "downloading",
        downloadedBytes: 2925000,
        totalBytes: 6500000,
        percent: 45,
      });
    });

    expect(await screen.findByText("Downloading 45%...")).toBeInTheDocument();
    resolveInstall();
  });

  it("falls back to opening official website download section when installation folder is read-only", async () => {
    const user = userEvent.setup();
    useAppStore.setState({
      updateStatus: "available",
      updateInfo: {
        updateAvailable: true,
        currentVersion: "0.2.3",
        currentBuild: 128,
        latestVersion: "0.3.0",
        latestBuild: 140,
        releaseName: "SwiftPane v0.3.0 (build 140)",
        publishedAt: "2026-12-01T00:00:00Z",
        releaseUrl: "https://github.com/sth-fun/SwiftPane/releases/tag/v0.3.0",
        assetName: "swift-pane-v0.3.0-build140-windows-arm64.exe",
        assetSize: 6500000,
        downloadUrl:
          "https://github.com/sth-fun/SwiftPane/releases/download/v0.3.0/swift-pane-v0.3.0-build140-windows-arm64.exe",
        sha256: "b".repeat(64),
        canSelfUpdate: false,
      },
    });

    render(<AboutSettingsTab />);
    expect(
      screen.getByText(
        "Current folder is read-only. Download the update from the official website instead."
      )
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Download v0.3.0" }));
    expect(mockedApi.downloadAndInstallUpdate).not.toHaveBeenCalled();
    expect(mockedApi.openExternalUrl).toHaveBeenCalledWith(
      "https://swiftpane.sthfun.app/#download"
    );
  });

  it("keeps status idle on silent up-to-date check and does not show Up to date in About", async () => {
    await act(async () => {
      await useAppStore.getState().checkForUpdates({ silent: true });
    });

    expect(useAppStore.getState().updateStatus).toBe("idle");
    render(<AboutSettingsTab />);
    expect(screen.queryByText("Up to date")).not.toBeInTheDocument();
  });

  it("resets transient up-to-date and error feedback when leaving/reopening About while keeping available update", async () => {
    const user = userEvent.setup();
    const first = render(<AboutSettingsTab />);
    await user.click(screen.getByRole("button", { name: "Check for updates" }));
    expect(await screen.findByText("Up to date")).toBeInTheDocument();

    first.unmount();
    expect(useAppStore.getState().updateStatus).toBe("idle");

    const reopened = render(<AboutSettingsTab />);
    expect(screen.queryByText("Up to date")).not.toBeInTheDocument();
    reopened.unmount();

    useAppStore.setState({
      updateStatus: "error",
      updateError: "Network timeout",
    });
    const firstErr = render(<AboutSettingsTab />);
    expect(screen.queryByText(/Network timeout/)).not.toBeInTheDocument();
    expect(useAppStore.getState().updateStatus).toBe("idle");
    expect(useAppStore.getState().updateError).toBeNull();
    firstErr.unmount();

    useAppStore.setState({
      updateStatus: "available",
      updateInfo: {
        updateAvailable: true,
        currentVersion: "0.2.3",
        currentBuild: 128,
        latestVersion: "0.3.0",
        latestBuild: 140,
        releaseName: "SwiftPane v0.3.0 (build 140)",
        publishedAt: "2026-12-01T00:00:00Z",
        releaseUrl: "https://github.com/sth-fun/SwiftPane/releases/tag/v0.3.0",
        assetName: "swift-pane-v0.3.0-build140-windows-arm64.exe",
        assetSize: 6500000,
        downloadUrl:
          "https://github.com/sth-fun/SwiftPane/releases/download/v0.3.0/swift-pane-v0.3.0-build140-windows-arm64.exe",
        sha256: "b".repeat(64),
        canSelfUpdate: true,
      },
    });
    const avail = render(<AboutSettingsTab />);
    avail.unmount();
    render(<AboutSettingsTab />);
    expect(screen.getByRole("button", { name: "Update to v0.3.0" })).toBeInTheDocument();
  });

  it("renders and toggles autoCheckUpdates inside the About version table", async () => {
    const user = userEvent.setup();
    render(<AboutSettingsTab />);

    const checkbox = screen.getByRole("checkbox", {
      name: "Automatically check for updates",
    });
    expect(checkbox).toBeChecked();

    await user.click(checkbox);
    expect(useAppStore.getState().autoCheckUpdates).toBe(false);
    expect(checkbox).not.toBeChecked();
  });
});
