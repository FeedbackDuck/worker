// Page addresses. Pure functions, without browser access.

export type ScopeTab = "main" | "routing" | "settings";
export type Scope = "apps" | "products";

export type Route =
  | { view: "triage" }
  | { view: "reports" }
  | { view: "report"; number: string }
  | { view: "deliveries" }
  | { view: "scope"; scope: Scope; id: string; tab: ScopeTab }
  | { view: "rule"; scope: Scope; id: string; ruleId: string | null }
  | { view: "newApp" }
  | { view: "newProduct" }
  | { view: "connections" }
  | { view: "settings" }
  | { view: "missing" };

function decode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function matchRoute(pathname: string): Route {
  const parts = pathname.split("/").filter(Boolean).map(decode);
  const [first, second, third, fourth] = parts;
  if (first === undefined) return { view: "triage" };
  if (first === "reports" && parts.length <= 2) {
    return second === undefined ? { view: "reports" } : { view: "report", number: second };
  }
  if ((first === "apps" || first === "products") && second !== undefined && parts.length <= 4) {
    if (third === undefined) return { view: "scope", scope: first, id: second, tab: "main" };
    if (third === "settings" && fourth === undefined) {
      return { view: "scope", scope: first, id: second, tab: "settings" };
    }
    if (third === "routing") {
      return fourth === undefined
        ? { view: "scope", scope: first, id: second, tab: "routing" }
        : { view: "rule", scope: first, id: second, ruleId: fourth === "new" ? null : fourth };
    }
  }
  if (first === "new" && second === "app") return { view: "newApp" };
  if (first === "new" && second === "product") return { view: "newProduct" };
  if (parts.length === 1) {
    if (first === "deliveries") return { view: "deliveries" };
    if (first === "connections") return { view: "connections" };
    if (first === "settings") return { view: "settings" };
  }
  return { view: "missing" };
}

export function scopePath(scope: Scope, id: string, rest = ""): string {
  return `/${scope}/${encodeURIComponent(id)}${rest}`;
}
