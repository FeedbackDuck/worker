import { createContext, useContext, useState } from "react";
import { getCookie, setCookie } from "@/lib/cookies";

export type Collapsible = "offcanvas" | "icon" | "none";
type Variant = "inset" | "sidebar" | "floating";

const LAYOUT_COLLAPSIBLE_COOKIE_NAME = "fd-layout-collapsible";
const LAYOUT_VARIANT_COOKIE_NAME = "fd-layout-variant";
const LAYOUT_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;

const DEFAULT_VARIANT: Variant = "inset";
const DEFAULT_COLLAPSIBLE: Collapsible = "icon";

type LayoutContextType = {
  resetLayout: () => void;
  defaultCollapsible: Collapsible;
  collapsible: Collapsible;
  setCollapsible: (collapsible: Collapsible) => void;
  defaultVariant: Variant;
  variant: Variant;
  setVariant: (variant: Variant) => void;
};

const LayoutContext = createContext<LayoutContextType | null>(null);

function readCollapsible(): Collapsible {
  const saved = getCookie(LAYOUT_COLLAPSIBLE_COOKIE_NAME);
  return saved === "offcanvas" || saved === "icon" || saved === "none"
    ? saved
    : DEFAULT_COLLAPSIBLE;
}

function readVariant(): Variant {
  const saved = getCookie(LAYOUT_VARIANT_COOKIE_NAME);
  return saved === "inset" || saved === "sidebar" || saved === "floating" ? saved : DEFAULT_VARIANT;
}

export function LayoutProvider({ children }: { children: React.ReactNode }) {
  const [collapsible, setCollapsibleState] = useState<Collapsible>(readCollapsible);
  const [variant, setVariantState] = useState<Variant>(readVariant);

  const setCollapsible = (next: Collapsible) => {
    setCollapsibleState(next);
    setCookie(LAYOUT_COLLAPSIBLE_COOKIE_NAME, next, LAYOUT_COOKIE_MAX_AGE);
  };

  const setVariant = (next: Variant) => {
    setVariantState(next);
    setCookie(LAYOUT_VARIANT_COOKIE_NAME, next, LAYOUT_COOKIE_MAX_AGE);
  };

  const resetLayout = () => {
    setCollapsible(DEFAULT_COLLAPSIBLE);
    setVariant(DEFAULT_VARIANT);
  };

  return (
    <LayoutContext.Provider
      value={{
        resetLayout,
        defaultCollapsible: DEFAULT_COLLAPSIBLE,
        collapsible,
        setCollapsible,
        defaultVariant: DEFAULT_VARIANT,
        variant,
        setVariant,
      }}
    >
      {children}
    </LayoutContext.Provider>
  );
}

export function useLayout() {
  const context = useContext(LayoutContext);
  if (!context) throw new Error("useLayout must be used within a LayoutProvider");
  return context;
}
