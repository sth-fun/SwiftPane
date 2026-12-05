import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginsOverview } from "../../../plugins/types";

const mockedApi = vi.hoisted(() => ({
  listPlugins: vi.fn<() => Promise<PluginsOverview>>(),
  reloadPlugins: vi.fn<() => Promise<PluginsOverview>>(),
  setPluginEnabled: vi.fn<(id: string, enabled: boolean) => Promise<PluginsOverview>>(),
  ensurePluginsDir: vi.fn<() => Promise<string>>(async () => "C:\\Users\\Test\\AppData\\Roaming\\SwiftPane\\plugins"),
  getPluginThemeCss: vi.fn<() => Promise<string>>(async () => ":root { --bg-app: #10141d; }"),
  scanDirectory: vi.fn(async (path: string) => ({
    path,
    entries: [],
    totalCount: 0,
    totalSize: 0,
  })),
  watchDirectory: vi.fn(async () => undefined),
}));

vi.mock("../../../lib/tauri", () => ({
  api: mockedApi,
}));

import { useAppStore } from "../../../stores/useAppStore";
import { PluginsSettingsTab } from "./PluginsSettingsTab";

const INITIAL_STATE = useAppStore.getState();

describe("PluginsSettingsTab", () => {
  beforeEach(() => {
    useAppStore.setState({ ...INITIAL_STATE, locale: "en" }, true);
    vi.clearAllMocks();
  });

  afterEach(() => {
    useAppStore.setState(INITIAL_STATE, true);
    document.getElementById("swiftpane-plugin-theme")?.remove();
  });

  it("renders empty state when no plugins are installed and handles reload", async () => {
    const emptyOverview: PluginsOverview = {
      safeMode: false,
      pluginsDir: "C:\\AppData\\SwiftPane\\plugins",
      plugins: [],
    };
    mockedApi.listPlugins.mockResolvedValue(emptyOverview);
    mockedApi.reloadPlugins.mockResolvedValue(emptyOverview);

    const user = userEvent.setup();
    render(<PluginsSettingsTab />);

    expect(await screen.findByText("No plugins installed")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reload" }));
    expect(mockedApi.reloadPlugins).toHaveBeenCalledTimes(1);
  });

  it("renders plugin cards, safe-mode alert, and toggles enabled state", async () => {
    const initial: PluginsOverview = {
      safeMode: false,
      pluginsDir: "C:\\AppData\\SwiftPane\\plugins",
      plugins: [
        {
          id: "com.example.echo",
          name: "Echo Plugin",
          version: "1.2.0",
          description: "Runs a sample command",
          kind: "declarative",
          source: "user",
          status: "active",
          enabled: true,
          permissions: ["ui:action", "process:exec"],
          contributes: {
            actions: [],
            themes: [{ id: "nord", label: "Nord", base: "dark", cssFile: "nord.css" }],
          },
          error: null,
        },
      ],
    };
    const disabledOverview: PluginsOverview = {
      ...initial,
      plugins: [{ ...initial.plugins[0], enabled: false, status: "disabled" }],
    };

    mockedApi.listPlugins.mockResolvedValue(initial);
    mockedApi.setPluginEnabled.mockResolvedValue(disabledOverview);

    const user = userEvent.setup();
    render(<PluginsSettingsTab />);

    expect(await screen.findByText("Echo Plugin")).toBeInTheDocument();
    expect(screen.getByText("process:exec")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Apply Nord" }));
    await vi.waitFor(() => {
      expect(document.getElementById("swiftpane-plugin-theme")?.textContent).toContain(
        "--bg-app: #10141d;"
      );
    });

    await user.click(screen.getByRole("switch", { name: "Toggle Echo Plugin" }));
    expect(mockedApi.setPluginEnabled).toHaveBeenCalledWith("com.example.echo", false);
    await vi.waitFor(() => {
      expect(screen.getByText("Disabled")).toBeInTheDocument();
    });
    expect(document.getElementById("swiftpane-plugin-theme")).toBeNull();
  });

  it("shows safe mode warning banner and disables toggles under --safe-mode", async () => {
    mockedApi.listPlugins.mockResolvedValue({
      safeMode: true,
      pluginsDir: "C:\\AppData\\SwiftPane\\plugins",
      plugins: [
        {
          id: "com.example.echo",
          name: "Echo Plugin",
          version: "1.0.0",
          description: "",
          kind: "declarative",
          source: "user",
          status: "disabled",
          enabled: false,
          permissions: [],
          contributes: { actions: [], themes: [] },
          error: null,
        },
      ],
    });

    render(<PluginsSettingsTab />);
    expect(await screen.findByRole("alert")).toHaveTextContent("--safe-mode");
    expect(screen.getByRole("switch", { name: "Toggle Echo Plugin" })).toBeDisabled();
  });
});
