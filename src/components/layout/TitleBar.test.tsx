import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    isMaximized: vi.fn(async () => false),
    onResized: vi.fn(async () => () => undefined),
    minimize: vi.fn(async () => undefined),
    toggleMaximize: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  }),
}));

vi.mock("../../lib/tauri", () => ({
  api: {},
}));

import { useAppStore } from "../../stores/useAppStore";
import { TitleBar } from "./TitleBar";

const INITIAL_STATE = useAppStore.getState();

describe("TitleBar update indicator", () => {
  beforeEach(() => {
    useAppStore.setState(INITIAL_STATE, true);
    vi.clearAllMocks();
  });

  it("shows red dot on Settings button only when an update is available", () => {
    const { rerender } = render(<TitleBar onOpenSettings={vi.fn()} />);
    expect(screen.queryByTestId("settings-update-dot")).not.toBeInTheDocument();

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

    rerender(<TitleBar onOpenSettings={vi.fn()} />);
    expect(screen.getByTestId("settings-update-dot")).toBeInTheDocument();
  });
});
