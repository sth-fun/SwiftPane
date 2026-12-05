import { describe, expect, it, vi } from "vitest";
import { getDictionary } from "../i18n";
import { VIRTUAL_HOME, VIRTUAL_RECYCLE_BIN } from "../types";
import {
  formatAttributes,
  formatBytes,
  formatDateTime,
  getBreadcrumbSegments,
  getParentPath,
  getTabTitle,
  iconUrl,
  thumbUrl,
} from "./format";

describe("format helpers", () => {
  it("formats byte sizes across modes and handles invalid inputs", () => {
    expect(formatBytes(-1)).toBe("0 B");
    expect(formatBytes(Number.NaN)).toBe("0 B");
    expect(formatBytes(0.5)).toBe("0.5 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.50 KB");
    expect(formatBytes(1024 * 1024 * 12.5)).toBe("12.5 MB");
    expect(formatBytes(1025, "kb")).toBe("2 KB");
    expect(formatBytes(0, "kb")).toBe("0 KB");
    expect(formatBytes(1234.6, "bytes")).toBe("1,235 B");
  });

  it("formats timestamps in standard, seconds, and relative modes", () => {
    expect(formatDateTime(0)).toBe("—");
    expect(formatDateTime(Number.POSITIVE_INFINITY)).toBe("—");
    const localMs = new Date(2025, 0, 5, 9, 4, 3).getTime();
    expect(formatDateTime(localMs, "standard")).toBe("2025-01-05 09:04");
    expect(formatDateTime(localMs, "seconds")).toBe("2025-01-05 09:04:03");

    const now = new Date(2025, 0, 10, 12, 0, 0).getTime();
    vi.spyOn(Date, "now").mockReturnValue(now);
    expect(formatDateTime(now - 20_000, "relative")).toBe("Just now");
    expect(formatDateTime(now - 5 * 60_000, "relative")).toBe("5m ago");
    expect(formatDateTime(now - 24 * 3600_000, "relative")).toBe("Yesterday");
  });

  it("decodes Windows file attribute bitmasks", () => {
    expect(formatAttributes(0)).toEqual({ short: "—", detail: "Normal" });
    expect(formatAttributes(0x0001 | 0x0002 | 0x1000)).toEqual({
      short: "RHO",
      detail: "Read-only, Hidden, Offline",
    });
  });

  it("derives tab titles, parent paths, breadcrumbs, and protocol URLs", () => {
    expect(getTabTitle(VIRTUAL_HOME)).toBe("Home");
    expect(getTabTitle(VIRTUAL_RECYCLE_BIN)).toBe("Recycle Bin");
    expect(getTabTitle("C:\\")).toBe("C:\\");
    expect(getTabTitle("D:/Projects/SwiftPane/")).toBe("SwiftPane");

    expect(getParentPath(VIRTUAL_HOME)).toBeNull();
    expect(getParentPath("C:\\")).toBeNull();
    expect(getParentPath("\\\\server\\share")).toBeNull();
    expect(getParentPath("//server/share")).toBeNull();
    expect(getParentPath("\\\\server\\share\\sub")).toBe("\\\\server\\share");
    expect(getParentPath("\\\\server\\share/sub")).toBe("\\\\server\\share");
    expect(getParentPath("C:\\Windows\\System32\\")).toBe("C:\\Windows");
    expect(getParentPath("C:\\Windows")).toBe("C:\\");

    expect(getBreadcrumbSegments(VIRTUAL_HOME)).toEqual([{ label: "Home", path: VIRTUAL_HOME }]);
    expect(getBreadcrumbSegments("D:\\Work\\App")).toEqual([
      { label: "D:\\", path: "D:\\" },
      { label: "Work", path: "D:\\Work" },
      { label: "App", path: "D:\\Work\\App" },
    ]);
    expect(getBreadcrumbSegments("\\\\nas\\media\\movies")).toEqual([
      { label: "\\\\nas\\media", path: "\\\\nas\\media" },
      { label: "movies", path: "\\\\nas\\media\\movies" },
    ]);
    expect(getBreadcrumbSegments("//nas/media/movies")).toEqual([
      { label: "\\\\nas\\media", path: "\\\\nas\\media" },
      { label: "movies", path: "\\\\nas\\media\\movies" },
    ]);

    expect(iconUrl("D:\\folder", 20, true, 1700000000000, 0, 2)).toBe(
      "http://swifticon.localhost/icon?kind=dir&size=20"
    );
    expect(iconUrl("D:\\notes.txt", 24, false, 1700000000000, 128, 2)).toBe(
      "http://swifticon.localhost/icon?ext=txt&size=24"
    );
    expect(iconUrl("D:\\app.exe", 24, false)).toBe(
      "http://swifticon.localhost/icon?path=D%3A%5Capp.exe&size=24"
    );
    expect(iconUrl("D:\\app.exe", 24, false, 1700000000000, 4096, 3)).toBe(
      "http://swifticon.localhost/icon?path=D%3A%5Capp.exe&size=24&v=1700000000000_4096_r3"
    );
    expect(iconUrl("\\\\server\\share\\app.exe", 24, false, 1700000000000, 4096, 3)).toBe(
      "http://swifticon.localhost/icon?ext=exe&size=24"
    );
    expect(thumbUrl("D:\\img test.png", 96)).toBe(
      "http://swiftthumb.localhost/thumb?path=D%3A%5Cimg%20test.png&size=96"
    );
    expect(thumbUrl("D:\\img test.png", 96, 1700000000000, 2048, 2)).toBe(
      "http://swiftthumb.localhost/thumb?path=D%3A%5Cimg%20test.png&size=96&v=1700000000000_2048_r2"
    );
  });

  it("formats relative time, attributes, tabs, and breadcrumbs using localized dictionaries", () => {
    const zhCN = getDictionary("zh-CN");
    const zhTW = getDictionary("zh-TW");
    const ja = getDictionary("ja");

    const now = new Date(2025, 0, 10, 12, 0, 0).getTime();
    vi.spyOn(Date, "now").mockReturnValue(now);
    expect(formatDateTime(now - 20_000, "relative", zhCN)).toBe("刚刚");
    expect(formatDateTime(now - 5 * 60_000, "relative", zhCN)).toBe("5 分钟前");
    expect(formatDateTime(now - 24 * 3600_000, "relative", zhCN)).toBe("昨天");

    expect(formatAttributes(0, zhCN)).toEqual({ short: "—", detail: "正常" });
    expect(formatAttributes(0x0001 | 0x0002 | 0x1000, zhCN)).toEqual({
      short: "RHO",
      detail: "只读、隐藏、脱机",
    });

    expect(getTabTitle(VIRTUAL_HOME, zhCN)).toBe("主页");
    expect(getTabTitle(VIRTUAL_RECYCLE_BIN, zhTW)).toBe("資源回收筒");
    expect(getBreadcrumbSegments(VIRTUAL_HOME, ja)).toEqual([
      { label: "ホーム", path: VIRTUAL_HOME },
    ]);
    expect(getBreadcrumbSegments(VIRTUAL_RECYCLE_BIN, zhCN)).toEqual([
      { label: "回收站", path: VIRTUAL_RECYCLE_BIN },
    ]);
  });
});
