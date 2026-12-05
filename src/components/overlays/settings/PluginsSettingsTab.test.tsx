import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginSettingValue, PluginsOverview } from "../../../plugins/types";

const mockedApi = vi.hoisted(() => ({
  listPlugins: vi.fn<() => Promise<PluginsOverview>>(),
  reloadPlugins: vi.fn<() => Promise<PluginsOverview>>(),
  setPluginEnabled: vi.fn<(id: string, enabled: boolean) => Promise<PluginsOverview>>(),
  savePluginSettings: vi.fn<
    (id: string, settings: Record<string, PluginSettingValue>) => Promise<PluginsOverview>
  >(),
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
          maintainer: "Example Org",
          kind: "declarative",
          source: "user",
          status: "active",
          enabled: true,
          permissions: ["ui:action", "process:exec"],
          contributes: {
            actions: [],
            themes: [{ id: "nord", label: "Nord", base: "dark", cssFile: "nord.css" }],
            settings: [],
          },
          settings: {},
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
    expect(screen.getByText("by Example Org")).toBeInTheDocument();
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
          maintainer: "",
          kind: "declarative",
          source: "user",
          status: "disabled",
          enabled: false,
          permissions: [],
          contributes: { actions: [], themes: [], settings: [] },
          settings: {},
          error: null,
        },
      ],
    });

    render(<PluginsSettingsTab />);
    expect(await screen.findByRole("alert")).toHaveTextContent("--safe-mode");
    expect(screen.getByRole("switch", { name: "Toggle Echo Plugin" })).toBeDisabled();
  });

  it("renders inline plugin configuration fields, resets defaults, and saves updated values", async () => {
    const initial: PluginsOverview = {
      safeMode: false,
      pluginsDir: "C:\\AppData\\SwiftPane\\plugins",
      plugins: [
        {
          id: "com.example.archiver",
          name: "Archive Tools",
          version: "1.0.0",
          description: "Archive helper",
          maintainer: "Community",
          kind: "declarative",
          source: "user",
          status: "active",
          enabled: true,
          permissions: ["ui:action", "process:exec"],
          contributes: {
            actions: [],
            themes: [],
            settings: [
              {
                key: "installDir",
                title: "Install Folder",
                description: "Folder containing the executable",
                type: "path",
                default: "D:\\Tools\\Archiver",
                options: [],
              },
              {
                key: "format",
                title: "Default Format",
                description: "",
                type: "select",
                default: "zip",
                options: [
                  { value: "zip", label: "ZIP" },
                  { value: "7z", label: "7Z" },
                ],
              },
              {
                key: "closeAfterDone",
                title: "Close After Completion",
                description: "",
                type: "boolean",
                default: true,
                options: [],
              },
            ],
          },
          settings: {
            installDir: "E:\\Custom\\Archiver",
            format: "zip",
            closeAfterDone: true,
          },
          error: null,
        },
      ],
    };

    mockedApi.listPlugins.mockResolvedValue(initial);
    mockedApi.savePluginSettings.mockImplementation(async (_id, nextSettings) => ({
      ...initial,
      plugins: [{ ...initial.plugins[0], settings: nextSettings }],
    }));

    const user = userEvent.setup();
    render(<PluginsSettingsTab />);

    await user.click(await screen.findByRole("button", { name: "Configure" }));

    const pathInput = screen.getByLabelText("Install Folder") as HTMLInputElement;
    expect(pathInput.value).toBe("E:\\Custom\\Archiver");

    await user.click(screen.getByRole("button", { name: "Reset Defaults" }));
    expect(pathInput.value).toBe("D:\\Tools\\Archiver");

    await user.clear(pathInput);
    await user.type(pathInput, "F:\\Apps\\Archiver");
    await user.selectOptions(screen.getByLabelText("Default Format"), "7z");
    await user.click(screen.getByRole("switch", { name: "Close After Completion" }));
    await user.click(screen.getByRole("button", { name: "Save Settings" }));

    expect(mockedApi.savePluginSettings).toHaveBeenCalledWith(
      "com.example.archiver",
      {
        installDir: "F:\\Apps\\Archiver",
        format: "7z",
        closeAfterDone: false,
      }
    );
  });
});
