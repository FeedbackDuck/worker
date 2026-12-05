import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AppEntry, AppLookup } from "../src/apps";
import type { Env } from "../src/env";
import { clearTokenCache } from "../src/github/app-auth";
import worker, { handleFeedback, handlePreflight } from "../src/index";
import { base, validInstallId, validReportId } from "./fixtures";
import {
  createFetchMock,
  type FetchCall,
  generateTestPrivateKeyPem,
  jsonResponse,
} from "./helpers/github";
import { buildTinyJpeg, encodeBase64 } from "./helpers/jpeg";
import { createR2Mock } from "./helpers/r2";

const URL_BASE = "https://feedback.example.com";
const PATH = "/v1/feedback";
const APP_ID = "my-app";
const ALLOWED_ORIGIN = "https://app.example.com";
const INSTALL_KEY = `${APP_ID}:AbCdEfGh0123456789_-`;
const ISSUE_HTML_URL = "https://github.com/example-org/my-app/issues/7";

let privateKeyPem = "";

beforeAll(async () => {
  privateKeyPem = await generateTestPrivateKeyPem();
});

beforeEach(() => {
  clearTokenCache();
});

// A mutable copy of a valid body used by handler tests.
function sampleBody(): ReturnType<typeof base> {
  const body = base();
  body.appId = APP_ID;
  return body;
}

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

function fakeEnv(installOk = true, appOk = true, shots: R2Bucket = createR2Mock().bucket): Env {
  return {
    RL_INSTALL: createLimiter(installOk),
    RL_APP: createLimiter(appOk),
    SHOTS: shots,
    SCREENSHOT_BASE_URL: "https://feedback.example.com/v1/s/",
    GITHUB_APP_ID: "123456",
    GITHUB_APP_PRIVATE_KEY: privateKeyPem,
  };
}

function entry(overrides: Partial<AppEntry> = {}): AppEntry {
  return { repo: "example-org/my-app", enabled: true, origins: [], ...overrides };
}

function lookupFor(app: AppEntry | undefined): AppLookup {
  return () => app;
}

type GithubMockOptions = {
  isPrivate?: boolean;
  installationStatus?: number;
  visibilityStatus?: number;
  issueStatus?: number;
};

const INSTALLATION_PATH = /^\/repos\/[^/]+\/[^/]+\/installation$/;
const TOKEN_PATH = /^\/app\/installations\/\d+\/access_tokens$/;
const REPO_PATH = /^\/repos\/[^/]+\/[^/]+$/;
const ISSUES_PATH = /^\/repos\/[^/]+\/[^/]+\/issues$/;
const LABELS_PATH = /^\/repos\/[^/]+\/[^/]+\/issues\/\d+\/labels$/;

function githubMock(options: GithubMockOptions = {}) {
  return createFetchMock((url, init) => {
    const method = init.method ?? "GET";
    const path = url.pathname;

    if (INSTALLATION_PATH.test(path)) {
      const status = options.installationStatus ?? 200;
      return status === 200
        ? jsonResponse(200, { id: 42 })
        : jsonResponse(status, { message: "not installed" });
    }
    if (TOKEN_PATH.test(path)) {
      return jsonResponse(200, {
        token: "ghs_test",
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      });
    }
    if (LABELS_PATH.test(path)) {
      return jsonResponse(200, []);
    }
    if (method === "POST" && ISSUES_PATH.test(path)) {
      const status = options.issueStatus ?? 201;
      if (status !== 201) {
        return jsonResponse(status, { message: "upstream boom" });
      }
      const parsed = JSON.parse(String(init.body ?? "{}")) as { labels?: string[] };
      return jsonResponse(201, {
        number: 7,
        html_url: ISSUE_HTML_URL,
        labels: parsed.labels ?? [],
      });
    }
    if (method === "GET" && REPO_PATH.test(path)) {
      const status = options.visibilityStatus ?? 200;
      if (status !== 200) {
        return jsonResponse(status, { message: "upstream boom" });
      }
      return jsonResponse(200, { private: options.isPrivate ?? true });
    }
    return jsonResponse(404, { message: "unexpected" });
  });
}

function defaultGithub() {
  return githubMock().fetchImpl;
}

