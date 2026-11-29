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
