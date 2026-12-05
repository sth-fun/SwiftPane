import { describe, expect, it } from "vitest";
import {
  SUPPORTED_LOCALES,
  clearCommunityLocales,
  detectSystemLocale,
  getCommunityLocales,
  getDictionary,
  getDriveDisplayName,
  getFileTypeLabel,
  getLocalizedTabTitle,
  getPreviewEncodingLabel,
  getPreviewFileTypeLabel,
  getTerminalLabel,
  registerCommunityLocale,
} from "./index";
import type { DriveInfo } from "../types";

function extractPlaceholders(template: string): string[] {
  return Array.from(template.matchAll(/\{(\w+)\}/g), (m) => m[1]).sort();
}

function assertStructureMatches(
  refNode: unknown,
  candidateNode: unknown,
  path: string
) {
  if (typeof refNode === "string") {
    expect(typeof candidateNode, path).toBe("string");
    const str = candidateNode as string;
    expect(str.trim().length, `${path} should be non-empty`).toBeGreaterThan(0);
    expect(
      extractPlaceholders(str),
      `${path} placeholder mismatch`
    ).toEqual(extractPlaceholders(refNode));
    return;
  }

  if (Array.isArray(refNode)) {
    expect(Array.isArray(candidateNode), `${path} should be array`).toBe(true);
    const candArr = candidateNode as unknown[];
    expect(candArr.length, `${path} length mismatch`).toBe(refNode.length);
    for (let i = 0; i < refNode.length; i++) {
      assertStructureMatches(refNode[i], candArr[i], `${path}[${i}]`);
    }
    return;
  }

  expect(
    typeof candidateNode === "object" && candidateNode !== null,
    `${path} should be object`
  ).toBe(true);
  const refObj = refNode as Record<string, unknown>;
  const candObj = candidateNode as Record<string, unknown>;
  expect(
    Object.keys(candObj).sort(),
    `${path} keys mismatch`
  ).toEqual(Object.keys(refObj).sort());
  for (const key of Object.keys(refObj)) {
    assertStructureMatches(refObj[key], candObj[key], `${path}.${key}`);
  }
}

