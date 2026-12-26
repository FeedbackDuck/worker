import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { getCookie, setCookie } from "@/lib/cookies";
import {
  DIRECTION,
  type Direction,
  isLocale,
  type Locale,
  type MessageKey,
  translate,
} from "./index";

type I18nContextValue = {
  locale: Locale;
  dir: Direction;
  setLocale: (locale: Locale) => void;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
};

const I18nContext = createContext<I18nContextValue | null>(null);
const LOCALE_COOKIE = "fd-locale";

function initialLocale(): Locale {
  const saved = getCookie(LOCALE_COOKIE) ?? null;
  return isLocale(saved) ? saved : "en";
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);

  useEffect(() => {
    document.documentElement.setAttribute("lang", locale);
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    setCookie(LOCALE_COOKIE, next);
  }, []);

  const value = useMemo<I18nContextValue>(() => {
    const dir = DIRECTION[locale];
    return {
      locale,
      dir,
      setLocale,
      t: (key, vars) => translate(locale, key, vars),
    };
  }, [locale, setLocale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const value = useContext(I18nContext);
  if (value === null) throw new Error("useI18n must be used within I18nProvider");
  return value;
}
