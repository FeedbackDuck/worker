// The search text and the filter menus are two views of one query, such as
// "is:open type:bug progress bar".

export const QUERY_KEYS = [
  "is",
  "status",
  "product",
  "app",
  "type",
  "platform",
  "sent",
  "has",
] as const;
export type QueryKey = (typeof QUERY_KEYS)[number];

const API_PARAM: Record<QueryKey, string> = {
  is: "is",
  status: "status",
  product: "productId",
  app: "appId",
  type: "type",
  platform: "platform",
  sent: "sent",
  has: "has",
};

const TOKEN = /^([a-z]+):(\S*)$/;

function keyOf(token: string): QueryKey | null {
  const name = TOKEN.exec(token)?.[1];
  return QUERY_KEYS.find((key) => key === name) ?? null;
}

const tokens = (query: string) => query.trim().split(/\s+/).filter(Boolean);

export function parseQuery(query: string): {
  filters: Partial<Record<QueryKey, string>>;
  text: string;
} {
  const filters: Partial<Record<QueryKey, string>> = {};
  const words: string[] = [];
  for (const token of tokens(query)) {
    const key = keyOf(token);
    if (key === null) words.push(token);
    else {
      const value = token.slice(key.length + 1);
      // A filter without a value is not complete yet.
      if (value !== "") filters[key] = value;
    }
  }
  return { filters, text: words.join(" ") };
}

export function setFilter(query: string, key: QueryKey, value: string): string {
  const rest = tokens(query).filter((token) => keyOf(token) !== key);
  // Open and closed each have their own status values.
  const kept = key === "is" ? rest.filter((token) => keyOf(token) !== "status") : rest;
  if (value === "") return kept.join(" ");
  return (key === "is" ? [`is:${value}`, ...kept] : [...kept, `${key}:${value}`]).join(" ");
}

export function toApiParams(query: string, extra: Record<string, string> = {}): URLSearchParams {
  const { filters, text } = parseQuery(query);
  const params = new URLSearchParams();
  if (text !== "") params.set("q", text);
  for (const key of QUERY_KEYS) {
    const value = filters[key];
    if (value !== undefined) params.set(API_PARAM[key], value);
  }
  for (const [key, value] of Object.entries(extra)) params.set(key, value);
  return params;
}

export function reportsUrl(query: string): string {
  return `/reports?q=${encodeURIComponent(query)}`;
}
