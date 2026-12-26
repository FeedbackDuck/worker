import { ar } from "./ar";
import { en, type MessageKey } from "./en";

export type Locale = "en" | "ar";
export type TranslateFn = (key: MessageKey, vars?: Record<string, string | number>) => string;
export type Direction = "ltr" | "rtl";

export const LOCALES: Locale[] = ["en", "ar"];
export const DIRECTION: Record<Locale, Direction> = { en: "ltr", ar: "rtl" };
export const DICTIONARIES: Record<Locale, Record<MessageKey, string>> = { en, ar };

export function isLocale(value: string | null): value is Locale {
  return value === "en" || value === "ar";
}

export function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (vars === undefined) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name];
    return value === undefined ? match : String(value);
  });
}

export function translate(
  locale: Locale,
  key: MessageKey,
  vars?: Record<string, string | number>,
): string {
  const dictionary = DICTIONARIES[locale] ?? en;
  return interpolate(dictionary[key] ?? en[key] ?? key, vars);
}

export type { MessageKey };
