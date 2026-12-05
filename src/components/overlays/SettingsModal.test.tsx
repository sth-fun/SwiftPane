import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppInfo, UpdateCheckResult } from "../../types";

const mockedApi = vi.hoisted(() => ({
  getAvailableTerminals: vi.fn(async () => []),
  getAutostartState: vi.fn(async () => ({ enabled: false, startMinimized: true })),
  listPlugins: vi.fn(async () => ({ safeMode: false, pluginsDir: "", plugins: [] })),
  getAppInfo: vi.fn<() => Promise<AppInfo>>(async () => ({
    version: "0.1.0",
    buildNumber: "60",
    tauriVersion: "2.5.0",
    arch: "x64",
    os: "Windows",
  })),
  checkForUpdate: vi.fn<() => Promise<UpdateCheckResult>>(),
  downloadAndInstallUpdate: vi.fn(async () => undefined),
  quitApp: vi.fn(async () => undefined),
}));

vi.mock("../../lib/tauri", () => ({
  api: mockedApi,
}));

import { useAppStore } from "../../stores/useAppStore";
import { SettingsModal } from "./SettingsModal";

const INITIAL_STATE = useAppStore.getState();

describe("SettingsModal update indicator", () => {
  beforeEach(() => {
    useAppStore.setState(INITIAL_STATE, true);
    vi.clearAllMocks();
  });

  it("shows red dot on About nav item only when an update is available", () => {
    const { rerender } = render(
      <SettingsModal open initialTab="general" onClose={vi.fn()} />
    );
    expect(screen.queryByTestId("about-update-dot")).not.toBeInTheDocument();

    useAppStore.setState({
      updateStatus: "available",
      updateInfo: {
        updateAvailable: true,
        currentVersion: "0.1.0",
        currentBuild: 60,
        latestVersion: "0.2.0",
        latestBuild: 70,
        releaseName: "SwiftPane v0.2.0 (build 70)",
        publishedAt: "2026-12-01T00:00:00Z",
        releaseUrl: "https://github.com/sth-fun/SwiftPane/releases/tag/v0.2.0",
        assetName: "swift-pane-v0.2.0-build70-windows-amd64.exe",
        assetSize: 6700000,
        downloadUrl:
          "https://github.com/sth-fun/SwiftPane/releases/download/v0.2.0/swift-pane-v0.2.0-build70-windows-amd64.exe",
        sha256: "a".repeat(64),
        canSelfUpdate: true,
      },
    });

    rerender(<SettingsModal open initialTab="general" onClose={vi.fn()} />);
    expect(screen.getByTestId("about-update-dot")).toBeInTheDocument();
  });
});
