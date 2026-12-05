import { en, type Translations } from "./en";
import { ja } from "./ja";
import { zhCN } from "./zh-CN";
import { zhTW } from "./zh-TW";
import type { CommunityLocaleInfo } from "../plugins/types";
import {
  VIRTUAL_HOME,
  VIRTUAL_RECYCLE_BIN,
  type BuiltinLocaleCode,
  type DriveInfo,
  type LocaleCode,
  type TerminalProfile,
} from "../types";

export const SUPPORTED_LOCALES: readonly BuiltinLocaleCode[] = [
  "en",
  "zh-CN",
  "zh-TW",
  "ja",
];

const dictionaries: Record<BuiltinLocaleCode, Translations> = {
  en,
  "zh-CN": zhCN,
  "zh-TW": zhTW,
  ja,
};

const communityDictionaries = new Map<string, Translations>();
let communityLocaleList: CommunityLocaleInfo[] = [];

export function isValidLocaleCode(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 24) return false;
  return /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/.test(trimmed);
}

function extractPlaceholders(template: string): string[] {
  return Array.from(template.matchAll(/\{(\w+)\}/g), (m) => m[1]).sort();
}

function sameStringArray(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, idx) => v === b[idx]);
}

function mergeLocaleNode(
  base: unknown,
  candidate: unknown,
  stats: { loadedKeys: number; rejectedKeys: number }
): unknown {
  if (typeof base === "string") {
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      const baseVars = extractPlaceholders(base);
      const candVars = extractPlaceholders(candidate);
      if (sameStringArray(baseVars, candVars)) {
        stats.loadedKeys += 1;
        return candidate;
      }
      stats.rejectedKeys += 1;
    } else if (candidate !== undefined) {
      stats.rejectedKeys += 1;
    }
    return base;
  }

  if (Array.isArray(base)) {
    if (!Array.isArray(candidate) || candidate.length !== base.length) {
      if (candidate !== undefined) stats.rejectedKeys += 1;
      return base;
    }
    return base.map((item, idx) => mergeLocaleNode(item, candidate[idx], stats));
  }

  if (base && typeof base === "object") {
    const baseObj = base as Record<string, unknown>;
    const candObj =
      candidate && typeof candidate === "object" && !Array.isArray(candidate)
        ? (candidate as Record<string, unknown>)
        : {};
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(baseObj)) {
      out[key] = mergeLocaleNode(baseObj[key], candObj[key], stats);
    }
    return out;
  }

  return base;
}

export function clearCommunityLocales(): void {
  communityDictionaries.clear();
  communityLocaleList = [];
}

export function registerCommunityLocale(
  code: string,
  label: string,
  rawJson: unknown,
  pluginMeta: { pluginId: string; pluginName: string } = {
    pluginId: "",
    pluginName: "",
  }
): { loadedKeys: number; rejectedKeys: number } {
  const trimmedCode = code.trim();
  const stats = { loadedKeys: 0, rejectedKeys: 0 };
  if (!isValidLocaleCode(trimmedCode) || !label.trim()) {
    return stats;
  }
  const merged = mergeLocaleNode(en, rawJson, stats) as Translations;
  communityDictionaries.set(trimmedCode, merged);
  const info: CommunityLocaleInfo = {
    code: trimmedCode,
    label: label.trim(),
    pluginId: pluginMeta.pluginId,
    pluginName: pluginMeta.pluginName,
  };
  communityLocaleList = communityLocaleList
    .filter((item) => item.code !== trimmedCode)
    .concat(info);
  return stats;
}

export function getCommunityLocales(): CommunityLocaleInfo[] {
  return [...communityLocaleList];
}

export function hasCommunityLocale(code: string): boolean {
  return communityDictionaries.has(code);
}

export function getDictionary(locale: LocaleCode = "en"): Translations {
  const community = communityDictionaries.get(locale);
  if (community) return community;
  if (locale in dictionaries) {
    return dictionaries[locale as BuiltinLocaleCode];
  }
  return en;
}

export function detectSystemLocale(candidates?: readonly string[]): LocaleCode {
  const list =
    candidates ??
    (typeof navigator !== "undefined"
      ? navigator.languages && navigator.languages.length > 0
        ? navigator.languages
        : navigator.language
        ? [navigator.language]
        : []
      : []);

  for (const raw of list) {
    if (typeof raw !== "string") continue;
    const norm = raw.trim().toLowerCase().replace(/_/g, "-");
    if (!norm) continue;
    if (norm === "zh" || norm.startsWith("zh-")) {
      if (
        norm.includes("-hant") ||
        norm.includes("-tw") ||
        norm.includes("-hk") ||
        norm.includes("-mo")
      ) {
        return "zh-TW";
      }
      return "zh-CN";
    }
    if (norm === "ja" || norm.startsWith("ja-")) {
      return "ja";
    }
    if (norm === "en" || norm.startsWith("en-")) {
      return "en";
    }
  }

  return "en";
}

export function formatMessage(
  template: string,
  vars: Record<string, string | number>
): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    key in vars ? String(vars[key]) : `{${key}}`
  );
}

