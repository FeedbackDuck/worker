// Static app allowlist. Imported from apps.json at build time.
// `enabled: false` is the per-app kill switch.

import appsJson from "../apps.json";

export type AppEntry = {
  repo: string;
  enabled: boolean;
  origins: string[];
};

export type AppsMap = Record<string, AppEntry>;

export type AppLookup = (appId: string) => AppEntry | undefined;

const appMap = appsJson as AppsMap;

function apps(): AppsMap {
  return appMap;
}

// Own keys only, so "__proto__" and friends never resolve.
export function lookupApp(appId: string, map: AppsMap = apps()): AppEntry | undefined {
  if (!Object.hasOwn(map, appId)) {
    return undefined;
  }
  return map[appId];
}

// All origins listed by any app. The OPTIONS preflight has no body and no appId.
export function allOrigins(map: AppsMap = apps()): string[] {
  const origins: string[] = [];
  for (const entry of Object.values(map)) {
    origins.push(...entry.origins);
  }
  return origins;
}

export function isKnownOrigin(origin: string, map: AppsMap = apps()): boolean {
  return allOrigins(map).includes(origin);
}
