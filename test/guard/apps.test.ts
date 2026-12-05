import { describe, expect, it } from "vitest";
import exampleApps from "../../apps.example.json";
import { type AppsMap, allOrigins, isKnownOrigin, lookupApp } from "../../src/apps";

const FIXTURE_APPS: AppsMap = {
  "my-app": { repo: "example-org/my-app", enabled: true, origins: [] },
  "disabled-app": { repo: "example-org/disabled-app", enabled: false, origins: [] },
};

describe("apps.example.json shape", () => {
  it("has valid entries", () => {
    const entries = Object.entries(exampleApps);
    expect(entries.length).toBeGreaterThan(0);

    for (const [appId, value] of entries) {
      expect(appId).toMatch(/^[a-z0-9-]+$/);
      expect(typeof value.repo).toBe("string");
      expect(value.repo).toMatch(/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/);
      expect(typeof value.enabled).toBe("boolean");
      expect(Array.isArray(value.origins)).toBe(true);
      for (const origin of value.origins) {
        expect(typeof origin).toBe("string");
        // An origin has no path, query, or trailing slash.
        expect(new URL(origin).origin).toBe(origin);
      }
    }
  });
});

describe("lookupApp", () => {
  it("returns a known entry from a fixture map", () => {
    expect(lookupApp("my-app", FIXTURE_APPS)?.repo).toBe("example-org/my-app");
  });

  it("returns undefined for an unknown app", () => {
    expect(lookupApp("nope", FIXTURE_APPS)).toBeUndefined();
  });

  it("never resolves prototype keys", () => {
    for (const key of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
      expect(lookupApp(key, FIXTURE_APPS)).toBeUndefined();
    }
  });

  it("returns a disabled entry as-is so the caller can reject it", () => {
    expect(lookupApp("disabled-app", FIXTURE_APPS)?.enabled).toBe(false);
  });
});

describe("origin helpers", () => {
  const map: AppsMap = {
    a: { repo: "o/a", enabled: true, origins: ["https://a.example.com"] },
    b: { repo: "o/b", enabled: true, origins: ["https://b.example.com"] },
    c: { repo: "o/c", enabled: false, origins: ["https://disabled.example.com"] },
  };

  it("collects origins from every app", () => {
    expect(allOrigins(map).sort()).toEqual([
      "https://a.example.com",
      "https://b.example.com",
      "https://disabled.example.com",
    ]);
  });

  it("matches a known origin for preflight", () => {
    expect(isKnownOrigin("https://b.example.com", map)).toBe(true);
    expect(isKnownOrigin("https://evil.example.com", map)).toBe(false);
  });
});
