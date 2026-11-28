import { en, type Translations } from "./en";
import type { LocaleCode } from "../types";

const dictionaries: Record<LocaleCode, Translations> = {
  en,
};

export function getDictionary(locale: LocaleCode = "en"): Translations {
  return dictionaries[locale] ?? en;
}
