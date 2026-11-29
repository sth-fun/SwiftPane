import { en, type Translations } from "./en";
import type { LocaleCode } from "../types";

const dictionaries: Record<LocaleCode, Translations> = {
  en,
};

export function getDictionary(locale: LocaleCode = "en"): Translations {
  return dictionaries[locale] ?? en;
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