export function getKnownFolderLabel(
  id: string,
  fallback: string,
  t: Translations
): string {
  switch (id) {
    case "desktop":
      return t.sidebar.desktop;
    case "downloads":
      return t.sidebar.downloads;
    case "documents":
      return t.sidebar.documents;
    case "pictures":
      return t.sidebar.pictures;
    case "music":
      return t.sidebar.music;
    case "videos":
      return t.sidebar.videos;
    default:
      return fallback;
  }
}

export function getDriveTypeLabel(driveType: string, t: Translations): string {
  switch (driveType) {
    case "fixed":
      return t.home.driveTypes.fixed;
    case "removable":
      return t.home.driveTypes.removable;
    case "network":
      return t.home.driveTypes.network;
    case "cdrom":
      return t.home.driveTypes.cdrom;
    case "ramdisk":
      return t.home.driveTypes.ramdisk;
    default:
      return t.home.driveTypes.unknown;
  }
}

export function getDriveDisplayName(drive: DriveInfo, t: Translations): string {
  const volumeLabel = drive.label.trim();
  if (volumeLabel) {
    return `${volumeLabel} (${drive.letter}:)`;
  }
  if (drive.driveType === "fixed" && drive.isSystem) {
    return `${t.home.systemDriveLabel} (${drive.letter}:)`;
  }
  return `${getDriveTypeLabel(drive.driveType, t)} (${drive.letter}:)`;
}

export function getFileTypeLabel(
  entry: { isDir: boolean; extension: string },
  t: Translations
): string {
  if (entry.isDir) {
    return t.fileTypes.folder;
  }
  const ext = entry.extension.trim().replace(/^\./, "").toLowerCase();
  if (!ext) {
    return t.fileTypes.file;
  }
  const extUpper = ext.toUpperCase();
  switch (ext) {
    case "png":
    case "jpg":
    case "jpeg":
    case "gif":
    case "webp":
    case "bmp":
    case "ico":
    case "svg":
    case "avif":
    case "heic":
      return formatMessage(t.fileTypes.extImage, { ext: extUpper });
    case "mp4":
    case "mkv":
    case "avi":
    case "mov":
    case "wmv":
    case "webm":
    case "flv":
      return formatMessage(t.fileTypes.extVideo, { ext: extUpper });
    case "mp3":
    case "wav":
    case "flac":
    case "aac":
    case "ogg":
    case "m4a":
      return formatMessage(t.fileTypes.extAudio, { ext: extUpper });
    case "pdf":
      return t.fileTypes.pdf;
    case "doc":
    case "docx":
      return t.fileTypes.word;
    case "xls":
    case "xlsx":
    case "csv":
      return t.fileTypes.spreadsheet;
    case "ppt":
    case "pptx":
      return t.fileTypes.presentation;
    case "txt":
    case "log":
      return t.fileTypes.text;
    case "md":
    case "markdown":
      return t.fileTypes.markdown;
    case "json":
      return t.fileTypes.json;
    case "yaml":
    case "yml":
    case "toml":
    case "ini":
    case "conf":
    case "cfg":
      return t.fileTypes.config;
    case "xml":
    case "html":
    case "htm":
      return formatMessage(t.fileTypes.extFile, { ext: extUpper });
    case "rs":
      return t.fileTypes.rust;
    case "ts":
    case "tsx":
      return t.fileTypes.typescript;
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
      return t.fileTypes.javascript;
    case "py":
      return t.fileTypes.python;
    case "ps1":
    case "bat":
    case "cmd":
    case "sh":
      return t.fileTypes.shell;
    case "c":
    case "cpp":
    case "cc":
    case "h":
    case "hpp":
      return t.fileTypes.cpp;
    case "css":
    case "scss":
      return t.fileTypes.stylesheet;
    case "zip":
    case "7z":
    case "rar":
    case "tar":
    case "gz":
    case "xz":
      return t.fileTypes.archive;
    case "exe":
    case "msi":
      return t.fileTypes.application;
    case "dll":
    case "sys":
      return t.fileTypes.systemLibrary;
    case "lnk":
      return t.fileTypes.shortcut;
    default:
      return formatMessage(t.fileTypes.extFile, { ext: extUpper });
  }
}

export function getPreviewFileTypeLabel(
  entry: { isDir: boolean; extension: string },
  isCloudPlaceholder: boolean,
  t: Translations
): string {
  const base = getFileTypeLabel(entry, t);
  return isCloudPlaceholder
    ? formatMessage(t.fileTypes.cloudPlaceholder, { type: base })
    : base;
}

export function getPreviewEncodingLabel(
  encoding: string,
  t: Translations
): string {
  return encoding === "UTF-8 (lossy)" ? t.preview.encodingLossy : encoding;
}

export function getTerminalLabel(
  profile: TerminalProfile,
  t: Translations
): string {
  return profile.kind === "cmd" ? t.terminals.cmd : profile.label;
}

export function getLocalizedTabTitle(
  tab: { path: string; title: string },
  t: Translations
): string {
  if (tab.path === VIRTUAL_HOME) return t.sidebar.home;
  if (tab.path === VIRTUAL_RECYCLE_BIN) return t.sidebar.recycleBin;
  return tab.title;
}