function send(
  payload: unknown,
  init: RequestInit = {},
  env: Env = fakeEnv(),
  fetchImpl: typeof fetch = defaultGithub(),
): Promise<Response> {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  const request = new Request(`${URL_BASE}${PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    ...init,
  });
  return handleFeedback(request, env, lookupFor(entry()), fetchImpl);
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

function findCall(
  calls: FetchCall[],
  predicate: (call: FetchCall) => boolean,
): FetchCall | undefined {
  return calls.find(predicate);
}

describe("POST /v1/feedback contract", () => {
  it("returns 201 for a valid body", async () => {
    const response = await send(sampleBody());
    expect(response.status).toBe(201);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await readJson(response)).toEqual({ ok: true, reportId: validReportId });
  });

  it("returns 201 after trimming a padded message", async () => {
    const body = sampleBody();
    body.message = `   ${"m".repeat(10)}   `;
    const response = await send(body);
    expect(response.status).toBe(201);
  });

  it("returns 400 for invalid JSON", async () => {
    const response = await send("{not json");
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid_json" });
  });

  it("returns 400 for an empty body", async () => {
    const response = await send("");
    expect(response.status).toBe(400);
    expect((await readJson(response)).error).toBe("invalid_json");
  });

  it("returns 400 for a JSON array", async () => {
    const response = await send("[]");
    expect(response.status).toBe(400);
    expect((await readJson(response)).error).toBe("invalid:body");
  });

  it("returns 400 for a schema error", async () => {
    const body = { ...sampleBody(), type: "question" };
    const response = await send(body);
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:type" });
  });

  it("returns 400 for an unknown key", async () => {
    const response = await send({ ...sampleBody(), extra: true });
    expect(response.status).toBe(400);
    expect((await readJson(response)).error).toBe("unknown_key:extra");
  });

  it("returns 413 for a text-only body of 16385 bytes", async () => {
    const empty = { ...sampleBody(), message: "" };
    const baseLen = new TextEncoder().encode(JSON.stringify(empty)).byteLength;
    const body = { ...empty, message: "m".repeat(16385 - baseLen) };
    expect(new TextEncoder().encode(JSON.stringify(body)).byteLength).toBe(16385);
    const response = await send(body);
    expect(response.status).toBe(413);
    expect(await readJson(response)).toEqual({ ok: false, error: "payload_too_large" });
  });

  it("counts UTF-8 bytes, not characters", async () => {
    // 9000 two-byte characters pass the char cap, but fail the byte cap.
    const body = { ...sampleBody(), message: "é".repeat(9000) };
    const response = await send(body);
    expect(response.status).toBe(413);
  });

  it("returns 413 from the content-length header above the 720896 byte cap", async () => {
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": "720897" },
      body: JSON.stringify(sampleBody()),
    });
    const response = await worker.fetch(request, fakeEnv());
    expect(response.status).toBe(413);
  });

  it("accepts a ~600 KB body when a valid JPEG screenshot is included", async () => {
    const jpeg = buildTinyJpeg({ width: 800, height: 600, targetBytes: 450000 });
    const body = { ...sampleBody(), screenshot: encodeBase64(jpeg) };
    const serializedBytes = new TextEncoder().encode(JSON.stringify(body)).byteLength;
    expect(serializedBytes).toBeGreaterThan(590000);
    expect(serializedBytes).toBeLessThanOrEqual(720896);

    const r2 = createR2Mock();
    const response = await send(body, {}, fakeEnv(true, true, r2.bucket));
    expect(response.status).toBe(201);
    expect(r2.puts).toHaveLength(1);
    expect(r2.puts[0]?.bytes).toEqual(jpeg);
  });

  it("returns 413 when padding pushes the text part over 16384 bytes next to a tiny screenshot", async () => {
    const jpeg = buildTinyJpeg({ width: 10, height: 10 });
    const json = JSON.stringify({ ...sampleBody(), screenshot: encodeBase64(jpeg) });
    const padded = `${json.slice(0, -1)}${" ".repeat(20000)}}`;
    const r2 = createR2Mock();
    const response = await send(padded, {}, fakeEnv(true, true, r2.bucket));
    expect(response.status).toBe(413);
    expect(r2.puts).toHaveLength(0);
  });

  it("returns 413 for a large body that is not JSON", async () => {
    const response = await send("x".repeat(20000));
    expect(response.status).toBe(413);
  });

  it("accepts a max message of escaped emoji plus a max-size screenshot", async () => {
    const jpeg = buildTinyJpeg({ width: 800, height: 600, targetBytes: 460800 });
    const message = "\u{1F600}".repeat(1000);
    const json = JSON.stringify({ ...sampleBody(), message, screenshot: encodeBase64(jpeg) });
    // Escape non-ASCII like a strict encoder would.
    const escaped = json.replace(/[\u{10000}-\u{10FFFF}]/gu, (ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      const hi = Math.floor((cp - 0x10000) / 0x400) + 0xd800;
      const lo = ((cp - 0x10000) % 0x400) + 0xdc00;
      return `\\u${hi.toString(16)}\\u${lo.toString(16)}`;
    });
    expect(new TextEncoder().encode(escaped).byteLength).toBeLessThanOrEqual(720896);
    const response = await send(escaped);
    expect(response.status).toBe(201);
  });
});

describe("app allowlist", () => {
  it("returns 403 for an unknown appId", async () => {
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...sampleBody(), appId: "unknown-app" }),
    });
    const response = await handleFeedback(
      request,
      fakeEnv(),
      lookupFor(undefined),
      defaultGithub(),
    );
    expect(response.status).toBe(403);
    expect(await readJson(response)).toEqual({ ok: false, error: "app_not_allowed" });
  });

  it("returns 403 for a disabled appId", async () => {
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(sampleBody()),
    });
    const response = await handleFeedback(
      request,
      fakeEnv(),
      lookupFor(entry({ enabled: false })),
      defaultGithub(),
    );
    expect(response.status).toBe(403);
    expect(await readJson(response)).toEqual({ ok: false, error: "app_not_allowed" });
  });
});

describe("CORS on POST", () => {
  it("omits CORS headers when the request has no Origin", async () => {
    const response = await send(sampleBody());
    expect(response.status).toBe(201);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(response.headers.get("vary")).toBeNull();
  });

  it("echoes an allowed origin and sets Vary: Origin", async () => {
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ALLOWED_ORIGIN },
      body: JSON.stringify(sampleBody()),
    });
    const response = await handleFeedback(
      request,
      fakeEnv(),
      lookupFor(entry({ origins: [ALLOWED_ORIGIN] })),
      defaultGithub(),
    );
    expect(response.status).toBe(201);
    expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(response.headers.get("vary")).toBe("Origin");
  });

  it("returns 403 for a disallowed origin", async () => {
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example.com" },
      body: JSON.stringify(sampleBody()),
    });
    const response = await handleFeedback(
      request,
      fakeEnv(),
      lookupFor(entry({ origins: [ALLOWED_ORIGIN] })),
      defaultGithub(),
    );
    expect(response.status).toBe(403);
    expect(await readJson(response)).toEqual({ ok: false, error: "origin_not_allowed" });
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("returns 403 for any origin when the app lists none", async () => {
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ALLOWED_ORIGIN },
      body: JSON.stringify(sampleBody()),
    });
    const response = await handleFeedback(
      request,
      fakeEnv(),
      lookupFor(entry({ origins: [] })),
      defaultGithub(),
    );
    expect(response.status).toBe(403);
    expect(await readJson(response)).toEqual({ ok: false, error: "origin_not_allowed" });
  });
});

describe("rate limits", () => {
  it("returns 429 when the install limit fails", async () => {
    const env = fakeEnv(false, true);
    const response = await send(sampleBody(), {}, env);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(await readJson(response)).toEqual({ ok: false, error: "rate_limited" });
    expect((env.RL_INSTALL as unknown as LimiterSpy).keys).toEqual([INSTALL_KEY]);
    // The app limit must not run after the install limit fails.
    expect((env.RL_APP as unknown as LimiterSpy).keys).toEqual([]);
  });

  it("returns 429 when the app limit fails", async () => {
    const env = fakeEnv(true, false);
    const response = await send(sampleBody(), {}, env);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect((env.RL_INSTALL as unknown as LimiterSpy).keys).toEqual([INSTALL_KEY]);
    expect((env.RL_APP as unknown as LimiterSpy).keys).toEqual([APP_ID]);
  });

  it("keeps CORS headers on a 429", async () => {
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ALLOWED_ORIGIN },
      body: JSON.stringify(sampleBody()),
    });
    const response = await handleFeedback(
      request,
      fakeEnv(false, true),
      lookupFor(entry({ origins: [ALLOWED_ORIGIN] })),
      defaultGithub(),
    );
    expect(response.status).toBe(429);
    expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(response.headers.get("vary")).toBe("Origin");
  });
});

describe("issue creation", () => {
  it("returns 201 without issueUrl for a private repo and keeps the email", async () => {
    const mock = githubMock({ isPrivate: true });
    const response = await send(sampleBody(), {}, fakeEnv(), mock.fetchImpl);

    expect(response.status).toBe(201);
    expect(await readJson(response)).toEqual({ ok: true, reportId: validReportId });

    const create = findCall(
      mock.calls,
      (call) => call.method === "POST" && ISSUES_PATH.test(new URL(call.url).pathname),
    );
    expect(create).toBeDefined();
    const sent = JSON.parse(create?.body ?? "{}") as {
      title: string;
      body: string;
      labels: string[];
    };
    expect(sent.title).toBe("Crash on open");
    expect(sent.labels).toEqual(["bug", "from-app", "platform:ios"]);
    expect(sent.body).toContain("Contact: `user@example.com`");
    expect(sent.body).not.toContain(validInstallId);
  });

  it("returns issueUrl for a public repo and drops the email", async () => {
    const mock = githubMock({ isPrivate: false });
    const response = await send(sampleBody(), {}, fakeEnv(), mock.fetchImpl);

    expect(response.status).toBe(201);
    expect(await readJson(response)).toEqual({
      ok: true,
      reportId: validReportId,
      issueUrl: ISSUE_HTML_URL,
    });

    const create = findCall(
      mock.calls,
      (call) => call.method === "POST" && ISSUES_PATH.test(new URL(call.url).pathname),
    );
    const sent = JSON.parse(create?.body ?? "{}") as { body: string };
    expect(sent.body).not.toContain("Contact:");
    expect(sent.body).not.toContain("user@example.com");
  });

  it("creates the issue in the repo from apps.json", async () => {
    const mock = githubMock();
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(sampleBody()),
    });

    const response = await handleFeedback(
      request,
      fakeEnv(),
      lookupFor(entry({ repo: "other-org/ios-app" })),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    const visibility = findCall(
      mock.calls,
      (call) => call.method === "GET" && REPO_PATH.test(new URL(call.url).pathname),
    );
    expect(visibility?.url).toBe("https://api.github.com/repos/other-org/ios-app");
    expect(mock.calls.some((call) => call.url.includes("/repos/other-org/ios-app/issues"))).toBe(
      true,
    );
  });

  it("returns 502 when issue creation fails", async () => {
    const response = await send(
      sampleBody(),
      {},
      fakeEnv(),
      githubMock({ issueStatus: 500 }).fetchImpl,
    );
    expect(response.status).toBe(502);
    expect(await readJson(response)).toEqual({ ok: false, error: "upstream_failed" });
  });

  it("returns 502 on a secondary rate limit", async () => {
    const response = await send(
      sampleBody(),
      {},
      fakeEnv(),
      githubMock({ issueStatus: 403 }).fetchImpl,
    );
    expect(response.status).toBe(502);
    expect(await readJson(response)).toEqual({ ok: false, error: "upstream_failed" });
  });

  it("returns 502 when the app is not installed", async () => {
    const response = await send(
      sampleBody(),
      {},
      fakeEnv(),
      githubMock({ installationStatus: 404 }).fetchImpl,
    );
    expect(response.status).toBe(502);
    expect(await readJson(response)).toEqual({ ok: false, error: "upstream_failed" });
  });

  it("returns 502 when the visibility lookup fails", async () => {
    const response = await send(
      sampleBody(),
      {},
      fakeEnv(),
      githubMock({ visibilityStatus: 500 }).fetchImpl,
    );
    expect(response.status).toBe(502);
    expect(await readJson(response)).toEqual({ ok: false, error: "upstream_failed" });
  });

  it("returns 502 when the private key is invalid", async () => {
    const env = fakeEnv();
    env.GITHUB_APP_PRIVATE_KEY = "";
    const response = await send(sampleBody(), {}, env, githubMock().fetchImpl);
    expect(response.status).toBe(502);
    expect(await readJson(response)).toEqual({ ok: false, error: "upstream_failed" });
  });

  it("keeps CORS headers on a 201", async () => {
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ALLOWED_ORIGIN },
      body: JSON.stringify(sampleBody()),
    });
    const response = await handleFeedback(
      request,
      fakeEnv(),
      lookupFor(entry({ origins: [ALLOWED_ORIGIN] })),
      defaultGithub(),
    );
    expect(response.status).toBe(201);
    expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(response.headers.get("vary")).toBe("Origin");
  });

  it("keeps CORS headers on a 502", async () => {
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ALLOWED_ORIGIN },
      body: JSON.stringify(sampleBody()),
    });
    const response = await handleFeedback(
      request,
      fakeEnv(),
      lookupFor(entry({ origins: [ALLOWED_ORIGIN] })),
      githubMock({ issueStatus: 500 }).fetchImpl,
    );
    expect(response.status).toBe(502);
    expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
  });
});

describe("OPTIONS /v1/feedback preflight", () => {
  it("returns 204 with CORS headers for a known origin", () => {
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "OPTIONS",
      headers: { origin: ALLOWED_ORIGIN },
    });
    const response = handlePreflight(request, (origin) => origin === ALLOWED_ORIGIN);
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(response.headers.get("access-control-allow-methods")).toBe("POST, OPTIONS");
    expect(response.headers.get("access-control-allow-headers")).toBe("content-type");
    expect(response.headers.get("access-control-max-age")).toBe("600");
    expect(response.headers.get("vary")).toBe("Origin");
  });

  it("returns 403 for an unknown origin", async () => {
    const response = await worker.fetch(
      new Request(`${URL_BASE}${PATH}`, {
        method: "OPTIONS",
        headers: { origin: "https://evil.example.com" },
      }),
      fakeEnv(),
    );
    expect(response.status).toBe(403);
    expect(await readJson(response)).toEqual({ ok: false, error: "origin_not_allowed" });
  });

  it("returns 403 without an Origin header", async () => {
    const response = await worker.fetch(
      new Request(`${URL_BASE}${PATH}`, { method: "OPTIONS" }),
      fakeEnv(),
    );
    expect(response.status).toBe(403);
  });
});

describe("routing", () => {
  it("returns 404 for an unknown path", async () => {
    const response = await worker.fetch(new Request(`${URL_BASE}/v1/other`), fakeEnv());
    expect(response.status).toBe(404);
    expect(await readJson(response)).toEqual({ ok: false, error: "not_found" });
  });

  it("returns 404 for the root path", async () => {
    const response = await worker.fetch(new Request(`${URL_BASE}/`), fakeEnv());
    expect(response.status).toBe(404);
  });

  it("returns 405 for GET on the feedback path", async () => {
    const response = await worker.fetch(new Request(`${URL_BASE}${PATH}`), fakeEnv());
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST, OPTIONS");
    expect(await readJson(response)).toEqual({ ok: false, error: "method_not_allowed" });
  });

  it("returns 405 for PUT on the feedback path", async () => {
    const response = await worker.fetch(
      new Request(`${URL_BASE}${PATH}`, { method: "PUT", body: "{}" }),
      fakeEnv(),
    );
    expect(response.status).toBe(405);
  });

  it("responds with JSON content type on errors", async () => {
    const response = await worker.fetch(new Request(`${URL_BASE}/nope`), fakeEnv());
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
  });
});

describe("review regressions", () => {
  it("returns 413 for a chunked body over 720896 bytes with no Content-Length", async () => {
    const chunk = new TextEncoder().encode("x".repeat(4096));
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 190) {
          controller.close();
          return;
        }
        sent += 1;
        controller.enqueue(chunk);
      },
    });
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect(request.headers.get("content-length")).toBeNull();
    const response = await handleFeedback(request, fakeEnv(), undefined, defaultGithub());
    expect(response.status).toBe(413);
    // The reader stops at the cap, before the last chunk.
    expect(sent).toBeLessThan(190);
  });

  it("evicts a rejected cached token and retries once on 401", async () => {
    let issueCalls = 0;
    let tokenCalls = 0;
    const mock = createFetchMock((url, init) => {
      const path = url.pathname;
      if (INSTALLATION_PATH.test(path)) {
        return jsonResponse(200, { id: 42 });
      }
      if (TOKEN_PATH.test(path)) {
        tokenCalls += 1;
        return jsonResponse(200, {
          token: `ghs_${tokenCalls}`,
          expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        });
      }
      if ((init.method ?? "GET") === "GET" && REPO_PATH.test(path)) {
        return jsonResponse(200, { private: true });
      }
      if (init.method === "POST" && ISSUES_PATH.test(path)) {
        issueCalls += 1;
        if (issueCalls === 1) {
          return jsonResponse(401, { message: "Bad credentials" });
        }
        return jsonResponse(201, { number: 7, html_url: ISSUE_HTML_URL, labels: [] });
      }
      return jsonResponse(200, []);
    });

    const response = await send(sampleBody(), {}, fakeEnv(), mock.fetchImpl);
    expect(response.status).toBe(201);
    expect(issueCalls).toBe(2);
    expect(tokenCalls).toBe(2);
  });

  it("returns 502 when GitHub rejects the issue with 422", async () => {
    const mock = githubMock({ issueStatus: 422 });
    const response = await send(sampleBody(), {}, fakeEnv(), mock.fetchImpl);
    expect(response.status).toBe(502);
  });

  it("returns 502 when a GitHub call aborts on timeout", async () => {
    const mock = createFetchMock(() => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    const response = await send(sampleBody(), {}, fakeEnv(), mock.fetchImpl);
    expect(response.status).toBe(502);
  });

  it("sends an abort signal on every GitHub call", async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    const inner = githubMock();
    const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal);
      return inner.fetchImpl(input, init);
    }) as typeof fetch;
    const response = await send(sampleBody(), {}, fakeEnv(), fetchImpl);
    expect(response.status).toBe(201);
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every((signal) => signal instanceof AbortSignal)).toBe(true);
  });
});

describe("screenshots", () => {
  it("stores the JPEG in R2 for a private repo and puts its URL in the issue body", async () => {
    const jpeg = buildTinyJpeg({ width: 320, height: 240 });
    const r2 = createR2Mock();
    const mock = githubMock({ isPrivate: true });
    const response = await send(
      { ...sampleBody(), screenshot: encodeBase64(jpeg) },
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    expect(r2.puts).toHaveLength(1);
    const put = r2.puts[0];
    expect(put).toBeDefined();
    expect(put?.key).toMatch(/^shots\/[0-9a-f]{32}\.jpg$/);
    expect(put?.bytes).toEqual(jpeg);
    expect(put?.httpMetadata).toEqual({ contentType: "image/jpeg" });
    expect(put?.customMetadata).toEqual({ appId: APP_ID, reportId: validReportId });

    const hex = put?.key.slice("shots/".length, -".jpg".length);
    const create = findCall(
      mock.calls,
      (call) => call.method === "POST" && ISSUES_PATH.test(new URL(call.url).pathname),
    );
    const sent = JSON.parse(create?.body ?? "{}") as { body: string };
    expect(sent.body).toContain(
      `**Screenshot**\n\n![Screenshot](https://feedback.example.com/v1/s/${hex}.jpg)`,
    );
  });

  it("drops the screenshot for a public repo without touching R2", async () => {
    const jpeg = buildTinyJpeg({ width: 320, height: 240 });
    const r2 = createR2Mock();
    const mock = githubMock({ isPrivate: false });
    const response = await send(
      { ...sampleBody(), screenshot: encodeBase64(jpeg) },
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    expect(r2.puts).toHaveLength(0);
    expect(r2.objects.size).toBe(0);

    const create = findCall(
      mock.calls,
      (call) => call.method === "POST" && ISSUES_PATH.test(new URL(call.url).pathname),
    );
    const sent = JSON.parse(create?.body ?? "{}") as { body: string };
    expect(sent.body).not.toContain("**Screenshot**");
    expect(sent.body).not.toContain("![Screenshot]");
  });

  it("files the issue without the image when R2 put fails", async () => {
    const jpeg = buildTinyJpeg({ width: 100, height: 100 });
    const r2 = createR2Mock({ failPut: true });
    const mock = githubMock({ isPrivate: true });
    const response = await send(
      { ...sampleBody(), screenshot: encodeBase64(jpeg) },
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    const create = findCall(
      mock.calls,
      (call) => call.method === "POST" && ISSUES_PATH.test(new URL(call.url).pathname),
    );
    const sent = JSON.parse(create?.body ?? "{}") as { body: string };
    expect(sent.body).toContain("could not be stored");
    expect(sent.body).not.toContain("![Screenshot]");
  });

  it("files the issue without the image when SCREENSHOT_BASE_URL is not https", async () => {
    const jpeg = buildTinyJpeg({ width: 100, height: 100 });
    const r2 = createR2Mock();
    const mock = githubMock({ isPrivate: true });
    const env = { ...fakeEnv(true, true, r2.bucket), SCREENSHOT_BASE_URL: "" };
    const response = await send(
      { ...sampleBody(), screenshot: encodeBase64(jpeg) },
      {},
      env,
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    expect(r2.puts).toHaveLength(0);
    const create = findCall(
      mock.calls,
      (call) => call.method === "POST" && ISSUES_PATH.test(new URL(call.url).pathname),
    );
    const sent = JSON.parse(create?.body ?? "{}") as { body: string };
    expect(sent.body).toContain("could not be stored");
  });

  it("keeps the R2 object when the issue call fails without a definite answer", async () => {
    const jpeg = buildTinyJpeg({ width: 100, height: 100 });
    const r2 = createR2Mock();
    const base = githubMock({ isPrivate: true });
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : (input as Request).url);
      if (init?.method === "POST" && ISSUES_PATH.test(url.pathname)) {
        throw new TypeError("network lost");
      }
      return base.fetchImpl(input, init);
    };
    const response = await send(
      { ...sampleBody(), screenshot: encodeBase64(jpeg) },
      {},
      fakeEnv(true, true, r2.bucket),
      fetchImpl,
    );

    expect(response.status).toBe(502);
    expect(r2.puts).toHaveLength(1);
    expect(r2.deletes).toHaveLength(0);
  });

  it("deletes the uploaded R2 object and returns 502 when issue creation fails", async () => {
    const jpeg = buildTinyJpeg({ width: 100, height: 100 });
    const r2 = createR2Mock();
    const mock = githubMock({ isPrivate: true, issueStatus: 500 });
    const response = await send(
      { ...sampleBody(), screenshot: encodeBase64(jpeg) },
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(502);
    expect(await readJson(response)).toEqual({ ok: false, error: "upstream_failed" });
    expect(r2.puts).toHaveLength(1);
    expect(r2.deletes).toEqual([r2.puts[0]?.key ?? ""]);
    expect(r2.objects.size).toBe(0);
  });

  it("ignores R2 delete errors when cleaning up after issue creation failure", async () => {
    const jpeg = buildTinyJpeg({ width: 100, height: 100 });
    const r2 = createR2Mock({ failDelete: true });
    const mock = githubMock({ isPrivate: true, issueStatus: 500 });
    const response = await send(
      { ...sampleBody(), screenshot: encodeBase64(jpeg) },
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(502);
    expect(await readJson(response)).toEqual({ ok: false, error: "upstream_failed" });
    expect(r2.deletes).toHaveLength(1);
  });

  it("does not leak a second R2 object on 401 retry", async () => {
    let issueCalls = 0;
    const mock = createFetchMock((url, init) => {
      const path = url.pathname;
      if (INSTALLATION_PATH.test(path)) {
        return jsonResponse(200, { id: 42 });
      }
      if (TOKEN_PATH.test(path)) {
        return jsonResponse(200, {
          token: "ghs_fresh",
          expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        });
      }
      if ((init.method ?? "GET") === "GET" && REPO_PATH.test(path)) {
        return jsonResponse(200, { private: true });
      }
      if (init.method === "POST" && ISSUES_PATH.test(path)) {
        issueCalls += 1;
        if (issueCalls === 1) {
          return jsonResponse(401, { message: "Bad credentials" });
        }
        return jsonResponse(201, { number: 7, html_url: ISSUE_HTML_URL, labels: [] });
      }
      return jsonResponse(200, []);
    });

    const jpeg = buildTinyJpeg({ width: 120, height: 80 });
    const r2 = createR2Mock();
    const response = await send(
      { ...sampleBody(), screenshot: encodeBase64(jpeg) },
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    expect(issueCalls).toBe(2);
    expect(r2.puts).toHaveLength(1);
    expect(r2.deletes).toHaveLength(0);
    expect(r2.objects.size).toBe(1);
  });
});

describe("GET and HEAD /v1/s/:key.jpg", () => {
  const HEX = "0123456789abcdef0123456789abcdef";

  it("serves the stored JPEG with exact security and cache headers on GET", async () => {
    const jpeg = buildTinyJpeg({ width: 200, height: 100 });
    const r2 = createR2Mock();
    await r2.bucket.put(`shots/${HEX}.jpg`, jpeg, { httpMetadata: { contentType: "image/jpeg" } });

    const response = await worker.fetch(
      new Request(`${URL_BASE}/v1/s/${HEX}.jpg`, { method: "GET" }),
      fakeEnv(true, true, r2.bucket),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).toBe("private, max-age=86400");
    expect(response.headers.get("content-length")).toBe(String(jpeg.byteLength));
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(jpeg);
  });

  it("serves headers with an empty body on HEAD", async () => {
    const jpeg = buildTinyJpeg({ width: 200, height: 100 });
    const r2 = createR2Mock();
    await r2.bucket.put(`shots/${HEX}.jpg`, jpeg, { httpMetadata: { contentType: "image/jpeg" } });

    const response = await worker.fetch(
      new Request(`${URL_BASE}/v1/s/${HEX}.jpg`, { method: "HEAD" }),
      fakeEnv(true, true, r2.bucket),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).toBe("private, max-age=86400");
    expect(response.headers.get("content-length")).toBe(String(jpeg.byteLength));
    expect(response.headers.get("etag")).toBe(`"etag-shots/${HEX}.jpg"`);
    expect((await response.arrayBuffer()).byteLength).toBe(0);
    expect(r2.heads).toEqual([`shots/${HEX}.jpg`]);
    expect(r2.gets).toHaveLength(0);
  });

  it("returns 404 JSON when the key does not exist in R2", async () => {
    const response = await worker.fetch(
      new Request(`${URL_BASE}/v1/s/${HEX}.jpg`, { method: "GET" }),
      fakeEnv(),
    );

    expect(response.status).toBe(404);
    expect(await readJson(response)).toEqual({ ok: false, error: "not_found" });
  });

  it("returns 405 with allow GET, HEAD for other methods", async () => {
    for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
      const response = await worker.fetch(
        new Request(`${URL_BASE}/v1/s/${HEX}.jpg`, { method }),
        fakeEnv(),
      );
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET, HEAD");
      expect(await readJson(response)).toEqual({ ok: false, error: "method_not_allowed" });
    }
  });

  it("returns 404 for malformed screenshot paths without querying R2", async () => {
    const r2 = createR2Mock();
    const badPaths = [
      `/v1/s/${HEX.toUpperCase()}.jpg`,
      `/v1/s/${HEX.slice(0, 31)}.jpg`,
      `/v1/s/${HEX}0.jpg`,
      `/v1/s/${HEX}.png`,
      `/v1/s/${HEX}`,
      "/v1/s/not-hex-at-all-0123456789abcdef.jpg",
      "/v1/s/",
    ];

    for (const badPath of badPaths) {
      const response = await worker.fetch(
        new Request(`${URL_BASE}${badPath}`, { method: "GET" }),
        fakeEnv(true, true, r2.bucket),
      );
      expect(response.status).toBe(404);
      expect(await readJson(response)).toEqual({ ok: false, error: "not_found" });
    }
    expect(r2.gets).toHaveLength(0);
  });
});