describe("i18n core & translations", () => {
  it("detects system locales and falls back to English for unsupported tags", () => {
    expect(detectSystemLocale(["zh-CN"])).toBe("zh-CN");
    expect(detectSystemLocale(["zh-SG"])).toBe("zh-CN");
    expect(detectSystemLocale(["zh-Hans-CN"])).toBe("zh-CN");
    expect(detectSystemLocale(["zh-TW"])).toBe("zh-TW");
    expect(detectSystemLocale(["zh-HK"])).toBe("zh-TW");
    expect(detectSystemLocale(["zh-Hant-TW"])).toBe("zh-TW");
    expect(detectSystemLocale(["ja-JP"])).toBe("ja");
    expect(detectSystemLocale(["ja"])).toBe("ja");
    expect(detectSystemLocale(["en-GB"])).toBe("en");
    expect(detectSystemLocale(["fr-FR", "de-DE"])).toBe("en");
    expect(detectSystemLocale(["ko-KR", "ja-JP"])).toBe("ja");
    expect(detectSystemLocale([])).toBe("en");
  });

  it("maintains 100% key parity, non-empty strings, and identical placeholders across all locales", () => {
    const base = getDictionary("en");
    for (const locale of SUPPORTED_LOCALES) {
      if (locale === "en") continue;
      assertStructureMatches(base, getDictionary(locale), locale);
    }
  });

  it("localizes file types, cloud placeholders, and lossy preview encodings", () => {
    const zhCN = getDictionary("zh-CN");
    const zhTW = getDictionary("zh-TW");
    const ja = getDictionary("ja");

    expect(getFileTypeLabel({ isDir: true, extension: "" }, zhCN)).toBe("文件夹");
    expect(getFileTypeLabel({ isDir: true, extension: "" }, zhTW)).toBe("資料夾");
    expect(getFileTypeLabel({ isDir: true, extension: "" }, ja)).toBe("フォルダー");

    expect(getFileTypeLabel({ isDir: false, extension: "png" }, zhCN)).toBe("PNG 图像");
    expect(getFileTypeLabel({ isDir: false, extension: "exe" }, zhTW)).toBe("應用程式");
    expect(getFileTypeLabel({ isDir: false, extension: "zip" }, ja)).toBe("圧縮フォルダー");
    expect(getFileTypeLabel({ isDir: false, extension: "xyz" }, zhCN)).toBe("XYZ 文件");

    expect(
      getPreviewFileTypeLabel({ isDir: false, extension: "pdf" }, true, zhCN)
    ).toBe("PDF 文档（云端占位符）");
    expect(
      getPreviewFileTypeLabel({ isDir: false, extension: "pdf" }, false, ja)
    ).toBe("PDF ドキュメント");

    expect(getPreviewEncodingLabel("UTF-8 (lossy)", zhCN)).toBe("UTF-8 (有损)");
    expect(getPreviewEncodingLabel("UTF-8 BOM", zhCN)).toBe("UTF-8 BOM");
  });

  it("localizes drive fallback labels while preserving custom OS volume labels", () => {
    const zhCN = getDictionary("zh-CN");
    const zhTW = getDictionary("zh-TW");
    const ja = getDictionary("ja");

    const customDrive: DriveInfo = {
      letter: "D",
      path: "D:\\",
      label: "Work",
      displayName: "Work (D:)",
      isSystem: false,
      driveType: "fixed",
      totalBytes: 100,
      freeBytes: 50,
    };
    const systemDrive: DriveInfo = {
      ...customDrive,
      letter: "C",
      path: "C:\\",
      label: "",
      displayName: "System (C:)",
      isSystem: true,
    };
    const localDrive: DriveInfo = {
      ...customDrive,
      letter: "E",
      path: "E:\\",
      label: "",
      displayName: "Local Disk (E:)",
    };
    const usbDrive: DriveInfo = {
      ...customDrive,
      letter: "F",
      path: "F:\\",
      label: "",
      displayName: "Removable Disk (F:)",
      driveType: "removable",
    };

    expect(getDriveDisplayName(customDrive, zhCN)).toBe("Work (D:)");
    expect(getDriveDisplayName(systemDrive, zhCN)).toBe("系统 (C:)");
    expect(getDriveDisplayName(systemDrive, zhTW)).toBe("系統 (C:)");
    expect(getDriveDisplayName(systemDrive, ja)).toBe("システム (C:)");
    expect(getDriveDisplayName(localDrive, zhCN)).toBe("本地磁盘 (E:)");
    expect(getDriveDisplayName(usbDrive, ja)).toBe("リムーバブル ディスク (F:)");
  });

  it("localizes CMD terminal labels and virtual tab titles cleanly", () => {
    const zhCN = getDictionary("zh-CN");
    const ja = getDictionary("ja");

    expect(
      getTerminalLabel(
        { id: "cmd", label: "Command Prompt (CMD)", kind: "cmd" },
        zhCN
      )
    ).toBe("命令提示符 (CMD)");
    expect(
      getTerminalLabel(
        { id: "pwsh", label: "PowerShell 7 (pwsh)", kind: "pwsh" },
        ja
      )
    ).toBe("PowerShell 7 (pwsh)");

    expect(
      getLocalizedTabTitle({ path: "swiftpane://home", title: "Home" }, zhCN)
    ).toBe("主页");
    expect(
      getLocalizedTabTitle(
        { path: "swiftpane://recycle-bin", title: "Recycle Bin" },
        ja
      )
    ).toBe("ごみ箱");
    expect(
      getLocalizedTabTitle({ path: "D:\\Projects", title: "Projects" }, zhCN)
    ).toBe("Projects");
  });

  it("deep-merges community locale packs with English fallback and placeholder validation", () => {
    clearCommunityLocales();
    const res = registerCommunityLocale(
      "ko",
      "한국어",
      {
        toolbar: {
          back: "뒤로",
        },
        plugins: {
          // Placeholder mismatch ({wrong}) must fall back cleanly to English
          uninstallConfirm: "삭제 {wrong}?",
        },
      },
      { pluginId: "com.example.ko", pluginName: "Korean Pack" }
    );

    expect(res.loadedKeys).toBe(1);
    expect(res.rejectedKeys).toBe(1);
    expect(getCommunityLocales()).toEqual([
      {
        code: "ko",
        label: "한국어",
        pluginId: "com.example.ko",
        pluginName: "Korean Pack",
      },
    ]);

    const koDict = getDictionary("ko");
    expect(koDict.toolbar.back).toBe("뒤로");
    // Missing and invalid keys fall back to English cleanly
    expect(koDict.toolbar.forward).toBe(getDictionary("en").toolbar.forward);
    expect(koDict.plugins.uninstallConfirm).toBe(
      getDictionary("en").plugins.uninstallConfirm
    );

    clearCommunityLocales();
    expect(getCommunityLocales()).toEqual([]);
  });
});
