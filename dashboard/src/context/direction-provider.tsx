import { DirectionProvider as RdxDirProvider } from "@radix-ui/react-direction";
import { createContext, useContext, useEffect, useState } from "react";
import { getCookie, removeCookie, setCookie } from "@/lib/cookies";

export type Direction = "ltr" | "rtl";

const DEFAULT_DIRECTION: Direction = "ltr";
const DIRECTION_COOKIE_NAME = "fd-dir";
const DIRECTION_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

type DirectionContextType = {
  defaultDir: Direction;
  dir: Direction;
  setDir: (dir: Direction) => void;
  resetDir: () => void;
};

const DirectionContext = createContext<DirectionContextType | null>(null);

function readDir(name: string): Direction {
  const saved = getCookie(name) ?? getCookie("dir");
  return saved === "rtl" ? "rtl" : DEFAULT_DIRECTION;
}

export function DirectionProvider({ children }: { children: React.ReactNode }) {
  const [dir, setDirState] = useState<Direction>(() => readDir(DIRECTION_COOKIE_NAME));

  useEffect(() => {
    document.documentElement.setAttribute("dir", dir);
  }, [dir]);

  const setDir = (next: Direction) => {
    setDirState(next);
    setCookie(DIRECTION_COOKIE_NAME, next, DIRECTION_COOKIE_MAX_AGE);
  };

  const resetDir = () => {
    setDirState(DEFAULT_DIRECTION);
    removeCookie(DIRECTION_COOKIE_NAME);
  };

  return (
    <DirectionContext.Provider value={{ defaultDir: DEFAULT_DIRECTION, dir, setDir, resetDir }}>
      <RdxDirProvider dir={dir}>{children}</RdxDirProvider>
    </DirectionContext.Provider>
  );
}

export function useDirection() {
  const context = useContext(DirectionContext);
  if (!context) throw new Error("useDirection must be used within a DirectionProvider");
  return context;
}
