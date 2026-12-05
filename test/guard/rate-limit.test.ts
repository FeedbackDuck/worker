import { describe, expect, it } from "vitest";
import type { Env } from "../../src/env";
import { allows, checkLimits } from "../../src/guard/rate-limit";

type LimiterSpy = {
  limit: (options: { key: string }) => Promise<{ success: boolean }>;
  keys: string[];
};

function createLimiter(result: boolean): LimiterSpy {
  const keys: string[] = [];
  return {
    keys,
    limit: async (options) => {
      keys.push(options.key);
      return { success: result };
    },
  };
}

function env(install: LimiterSpy, app: LimiterSpy): Pick<Env, "RL_INSTALL" | "RL_APP"> {
  return { RL_INSTALL: install, RL_APP: app };
}

const INSTALL_KEY = "app-1:install-1";

describe("allows", () => {
  it("returns the binding decision", async () => {
    expect(await allows(createLimiter(true), "k")).toBe(true);
    expect(await allows(createLimiter(false), "k")).toBe(false);
  });

  it("passes the key through", async () => {
    const limiter = createLimiter(true);
    await allows(limiter, INSTALL_KEY);
    expect(limiter.keys).toEqual([INSTALL_KEY]);
  });
});

describe("checkLimits", () => {
  it("checks the install key first, then the app key", async () => {
    const install = createLimiter(true);
    const app = createLimiter(true);
    expect(await checkLimits(env(install, app), "app-1", "install-1")).toBe(true);
    expect(install.keys).toEqual([INSTALL_KEY]);
    expect(app.keys).toEqual(["app-1"]);
  });

  it("stops at a failed install limit", async () => {
    const install = createLimiter(false);
    const app = createLimiter(true);
    expect(await checkLimits(env(install, app), "app-1", "install-1")).toBe(false);
    expect(app.keys).toEqual([]);
  });

  it("fails when the app limit fails", async () => {
    const install = createLimiter(true);
    const app = createLimiter(false);
    expect(await checkLimits(env(install, app), "app-1", "install-1")).toBe(false);
    expect(app.keys).toEqual(["app-1"]);
  });
});
