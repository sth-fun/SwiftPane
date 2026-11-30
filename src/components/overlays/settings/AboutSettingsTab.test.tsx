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

  it("falls back to opening GitHub Releases when installation folder is read-only", async () => {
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
        "Current folder is read-only. Download the update from GitHub instead."
      )
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Download v0.3.0" }));
    expect(mockedApi.downloadAndInstallUpdate).not.toHaveBeenCalled();
    expect(mockedApi.openExternalUrl).toHaveBeenCalledWith(
      "https://github.com/sth-fun/SwiftPane/releases/tag/v0.3.0"
    );
  });
});
