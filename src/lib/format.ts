import { formatMessage } from "../i18n";
import { en, type Translations } from "../i18n/en";
import { isVirtualPath } from "./folderPrefs";
import {
  VIRTUAL_HOME,
  VIRTUAL_RECYCLE_BIN,
  type DateFormatMode,
  type LocaleCode,
  type SizeFormatMode,
} from "../types";

export function formatBytes(
  bytes: number,
  mode: SizeFormatMode = "auto",
  locale?: LocaleCode
): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  const numberLocale = locale ?? "en-US";
  if (mode === "bytes") {
    return `${Math.round(bytes).toLocaleString(numberLocale)} B`;
  }
  if (mode === "kb") {
    const kb = bytes === 0 ? 0 : Math.max(1, Math.ceil(bytes / 1024));
    return `${kb.toLocaleString(numberLocale)} KB`;
  }
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.max(
    0,
    Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  );
  const value = bytes / Math.pow(1024, idx);
  if (idx === 0) return `${bytes} B`;
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[idx]}`;
}

export function formatDateTime(
  ms: number,
  mode: DateFormatMode = "standard",
  t?: Translations
): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (mode === "seconds") {
    const ss = String(d.getSeconds()).padStart(2, "0");
    return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
  }
  if (mode === "relative") {
    const rel = t?.relativeTime ?? en.relativeTime;
    const diffMs = Date.now() - ms;
    if (diffMs < 0) return `${y}-${m}-${day}`;
    const mins = Math.floor(diffMs / 60_000);
    if (mins < 1) return rel.justNow;
    if (mins < 60) return formatMessage(rel.minutesAgo, { count: mins });
    const hours = Math.floor(mins / 60);
    if (hours < 24) return formatMessage(rel.hoursAgo, { count: hours });
    const days = Math.floor(hours / 24);
    if (days === 1) return rel.yesterday;
    if (days <= 30) return formatMessage(rel.daysAgo, { count: days });
    return `${y}-${m}-${day}`;
  }
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

type AttributeLabelKey =
  | "readOnly"
  | "hidden"
  | "system"
  | "archive"
  | "link"
  | "compressed"
  | "encrypted"
  | "offline";

const ATTRIBUTE_DEFS: Array<[number, string, AttributeLabelKey]> = [
  [0x0001, "R", "readOnly"],
  [0x0002, "H", "hidden"],
  [0x0004, "S", "system"],
  [0x0020, "A", "archive"],
  [0x0400, "L", "link"],
  [0x0800, "C", "compressed"],
  [0x4000, "E", "encrypted"],
  [0x1000, "O", "offline"],
];

export function formatAttributes(
  attrs: number,
  t?: Translations
): { short: string; detail: string } {
  const attrDict = t?.attributes ?? en.attributes;
  const flags: string[] = [];
  const names: string[] = [];
  for (const [mask, code, labelKey] of ATTRIBUTE_DEFS) {
    if ((attrs & mask) !== 0) {
      flags.push(code);
      names.push(attrDict[labelKey]);
    }
  }
  return {
    short: flags.join("") || "—",
    detail: names.join(attrDict.separator) || attrDict.normal,
  };
}

export function getTabTitle(path: string, t?: Translations): string {
  if (path === VIRTUAL_HOME) return t?.sidebar.home ?? "Home";
  if (path === VIRTUAL_RECYCLE_BIN) return t?.sidebar.recycleBin ?? "Recycle Bin";
  const trimmed = path.replace(/[\\/]+$/, "");
  if (!trimmed) return path;
  if (/^[A-Za-z]:$/.test(trimmed)) return `${trimmed}\\`;
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || trimmed;
}

export function getParentPath(path: string): string | null {
  if (isVirtualPath(path)) return null;
  const normalized = path.trim().replace(/\//g, "\\");
  if (normalized.startsWith("\\\\")) {
    const trimmed = normalized.replace(/\\+$/, "");
    const parts = trimmed.slice(2).split("\\").filter(Boolean);
    if (parts.length <= 2) return null; // \\host\share root
    return "\\\\" + parts.slice(0, -1).join("\\");
  }
  if (/^[A-Za-z]:\\?$/.test(normalized)) {
    return null;
  }
  const trimmed = normalized.replace(/\\+$/, "");
  const idx = trimmed.lastIndexOf("\\");
  if (idx <= 2 && trimmed[1] === ":") {
    return trimmed.slice(0, 3);
  }
  if (idx > 0) {
    return trimmed.slice(0, idx);
  }
  return null;
}

export interface BreadcrumbSegment {
  label: string;
  path: string;
}

export function getBreadcrumbSegments(
  path: string,
  t?: Translations
): BreadcrumbSegment[] {
  if (path === VIRTUAL_HOME) {
    return [{ label: t?.sidebar.home ?? "Home", path: VIRTUAL_HOME }];
  }
  if (path === VIRTUAL_RECYCLE_BIN) {
    return [
      { label: t?.sidebar.recycleBin ?? "Recycle Bin", path: VIRTUAL_RECYCLE_BIN },
    ];
  }

  const normalized = path.trim().replace(/\//g, "\\").replace(/\\+$/, "");
  if (normalized.startsWith("\\\\")) {
    const parts = normalized.slice(2).split("\\").filter(Boolean);
    if (parts.length === 0) return [];
    const segments: BreadcrumbSegment[] = [];
    for (let i = 0; i < parts.length; i++) {
      if (i === 0 && parts.length >= 2) {
        continue;
      }
      const label = i === 1 ? `\\\\${parts[0]}\\${parts[1]}` : parts[i];
      segments.push({
        label,
        path: "\\\\" + parts.slice(0, i + 1).join("\\"),
      });
    }
    return segments;
  }

  const parts = normalized.split("\\").filter(Boolean);
  if (parts.length === 0) return [];
  const segments: BreadcrumbSegment[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (i === 0 && /^[A-Za-z]:$/.test(parts[0])) {
      segments.push({ label: `${parts[0]}\\`, path: `${parts[0]}\\` });
    } else {
      const joined = parts.slice(0, i + 1).join("\\");
      segments.push({ label: parts[i], path: joined });
    }
  }
  return segments;
}

const UNIQUE_ICON_EXTS = new Set(["exe", "ico", "lnk", "cur", "ani", "url", "scr"]);

function buildMediaVersionParam(
  modifiedMs?: number,
  fileSize?: number,
  refreshEpoch?: number
): string {
  const parts: string[] = [];
  if (typeof modifiedMs === "number" && Number.isFinite(modifiedMs) && modifiedMs > 0) {
    parts.push(String(Math.trunc(modifiedMs)));
  }
  if (typeof fileSize === "number" && Number.isFinite(fileSize) && fileSize >= 0) {
    parts.push(String(Math.trunc(fileSize)));
  }
  if (
    typeof refreshEpoch === "number" &&
    Number.isFinite(refreshEpoch) &&
    refreshEpoch > 0
  ) {
    parts.push(`r${Math.trunc(refreshEpoch)}`);
  }
  return parts.length > 0 ? `&v=${parts.join("_")}` : "";
}

export function iconUrl(
  path: string,
  size = 24,
  isDir?: boolean,
  modifiedMs?: number,
  fileSize?: number,
  refreshEpoch?: number
): string {
  if (isDir === true) {
    return `http://swifticon.localhost/icon?kind=dir&size=${size}`;
  }
  if (isDir === false) {
    const fileName = path.split(/[\\/]/).pop() ?? "";
    const dot = fileName.lastIndexOf(".");
    const ext = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : "";
    const isUnc = path.startsWith("\\\\");
    if (isUnc || !UNIQUE_ICON_EXTS.has(ext)) {
      return `http://swifticon.localhost/icon?ext=${encodeURIComponent(ext)}&size=${size}`;
    }
  }
  const versionParam = buildMediaVersionParam(modifiedMs, fileSize, refreshEpoch);
  return `http://swifticon.localhost/icon?path=${encodeURIComponent(path)}&size=${size}${versionParam}`;
}

export function thumbUrl(
  path: string,
  size = 128,
  modifiedMs?: number,
  fileSize?: number,
  refreshEpoch?: number
): string {
  const versionParam = buildMediaVersionParam(modifiedMs, fileSize, refreshEpoch);
  return `http://swiftthumb.localhost/thumb?path=${encodeURIComponent(path)}&size=${size}${versionParam}`;
}
