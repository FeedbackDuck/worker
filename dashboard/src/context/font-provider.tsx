import { createContext, useContext, useEffect, useState } from "react";
import { type FontName, fonts } from "@/config/fonts";
import { getCookie, removeCookie, setCookie } from "@/lib/cookies";

const FONT_COOKIE_NAME = "fd-font";
const FONT_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

type FontContextType = {
  font: FontName;
  setFont: (font: FontName) => void;
  resetFont: () => void;
};

const FontContext = createContext<FontContextType | null>(null);

function readFont(): FontName {
  const saved = getCookie(FONT_COOKIE_NAME);
  return fonts.includes(saved as FontName) ? (saved as FontName) : fonts[0];
}

export function FontProvider({ children }: { children: React.ReactNode }) {
  const [font, setFontState] = useState<FontName>(readFont);

  useEffect(() => {
    const root = document.documentElement;
    for (const item of fonts) root.classList.remove(`font-${item}`);
    root.classList.add(`font-${font}`);
  }, [font]);

  const setFont = (next: FontName) => {
    setCookie(FONT_COOKIE_NAME, next, FONT_COOKIE_MAX_AGE);
    setFontState(next);
  };

  const resetFont = () => {
    removeCookie(FONT_COOKIE_NAME);
    setFontState(fonts[0]);
  };

  return (
    <FontContext.Provider value={{ font, setFont, resetFont }}>{children}</FontContext.Provider>
  );
}

export function useFont() {
  const context = useContext(FontContext);
  if (!context) throw new Error("useFont must be used within a FontProvider");
  return context;
}
