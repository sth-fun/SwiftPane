import { describe, expect, it } from "vitest";
import {
  LOCAL_FS_CAPABILITIES,
  NO_CAPABILITIES,
  buildArchiveUri,
  createUriDirectoryProvider,
  extractUriScheme,
  getPathCapabilities,
  isReservedProviderScheme,
  listDirectoryProviders,
  registerDirectoryProvider,
  resolveDirectoryProvider,
  syncBackendDirectoryProviders,
  unregisterDirectoryProvider,
} from "./directoryProvider";
import { normalizeFolderKey } from "./folderPrefs";
import { getBreadcrumbSegments, getParentPath, getTabTitle } from "./format";
import { VIRTUAL_HOME, VIRTUAL_RECYCLE_BIN } from "../types";

describe("directoryProvider registry & routing", () => {
  it("extracts URI schemes without misclassifying Windows drives or UNC shares", () => {
    expect(extractUriScheme("C:\\Windows\\System32")).toBeNull();
    expect(extractUriScheme("D:/Work")).toBeNull();
    expect(extractUriScheme("\\\\nas\\media")).toBeNull();
    expect(extractUriScheme("   ")).toBeNull();
    expect(extractUriScheme("swiftpane://home")).toBe("swiftpane");
    expect(extractUriScheme("file:///C:/Users/Test")).toBe("file");
    expect(extractUriScheme("SFTP://prod/var/www")).toBe("sftp");
    expect(isReservedProviderScheme("swiftpane")).toBe(true);
    expect(isReservedProviderScheme("FILE")).toBe(true);
    expect(isReservedProviderScheme("sftp")).toBe(false);
  });

  it("resolves built-in local and virtual paths with expected capabilities", () => {
    expect(resolveDirectoryProvider("D:\\Work")?.id).toBe("local");
    expect(resolveDirectoryProvider("\\\\nas\\media")?.id).toBe("local");
    expect(resolveDirectoryProvider("file:///C:/Temp")?.id).toBe("local");
    expect(resolveDirectoryProvider(VIRTUAL_HOME)?.id).toBe("builtin.virtual");
    expect(resolveDirectoryProvider(VIRTUAL_RECYCLE_BIN)?.id).toBe("builtin.virtual");
    expect(resolveDirectoryProvider("unknown://server/path")).toBeNull();

    expect(getPathCapabilities("D:\\Work")).toEqual(LOCAL_FS_CAPABILITIES);
    expect(getPathCapabilities(VIRTUAL_HOME)).toEqual(NO_CAPABILITIES);
    expect(getPathCapabilities("unknown://server/path")).toEqual(NO_CAPABILITIES);
  });

  it("registers custom URI providers, integrates with folderPrefs/format, and disposes cleanly", () => {
    const sftpInfo = {
      id: "plugin.sftp",
      schemes: ["sftp"],
      displayName: "SFTP",
      isBuiltin: false,
      capabilities: {
        ...NO_CAPABILITIES,
        list: true,
        readFile: true,
        write: true,
      },
    };
    const dispose = registerDirectoryProvider(createUriDirectoryProvider(sftpInfo));
    try {
      expect(listDirectoryProviders().some((p) => p.id === "plugin.sftp")).toBe(true);
      expect(resolveDirectoryProvider("sftp://prod/var/www")?.id).toBe("plugin.sftp");
      expect(getPathCapabilities("sftp://prod/var/www")).toEqual(sftpInfo.capabilities);

      expect(normalizeFolderKey("SFTP://Prod/var/www/")).toBe("sftp://prod/var/www");
      expect(getTabTitle("sftp://prod/var/www")).toBe("www");
      expect(getTabTitle("sftp://prod")).toBe("sftp://prod");
      expect(getParentPath("sftp://prod/var/www/")).toBe("sftp://prod/var");
      expect(getParentPath("sftp://prod")).toBeNull();
      expect(getBreadcrumbSegments("sftp://prod/var/www")).toEqual([
        { label: "sftp://prod", path: "sftp://prod" },
        { label: "var", path: "sftp://prod/var" },
        { label: "www", path: "sftp://prod/var/www" },
      ]);

      // Reject reserved, duplicate id, or duplicate scheme
      expect(() =>
        registerDirectoryProvider(
          createUriDirectoryProvider({ ...sftpInfo, id: "bad", schemes: ["swiftpane"] })
        )
      ).toThrow();
      expect(() =>
        registerDirectoryProvider(
          createUriDirectoryProvider({ ...sftpInfo, schemes: ["webdav"] })
        )
      ).toThrow();
      expect(() =>
        registerDirectoryProvider(
          createUriDirectoryProvider({ ...sftpInfo, id: "other.sftp", schemes: ["SFTP"] })
        )
      ).toThrow();

      // Built-in providers cannot be unregistered
      expect(unregisterDirectoryProvider("local")).toBe(false);
    } finally {
      dispose();
    }

    expect(resolveDirectoryProvider("sftp://prod/var/www")).toBeNull();
  });

  it("handles built-in archive:// navigation, breadcrumbs, and backend VFS sync", () => {
    const uri = buildArchiveUri("D:\\Work\\bundle.zip", "src/sub");
    expect(uri).toBe("archive://D:/Work/bundle.zip!/src/sub");
    expect(resolveDirectoryProvider(uri)?.id).toBe("builtin.archive");
    expect(getPathCapabilities(uri)).toEqual({
      ...NO_CAPABILITIES,
      list: true,
      readFile: true,
    });
    expect(getTabTitle("archive://D:/Work/bundle.zip")).toBe("bundle.zip");
    expect(getTabTitle(uri)).toBe("sub");
    expect(getParentPath(uri)).toBe("archive://D:/Work/bundle.zip!/src");
    expect(getParentPath("archive://D:/Work/bundle.zip!/src")).toBe(
      "archive://D:/Work/bundle.zip"
    );
    expect(getParentPath("archive://D:/Work/bundle.zip")).toBe("D:\\Work");
    expect(getBreadcrumbSegments(uri)).toEqual([
      { label: "D:\\", path: "D:\\" },
      { label: "Work", path: "D:\\Work" },
      { label: "bundle.zip", path: "archive://D:/Work/bundle.zip" },
      { label: "src", path: "archive://D:/Work/bundle.zip!/src" },
      { label: "sub", path: "archive://D:/Work/bundle.zip!/src/sub" },
    ]);

    syncBackendDirectoryProviders([
      {
        id: "plugin.webdav",
        schemes: ["webdav"],
        displayName: "WebDAV",
        isBuiltin: false,
        capabilities: { ...NO_CAPABILITIES, list: true, readFile: true, write: true },
      },
    ]);
    expect(resolveDirectoryProvider("webdav://cloud/docs")?.id).toBe("plugin.webdav");
    syncBackendDirectoryProviders([]);
    expect(resolveDirectoryProvider("webdav://cloud/docs")).toBeNull();
    expect(resolveDirectoryProvider(uri)?.id).toBe("builtin.archive");
  });
});
