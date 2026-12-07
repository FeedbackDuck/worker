import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AppEntry, AppLookup } from "../src/apps";
import type { Env } from "../src/env";
import { clearTokenCache } from "../src/github/app-auth";
import worker, { handleFeedback, handlePreflight } from "../src/index";
import { MAX_BODY_BYTES } from "../src/multipart";
import { base, validInstallId, validReportId } from "./fixtures";
import {
  createFetchMock,
  type FetchCall,
  generateTestPrivateKeyPem,
  jsonResponse,
} from "./helpers/github";
import { buildTinyJpeg } from "./helpers/jpeg";
import { buildM4a } from "./helpers/m4a";
import { buildMp4 } from "./helpers/mp4";
import {
  audioPart,
  buildMultipart,
  type PartInput,
  reportPart,
  screenshotPart,
  videoPart,
} from "./helpers/multipart";
import { createR2Mock } from "./helpers/r2";

const URL_BASE = "https://feedback.example.com";
const PATH = "/v2/feedback";
const APP_ID = "my-app";
const ALLOWED_ORIGIN = "https://app.example.com";
const INSTALL_KEY = `${APP_ID}:AbCdEfGh0123456789_-`;
const ISSUE_HTML_URL = "https://github.com/example-org/my-app/issues/7";
const HEX = "0123456789abcdef0123456789abcdef";

let privateKeyPem = "";

beforeAll(async () => {
  privateKeyPem = await generateTestPrivateKeyPem();
});

beforeEach(() => {
  clearTokenCache();
});

// A mutable copy of a valid report used by handler tests.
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
    MEDIA_BASE_URL: "https://feedback.example.com",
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
  parts: PartInput[],
  init: RequestInit = {},
  env: Env = fakeEnv(),
  fetchImpl: typeof fetch = defaultGithub(),
): Promise<Response> {
  const { body, contentType } = buildMultipart(parts);
  const request = new Request(`${URL_BASE}${PATH}`, {
    method: "POST",
    headers: {
      "content-type": contentType,
      ...(init.headers as Record<string, string> | undefined),
    },
    body,
    ...init,
  });
  return handleFeedback(request, env, lookupFor(entry()), fetchImpl);
}

function sendReport(
  report: unknown,
  extra: PartInput[] = [],
  init: RequestInit = {},
  env: Env = fakeEnv(),
  fetchImpl: typeof fetch = defaultGithub(),
): Promise<Response> {
  return send([reportPart(report), ...extra], init, env, fetchImpl);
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

function issueBody(mock: ReturnType<typeof createFetchMock>): string {
  const create = findCall(
    mock.calls,
    (call) => call.method === "POST" && ISSUES_PATH.test(new URL(call.url).pathname),
  );
  const sent = JSON.parse(create?.body ?? "{}") as { body?: string };
  return sent.body ?? "";
}

function issueTitle(mock: ReturnType<typeof createFetchMock>): string {
  const create = findCall(
    mock.calls,
    (call) => call.method === "POST" && ISSUES_PATH.test(new URL(call.url).pathname),
  );
  const sent = JSON.parse(create?.body ?? "{}") as { title?: string };
  return sent.title ?? "";
}

describe("POST /v2/feedback contract", () => {
  it("returns 201 for multipart parts", async () => {
    const response = await sendReport(sampleBody());
    expect(response.status).toBe(201);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await readJson(response)).toEqual({ ok: true, reportId: validReportId });
  });

  it("returns 201 after trimming a padded message", async () => {
    const body = sampleBody();
    body.message = `   ${"m".repeat(10)}   `;
    const response = await sendReport(body);
    expect(response.status).toBe(201);
  });

  it("returns 415 for a JSON body", async () => {
    const response = await worker.fetch(
      new Request(`${URL_BASE}${PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(sampleBody()),
      }),
      fakeEnv(),
    );
    expect(response.status).toBe(415);
    expect(await readJson(response)).toEqual({ ok: false, error: "unsupported_media_type" });
  });

  it("returns 415 without a content type", async () => {
    const response = await worker.fetch(
      new Request(`${URL_BASE}${PATH}`, { method: "POST", body: "x" }),
      fakeEnv(),
    );
    expect(response.status).toBe(415);
  });

  it("returns 400 for a malformed multipart body", async () => {
    const response = await worker.fetch(
      new Request(`${URL_BASE}${PATH}`, {
        method: "POST",
        headers: { "content-type": "multipart/form-data" },
        body: "",
      }),
      fakeEnv(),
    );
    expect(response.status).toBe(400);
    expect((await readJson(response)).ok).toBe(false);
  });

  it("returns 400 for an invalid report", async () => {
    const response = await send([
      { name: "report", value: "{not json", contentType: "application/json" },
    ]);
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid_json" });
  });

  it("returns 400 for a JSON array report", async () => {
    const response = await sendReport([]);
    expect(response.status).toBe(400);
    expect((await readJson(response)).error).toBe("invalid:body");
  });

  it("returns 400 for a schema error", async () => {
    const response = await sendReport({ ...sampleBody(), type: "question" });
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:type" });
  });

  it("returns 400 for an unknown report key", async () => {
    const response = await sendReport({ ...sampleBody(), extra: true });
    expect(response.status).toBe(400);
    expect((await readJson(response)).error).toBe("unknown_key:extra");
  });

  it("returns 400 for the removed screenshot key in the report", async () => {
    const response = await sendReport({ ...sampleBody(), screenshot: "AAAA" });
    expect(response.status).toBe(400);
    expect((await readJson(response)).error).toBe("unknown_key:screenshot");
  });

  it("returns 400 for an unknown part name", async () => {
    const response = await send([reportPart(sampleBody()), { name: "log", value: "x" }]);
    expect(response.status).toBe(400);
    expect((await readJson(response)).error).toBe("unknown_part");
  });

  it("returns 400 for a duplicate part", async () => {
    const response = await send([reportPart(sampleBody()), reportPart(sampleBody())]);
    expect(response.status).toBe(400);
    expect((await readJson(response)).error).toBe("duplicate_part:report");
  });

  it("returns 400 when the report part is missing", async () => {
    const response = await send([]);
    expect(response.status).toBe(400);
    expect((await readJson(response)).error).toBe("missing:report");
  });

  it("returns 413 from the content-length header above the body cap", async () => {
    const response = await worker.fetch(
      new Request(`${URL_BASE}${PATH}`, {
        method: "POST",
        headers: {
          "content-type": "multipart/form-data; boundary=x",
          "content-length": String(MAX_BODY_BYTES + 1),
        },
        body: "x",
      }),
      fakeEnv(),
    );
    expect(response.status).toBe(413);
    expect(await readJson(response)).toEqual({ ok: false, error: "payload_too_large" });
  });

  it("returns 413 for a report part over 16384 bytes", async () => {
    const body = sampleBody();
    body.message = "m".repeat(17000);
    const { body: bytes, contentType } = buildMultipart([reportPart(body)]);
    expect(bytes.byteLength).toBeGreaterThan(16384);
    expect(bytes.byteLength).toBeLessThan(MAX_BODY_BYTES);
    const response = await sendReport(body);
    expect(response.status).toBe(413);
    expect(contentType).toContain("multipart/form-data");
  });

  it("returns 400 for an empty message without audio", async () => {
    const response = await sendReport({ ...sampleBody(), message: "" });
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:message" });
  });

  it("accepts an audio-only report", async () => {
    const audio = buildM4a({ timescale: 1000, duration: 3000 });
    const body = sampleBody();
    body.message = "";
    delete body.title;
    const response = await sendReport(body, [audioPart(audio)]);
    expect(response.status).toBe(201);
  });

  it("returns 413 for a chunked body over the body cap with no Content-Length", async () => {
    const chunk = new TextEncoder().encode("x".repeat(4096));
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 1400) {
          controller.close();
          return;
        }
        sent += 1;
        controller.enqueue(chunk);
      },
    });
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect(request.headers.get("content-length")).toBeNull();
    const response = await handleFeedback(request, fakeEnv(), undefined, defaultGithub());
    expect(response.status).toBe(413);
    // The reader stops at the cap, before the last chunk.
    expect(sent).toBeLessThan(1400);
  });

  it("computes the body cap from the part caps", () => {
    expect(MAX_BODY_BYTES).toBe(460800 + 524288 + 4194304 + 65536);
    expect(MAX_BODY_BYTES).toBe(5244928);
  });
});

describe("binary parts", () => {
  it("accepts a JPEG screenshot part", async () => {
    const jpeg = buildTinyJpeg({ width: 640, height: 480, targetBytes: 430000 });
    const r2 = createR2Mock();
    const response = await sendReport(
      sampleBody(),
      [screenshotPart(jpeg)],
      {},
      fakeEnv(true, true, r2.bucket),
    );
    expect(response.status).toBe(201);
    expect(r2.puts).toHaveLength(1);
    expect(r2.puts[0]?.bytes).toEqual(jpeg);
  });

  it.each([
    ["wrong part type", buildTinyJpeg(), "image/png"],
    ["not a JPEG", new TextEncoder().encode("not-a-jpeg"), "image/jpeg"],
    ["empty bytes", new Uint8Array(0), "image/jpeg"],
    ["over 460800 bytes", buildTinyJpeg({ targetBytes: 460801 }), "image/jpeg"],
    ["2049 px", buildTinyJpeg({ width: 100, height: 2049 }), "image/jpeg"],
  ])("returns 400 invalid:screenshot for %s", async (_name, bytes, type) => {
    const response = await sendReport(sampleBody(), [screenshotPart(bytes, type)]);
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:screenshot" });
  });

  it.each([
    ["bad brand", buildM4a({ brand: "qt  " }), "audio/mp4"],
    ["no moov", buildM4a({ omitMoov: true }), "audio/mp4"],
    ["126 s", buildM4a({ timescale: 1000, duration: 126000 }), "audio/mp4"],
    ["over 524288 bytes", buildM4a({ padTo: 524289 }), "audio/mp4"],
    ["wrong part type", buildM4a(), "audio/aac"],
    ["empty bytes", new Uint8Array(0), "audio/mp4"],
  ])("returns 400 invalid:audio for %s", async (_name, bytes, type) => {
    const response = await sendReport(sampleBody(), [audioPart(bytes, type)]);
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:audio" });
  });

  it.each([
    ["hevc sample entry", buildMp4({ codec: "hvc1" }), "video/mp4"],
    ["wrong ftyp", buildMp4({ ftypType: "free" }), "video/mp4"],
    ["40 s", buildMp4({ timescale: 1000, duration: 40000 }), "video/mp4"],
    ["over 4194304 bytes", buildMp4({ padTo: 4194305 }), "video/mp4"],
    ["wrong part type", buildMp4(), "video/quicktime"],
    ["empty bytes", new Uint8Array(0), "video/mp4"],
    ["garbage bytes", new TextEncoder().encode("not-an-mp4"), "video/mp4"],
  ])("returns 400 invalid:video for %s", async (_name, bytes, type) => {
    const response = await sendReport(sampleBody(), [videoPart(bytes, type)]);
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:video" });
  });
});

describe("app allowlist", () => {
  it("returns 403 for an unknown appId", async () => {
    const { body, contentType } = buildMultipart([reportPart(sampleBody())]);
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": contentType },
      body,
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
    const { body, contentType } = buildMultipart([reportPart(sampleBody())]);
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": contentType },
      body,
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
    const response = await sendReport(sampleBody());
    expect(response.status).toBe(201);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(response.headers.get("vary")).toBeNull();
  });

  it("echoes an allowed origin and sets Vary: Origin", async () => {
    const { body, contentType } = buildMultipart([reportPart(sampleBody())]);
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": contentType, origin: ALLOWED_ORIGIN },
      body,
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
    const { body, contentType } = buildMultipart([reportPart(sampleBody())]);
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": contentType, origin: "https://evil.example.com" },
      body,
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
    const { body, contentType } = buildMultipart([reportPart(sampleBody())]);
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": contentType, origin: ALLOWED_ORIGIN },
      body,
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
    const response = await sendReport(sampleBody(), [], {}, env);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(await readJson(response)).toEqual({ ok: false, error: "rate_limited" });
    expect((env.RL_INSTALL as unknown as LimiterSpy).keys).toEqual([INSTALL_KEY]);
    // The app limit must not run after the install limit fails.
    expect((env.RL_APP as unknown as LimiterSpy).keys).toEqual([]);
  });

  it("returns 429 when the app limit fails", async () => {
    const env = fakeEnv(true, false);
    const response = await sendReport(sampleBody(), [], {}, env);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect((env.RL_INSTALL as unknown as LimiterSpy).keys).toEqual([INSTALL_KEY]);
    expect((env.RL_APP as unknown as LimiterSpy).keys).toEqual([APP_ID]);
  });

  it("keeps CORS headers on a 429", async () => {
    const { body, contentType } = buildMultipart([reportPart(sampleBody())]);
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": contentType, origin: ALLOWED_ORIGIN },
      body,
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
    const response = await sendReport(sampleBody(), [], {}, fakeEnv(), mock.fetchImpl);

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
    const response = await sendReport(sampleBody(), [], {}, fakeEnv(), mock.fetchImpl);

    expect(response.status).toBe(201);
    expect(await readJson(response)).toEqual({
      ok: true,
      reportId: validReportId,
      issueUrl: ISSUE_HTML_URL,
    });

    const body = issueBody(mock);
    expect(body).not.toContain("Contact:");
    expect(body).not.toContain("user@example.com");
  });

  it("creates the issue in the repo from apps.json", async () => {
    const mock = githubMock();
    const { body, contentType } = buildMultipart([reportPart(sampleBody())]);
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": contentType },
      body,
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
    const response = await sendReport(
      sampleBody(),
      [],
      {},
      fakeEnv(),
      githubMock({ issueStatus: 500 }).fetchImpl,
    );
    expect(response.status).toBe(502);
    expect(await readJson(response)).toEqual({ ok: false, error: "upstream_failed" });
  });

  it("returns 502 on a secondary rate limit", async () => {
    const response = await sendReport(
      sampleBody(),
      [],
      {},
      fakeEnv(),
      githubMock({ issueStatus: 403 }).fetchImpl,
    );
    expect(response.status).toBe(502);
  });

  it("returns 502 when the app is not installed", async () => {
    const response = await sendReport(
      sampleBody(),
      [],
      {},
      fakeEnv(),
      githubMock({ installationStatus: 404 }).fetchImpl,
    );
    expect(response.status).toBe(502);
  });

  it("returns 502 when the visibility lookup fails", async () => {
    const response = await sendReport(
      sampleBody(),
      [],
      {},
      fakeEnv(),
      githubMock({ visibilityStatus: 500 }).fetchImpl,
    );
    expect(response.status).toBe(502);
  });

  it("returns 502 when the private key is invalid", async () => {
    const env = fakeEnv();
    env.GITHUB_APP_PRIVATE_KEY = "";
    const response = await sendReport(sampleBody(), [], {}, env, githubMock().fetchImpl);
    expect(response.status).toBe(502);
  });

  it("keeps CORS headers on a 201", async () => {
    const { body, contentType } = buildMultipart([reportPart(sampleBody())]);
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": contentType, origin: ALLOWED_ORIGIN },
      body,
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
    const { body, contentType } = buildMultipart([reportPart(sampleBody())]);
    const request = new Request(`${URL_BASE}${PATH}`, {
      method: "POST",
      headers: { "content-type": contentType, origin: ALLOWED_ORIGIN },
      body,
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

  it("adds the dictated marker to the issue body", async () => {
    const mock = githubMock({ isPrivate: true });
    await sendReport({ ...sampleBody(), dictated: true }, [], {}, fakeEnv(), mock.fetchImpl);
    expect(issueBody(mock)).toContain("<!-- feedback-duck dictated -->");
  });
});

describe("OPTIONS /v2/feedback preflight", () => {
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
  it("returns 404 for the removed v1 endpoint", async () => {
    const response = await worker.fetch(new Request(`${URL_BASE}/v1/feedback`), fakeEnv());
    expect(response.status).toBe(404);
    expect(await readJson(response)).toEqual({ ok: false, error: "not_found" });
  });

  it("returns 404 for a removed v1 screenshot path", async () => {
    const r2 = createR2Mock();
    const response = await worker.fetch(
      new Request(`${URL_BASE}/v1/s/${HEX}.jpg`),
      fakeEnv(true, true, r2.bucket),
    );
    expect(response.status).toBe(404);
    expect(r2.gets).toHaveLength(0);
  });

  it("returns 404 for an unknown path", async () => {
    const response = await worker.fetch(new Request(`${URL_BASE}/v2/other`), fakeEnv());
    expect(response.status).toBe(404);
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

    const response = await sendReport(sampleBody(), [], {}, fakeEnv(), mock.fetchImpl);
    expect(response.status).toBe(201);
    expect(issueCalls).toBe(2);
    expect(tokenCalls).toBe(2);
  });

  it("returns 502 when GitHub rejects the issue with 422", async () => {
    const response = await sendReport(
      sampleBody(),
      [],
      {},
      fakeEnv(),
      githubMock({ issueStatus: 422 }).fetchImpl,
    );
    expect(response.status).toBe(502);
  });

  it("returns 502 when a GitHub call aborts on timeout", async () => {
    const mock = createFetchMock(() => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    const response = await sendReport(sampleBody(), [], {}, fakeEnv(), mock.fetchImpl);
    expect(response.status).toBe(502);
  });

  it("sends an abort signal on every GitHub call", async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    const inner = githubMock();
    const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal);
      return inner.fetchImpl(input, init);
    }) as typeof fetch;
    const response = await sendReport(sampleBody(), [], {}, fakeEnv(), fetchImpl);
    expect(response.status).toBe(201);
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every((signal) => signal instanceof AbortSignal)).toBe(true);
  });
});

describe("screenshots", () => {
  it("stores the JPEG for a private repo and links it from /v2/s/", async () => {
    const jpeg = buildTinyJpeg({ width: 320, height: 240 });
    const r2 = createR2Mock();
    const mock = githubMock({ isPrivate: true });
    const response = await sendReport(
      sampleBody(),
      [screenshotPart(jpeg)],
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
    expect(issueBody(mock)).toContain(
      `**Screenshot**\n\n![Screenshot](https://feedback.example.com/v2/s/${hex}.jpg)`,
    );
  });

  it("drops the screenshot for a public repo without touching R2", async () => {
    const jpeg = buildTinyJpeg({ width: 320, height: 240 });
    const r2 = createR2Mock();
    const mock = githubMock({ isPrivate: false });
    const response = await sendReport(
      sampleBody(),
      [screenshotPart(jpeg)],
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    expect(r2.puts).toHaveLength(0);
    expect(r2.objects.size).toBe(0);

    const body = issueBody(mock);
    expect(body).not.toContain("**Screenshot**");
    expect(body).not.toContain("![Screenshot]");
  });

  it("files the issue without the image when the screenshot R2 put fails", async () => {
    const jpeg = buildTinyJpeg({ width: 100, height: 100 });
    const r2 = createR2Mock({ failPutFor: (key) => key.startsWith("shots/") });
    const mock = githubMock({ isPrivate: true });
    const response = await sendReport(
      sampleBody(),
      [screenshotPart(jpeg)],
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    const body = issueBody(mock);
    expect(body).toContain("could not be stored");
    expect(body).not.toContain("![Screenshot]");
  });

  it("files the issue without media when MEDIA_BASE_URL is not https", async () => {
    const jpeg = buildTinyJpeg({ width: 100, height: 100 });
    const r2 = createR2Mock();
    const mock = githubMock({ isPrivate: true });
    const env = { ...fakeEnv(true, true, r2.bucket), MEDIA_BASE_URL: "" };
    const response = await sendReport(
      sampleBody(),
      [screenshotPart(jpeg)],
      {},
      env,
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    expect(r2.puts).toHaveLength(0);
    expect(issueBody(mock)).toContain("could not be stored");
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
    const response = await sendReport(
      sampleBody(),
      [screenshotPart(jpeg)],
      {},
      fakeEnv(true, true, r2.bucket),
      fetchImpl,
    );

    expect(response.status).toBe(502);
    expect(r2.puts).toHaveLength(1);
    expect(r2.deletes).toHaveLength(0);
  });

  it("deletes both uploaded objects and returns 502 when issue creation fails", async () => {
    const jpeg = buildTinyJpeg({ width: 100, height: 100 });
    const audio = buildM4a();
    const r2 = createR2Mock();
    const mock = githubMock({ isPrivate: true, issueStatus: 500 });
    const response = await sendReport(
      sampleBody(),
      [screenshotPart(jpeg), audioPart(audio)],
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(502);
    expect(await readJson(response)).toEqual({ ok: false, error: "upstream_failed" });
    expect(r2.puts).toHaveLength(2);
    expect(r2.deletes.sort()).toEqual(r2.puts.map((put) => put.key).sort());
    expect(r2.objects.size).toBe(0);
  });

  it("ignores R2 delete errors when cleaning up after issue creation failure", async () => {
    const jpeg = buildTinyJpeg({ width: 100, height: 100 });
    const r2 = createR2Mock({ failDelete: true });
    const mock = githubMock({ isPrivate: true, issueStatus: 500 });
    const response = await sendReport(
      sampleBody(),
      [screenshotPart(jpeg)],
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(502);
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
    const response = await sendReport(
      sampleBody(),
      [screenshotPart(jpeg)],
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

  it("does not leak a second video object on 401 retry", async () => {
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

    const r2 = createR2Mock();
    const response = await sendReport(
      sampleBody(),
      [videoPart(buildMp4({ timescale: 1000, duration: 24000 }))],
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    expect(issueCalls).toBe(2);
    expect(r2.puts).toHaveLength(1);
    expect(r2.deletes).toHaveLength(0);
    expect([...r2.objects.keys()][0]).toMatch(/^video\/[0-9a-f]+\.mp4$/);
  });
});

describe("voice notes", () => {
  it("stores the audio in R2 and links it from /v2/a/", async () => {
    const audio = buildM4a({ timescale: 1000, duration: 65000 });
    const r2 = createR2Mock();
    const mock = githubMock({ isPrivate: true });
    const response = await sendReport(
      sampleBody(),
      [audioPart(audio)],
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    expect(r2.puts).toHaveLength(1);
    const put = r2.puts[0];
    expect(put?.key).toMatch(/^voice\/[0-9a-f]{32}\.m4a$/);
    expect(put?.bytes).toEqual(audio);
    expect(put?.httpMetadata).toEqual({ contentType: "audio/mp4" });

    const hex = put?.key.slice("voice/".length, -".m4a".length);
    const body = issueBody(mock);
    expect(body).toContain(`[Voice note (1:05)](https://feedback.example.com/v2/a/${hex}.m4a)`);
    expect(body).toMatch(/expires \d{4}-\d{2}-\d{2}/);
  });

  it("uses the voice note title for an audio-only private report", async () => {
    const audio = buildM4a({ timescale: 1000, duration: 125000 });
    const mock = githubMock({ isPrivate: true });
    const body = sampleBody();
    body.message = "";
    delete body.title;
    const response = await sendReport(body, [audioPart(audio)], {}, fakeEnv(), mock.fetchImpl);

    expect(response.status).toBe(201);
    expect(issueTitle(mock)).toBe("Bug: Voice note (2:05)");
  });

  it("files the issue without the audio when the audio R2 put fails", async () => {
    const audio = buildM4a();
    const jpeg = buildTinyJpeg({ width: 100, height: 100 });
    const r2 = createR2Mock({ failPutFor: (key) => key.startsWith("voice/") });
    const mock = githubMock({ isPrivate: true });
    const response = await sendReport(
      sampleBody(),
      [screenshotPart(jpeg), audioPart(audio)],
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    expect(r2.puts.map((put) => put.key)).toEqual([expect.stringMatching(/^shots\//)]);
    const body = issueBody(mock);
    expect(body).toContain("_The app sent a voice note, but it could not be stored._");
    expect(body).not.toContain("Voice note (");
    expect(body).toContain("![Screenshot]");
  });

  it("drops the audio for a public repo without touching R2", async () => {
    const audio = buildM4a();
    const r2 = createR2Mock();
    const mock = githubMock({ isPrivate: false });
    const response = await sendReport(
      sampleBody(),
      [audioPart(audio)],
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    expect(r2.puts).toHaveLength(0);
    expect(issueBody(mock)).not.toContain("Voice note");
  });

  it("rejects an audio-only report for a public repo without storing anything", async () => {
    const audio = buildM4a();
    const r2 = createR2Mock();
    const mock = githubMock({ isPrivate: false });
    const body = sampleBody();
    body.message = "";
    delete body.title;
    const response = await sendReport(
      body,
      [audioPart(audio)],
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:message" });
    expect(r2.puts).toHaveLength(0);
    expect(r2.objects.size).toBe(0);
  });
});

describe("screen videos", () => {
  it("stores the video in R2 and links it from /v2/v/", async () => {
    const video = buildMp4({ timescale: 1000, duration: 24000 });
    const r2 = createR2Mock();
    const mock = githubMock({ isPrivate: true });
    const response = await sendReport(
      sampleBody(),
      [videoPart(video)],
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    expect(r2.puts).toHaveLength(1);
    const put = r2.puts[0];
    expect(put?.key).toMatch(/^video\/[0-9a-f]{32}\.mp4$/);
    expect(put?.bytes).toEqual(video);
    expect(put?.httpMetadata).toEqual({ contentType: "video/mp4" });
    expect(put?.customMetadata).toEqual({ appId: APP_ID, reportId: validReportId });

    const hex = put?.key.slice("video/".length, -".mp4".length);
    const body = issueBody(mock);
    expect(body).toContain(
      `\u{1F3AC} [Screen video (0:24)](https://feedback.example.com/v2/v/${hex}.mp4)`,
    );
    expect(body).toMatch(/expires \d{4}-\d{2}-\d{2}/);
  });

  it("drops the video for a public repo without touching R2", async () => {
    const video = buildMp4();
    const r2 = createR2Mock();
    const mock = githubMock({ isPrivate: false });
    const response = await sendReport(
      sampleBody(),
      [videoPart(video)],
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    expect(r2.puts).toHaveLength(0);
    expect(r2.objects.size).toBe(0);
    expect(issueBody(mock)).not.toContain("Screen video");
  });

  it("accepts a video-only report and uses the video title", async () => {
    const video = buildMp4({ timescale: 1000, duration: 24000 });
    const mock = githubMock({ isPrivate: true });
    const body = sampleBody();
    body.message = "";
    delete body.title;
    const response = await sendReport(body, [videoPart(video)], {}, fakeEnv(), mock.fetchImpl);

    expect(response.status).toBe(201);
    expect(issueTitle(mock)).toBe("Bug: Screen video (0:24)");
  });

  it("keeps the voice note title when a voice note and a video exist", async () => {
    const mock = githubMock({ isPrivate: true });
    const body = sampleBody();
    body.message = "";
    delete body.title;
    const response = await sendReport(
      body,
      [audioPart(buildM4a({ timescale: 1000, duration: 65000 })), videoPart(buildMp4())],
      {},
      fakeEnv(),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    expect(issueTitle(mock)).toBe("Bug: Voice note (1:05)");
  });

  it("rejects a video-only report for a public repo without storing anything", async () => {
    const r2 = createR2Mock();
    const mock = githubMock({ isPrivate: false });
    const body = sampleBody();
    body.message = "";
    delete body.title;
    const response = await sendReport(
      body,
      [videoPart(buildMp4())],
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:message" });
    expect(r2.puts).toHaveLength(0);
  });

  it("files the issue without the video when the video R2 put fails", async () => {
    const r2 = createR2Mock({ failPutFor: (key) => key.startsWith("video/") });
    const mock = githubMock({ isPrivate: true });
    const response = await sendReport(
      sampleBody(),
      [videoPart(buildMp4())],
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    const body = issueBody(mock);
    expect(body).toContain("_The app sent a screen video, but it could not be stored._");
    expect(body).not.toContain("\u{1F3AC}");
  });

  it("deletes the video object when issue creation fails", async () => {
    const r2 = createR2Mock();
    const mock = githubMock({ isPrivate: true, issueStatus: 500 });
    const response = await sendReport(
      sampleBody(),
      [videoPart(buildMp4())],
      {},
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(502);
    expect(r2.puts).toHaveLength(1);
    expect(r2.deletes).toEqual(r2.puts.map((put) => put.key));
    expect(r2.objects.size).toBe(0);
  });
});

describe("GET and HEAD /v2/s/:key.jpg", () => {
  it("serves the stored JPEG with exact security and cache headers on GET", async () => {
    const jpeg = buildTinyJpeg({ width: 200, height: 100 });
    const r2 = createR2Mock();
    await r2.bucket.put(`shots/${HEX}.jpg`, jpeg, { httpMetadata: { contentType: "image/jpeg" } });

    const response = await worker.fetch(
      new Request(`${URL_BASE}/v2/s/${HEX}.jpg`, { method: "GET" }),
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
      new Request(`${URL_BASE}/v2/s/${HEX}.jpg`, { method: "HEAD" }),
      fakeEnv(true, true, r2.bucket),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("content-length")).toBe(String(jpeg.byteLength));
    expect((await response.arrayBuffer()).byteLength).toBe(0);
    expect(r2.heads).toEqual([`shots/${HEX}.jpg`]);
    expect(r2.gets).toHaveLength(0);
  });

  it("returns 404 JSON when the key does not exist in R2", async () => {
    const response = await worker.fetch(
      new Request(`${URL_BASE}/v2/s/${HEX}.jpg`, { method: "GET" }),
      fakeEnv(),
    );
    expect(response.status).toBe(404);
    expect(await readJson(response)).toEqual({ ok: false, error: "not_found" });
  });

  it("returns 405 with allow GET, HEAD for other methods", async () => {
    for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
      const response = await worker.fetch(
        new Request(`${URL_BASE}/v2/s/${HEX}.jpg`, { method }),
        fakeEnv(),
      );
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET, HEAD");
    }
  });

  it("returns 404 for malformed screenshot paths without querying R2", async () => {
    const r2 = createR2Mock();
    const badPaths = [
      `/v2/s/${HEX.toUpperCase()}.jpg`,
      `/v2/s/${HEX.slice(0, 31)}.jpg`,
      `/v2/s/${HEX}0.jpg`,
      `/v2/s/${HEX}.png`,
      `/v2/s/${HEX}`,
      "/v2/s/not-hex-at-all-0123456789abcdef.jpg",
      "/v2/s/",
    ];

    for (const badPath of badPaths) {
      const response = await worker.fetch(
        new Request(`${URL_BASE}${badPath}`, { method: "GET" }),
        fakeEnv(true, true, r2.bucket),
      );
      expect(response.status).toBe(404);
    }
    expect(r2.gets).toHaveLength(0);
  });
});

describe("GET and HEAD /v2/a/:key.m4a", () => {
  function audioBytes(): Uint8Array {
    return buildM4a({ padTo: 1000 });
  }

  async function seeded() {
    const bytes = audioBytes();
    const r2 = createR2Mock();
    await r2.bucket.put(`voice/${HEX}.m4a`, bytes, { httpMetadata: { contentType: "audio/mp4" } });
    return { bytes, r2 };
  }

  it("serves the audio with media and security headers on GET", async () => {
    const { bytes, r2 } = await seeded();
    const response = await worker.fetch(
      new Request(`${URL_BASE}/v2/a/${HEX}.m4a`, { method: "GET" }),
      fakeEnv(true, true, r2.bucket),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mp4");
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).toBe("private, max-age=86400");
    expect(response.headers.get("content-length")).toBe(String(bytes.byteLength));
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  });

  it("serves headers with an empty body on HEAD", async () => {
    const { bytes, r2 } = await seeded();
    const response = await worker.fetch(
      new Request(`${URL_BASE}/v2/a/${HEX}.m4a`, { method: "HEAD" }),
      fakeEnv(true, true, r2.bucket),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mp4");
    expect(response.headers.get("content-length")).toBe(String(bytes.byteLength));
    expect((await response.arrayBuffer()).byteLength).toBe(0);
  });

  it("serves a closed byte range with 206", async () => {
    const { bytes, r2 } = await seeded();
    const response = await worker.fetch(
      new Request(`${URL_BASE}/v2/a/${HEX}.m4a`, {
        method: "GET",
        headers: { range: "bytes=0-9" },
      }),
      fakeEnv(true, true, r2.bucket),
    );

    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(`bytes 0-9/${bytes.byteLength}`);
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("content-length")).toBe("10");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes.slice(0, 10));
  });

  it("serves an open-ended range to the end of the file", async () => {
    const { bytes, r2 } = await seeded();
    const response = await worker.fetch(
      new Request(`${URL_BASE}/v2/a/${HEX}.m4a`, {
        method: "GET",
        headers: { range: "bytes=990-" },
      }),
      fakeEnv(true, true, r2.bucket),
    );

    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(`bytes 990-999/${bytes.byteLength}`);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes.slice(990));
  });

  it("serves a suffix range from the end of the file", async () => {
    const { bytes, r2 } = await seeded();
    const response = await worker.fetch(
      new Request(`${URL_BASE}/v2/a/${HEX}.m4a`, {
        method: "GET",
        headers: { range: "bytes=-10" },
      }),
      fakeEnv(true, true, r2.bucket),
    );

    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(`bytes 990-999/${bytes.byteLength}`);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes.slice(-10));
  });

  it("answers HEAD with a range with 206 headers and no body", async () => {
    const { bytes, r2 } = await seeded();
    const response = await worker.fetch(
      new Request(`${URL_BASE}/v2/a/${HEX}.m4a`, {
        method: "HEAD",
        headers: { range: "bytes=0-9" },
      }),
      fakeEnv(true, true, r2.bucket),
    );

    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(`bytes 0-9/${bytes.byteLength}`);
    expect(response.headers.get("content-length")).toBe("10");
    expect((await response.arrayBuffer()).byteLength).toBe(0);
  });

  it("returns 416 with a content-range for an unsatisfiable range", async () => {
    const { bytes, r2 } = await seeded();
    for (const range of [
      "bytes=1000-",
      "bytes=5-1",
      "bytes=0-1,4-5",
      "items=0-1",
      "bytes=-0",
      "bytes=-9999999999999999999",
      "bytes=99999999999999999999-",
    ]) {
      const response = await worker.fetch(
        new Request(`${URL_BASE}/v2/a/${HEX}.m4a`, { method: "GET", headers: { range } }),
        fakeEnv(true, true, r2.bucket),
      );
      expect(response.status).toBe(416);
      expect(response.headers.get("content-range")).toBe(`bytes */${bytes.byteLength}`);
      expect(response.headers.get("accept-ranges")).toBe("bytes");
    }
  });

  it("returns 404 JSON when the audio key does not exist", async () => {
    const response = await worker.fetch(
      new Request(`${URL_BASE}/v2/a/${HEX}.m4a`, { method: "GET" }),
      fakeEnv(),
    );
    expect(response.status).toBe(404);
    expect(await readJson(response)).toEqual({ ok: false, error: "not_found" });
  });

  it("returns 405 with allow GET, HEAD for other methods", async () => {
    for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
      const response = await worker.fetch(
        new Request(`${URL_BASE}/v2/a/${HEX}.m4a`, { method }),
        fakeEnv(),
      );
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET, HEAD");
    }
  });

  it("returns 404 for malformed audio paths without querying R2", async () => {
    const r2 = createR2Mock();
    const badPaths = [
      `/v2/a/${HEX.toUpperCase()}.m4a`,
      `/v2/a/${HEX.slice(0, 31)}.m4a`,
      `/v2/a/${HEX}.mp4`,
      `/v2/a/${HEX}`,
      "/v2/a/",
    ];

    for (const badPath of badPaths) {
      const response = await worker.fetch(
        new Request(`${URL_BASE}${badPath}`, { method: "GET" }),
        fakeEnv(true, true, r2.bucket),
      );
      expect(response.status).toBe(404);
    }
    expect(r2.gets).toHaveLength(0);
  });
});

describe("GET and HEAD /v2/v/:key.mp4", () => {
  function videoBytes(): Uint8Array {
    return buildMp4({ padTo: 2000 });
  }

  async function seeded() {
    const bytes = videoBytes();
    const r2 = createR2Mock();
    await r2.bucket.put(`video/${HEX}.mp4`, bytes, { httpMetadata: { contentType: "video/mp4" } });
    return { bytes, r2 };
  }

  it("serves the video with media and security headers on GET", async () => {
    const { bytes, r2 } = await seeded();
    const response = await worker.fetch(
      new Request(`${URL_BASE}/v2/v/${HEX}.mp4`, { method: "GET" }),
      fakeEnv(true, true, r2.bucket),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).toBe("private, max-age=86400");
    expect(response.headers.get("content-length")).toBe(String(bytes.byteLength));
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  });

  it("serves headers with an empty body on HEAD", async () => {
    const { bytes, r2 } = await seeded();
    const response = await worker.fetch(
      new Request(`${URL_BASE}/v2/v/${HEX}.mp4`, { method: "HEAD" }),
      fakeEnv(true, true, r2.bucket),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(response.headers.get("content-length")).toBe(String(bytes.byteLength));
    expect((await response.arrayBuffer()).byteLength).toBe(0);
    expect(r2.heads).toEqual([`video/${HEX}.mp4`]);
    expect(r2.gets).toHaveLength(0);
  });

  it("serves a closed byte range with 206", async () => {
    const { bytes, r2 } = await seeded();
    const response = await worker.fetch(
      new Request(`${URL_BASE}/v2/v/${HEX}.mp4`, {
        method: "GET",
        headers: { range: "bytes=0-9" },
      }),
      fakeEnv(true, true, r2.bucket),
    );

    expect(response.status).toBe(206);
    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(response.headers.get("content-range")).toBe(`bytes 0-9/${bytes.byteLength}`);
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("content-length")).toBe("10");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes.slice(0, 10));
  });

  it("serves an open-ended range and a suffix range", async () => {
    const { bytes, r2 } = await seeded();
    const open = await worker.fetch(
      new Request(`${URL_BASE}/v2/v/${HEX}.mp4`, {
        method: "GET",
        headers: { range: "bytes=1990-" },
      }),
      fakeEnv(true, true, r2.bucket),
    );
    expect(open.status).toBe(206);
    expect(open.headers.get("content-range")).toBe(`bytes 1990-1999/${bytes.byteLength}`);
    expect(new Uint8Array(await open.arrayBuffer())).toEqual(bytes.slice(1990));

    const suffix = await worker.fetch(
      new Request(`${URL_BASE}/v2/v/${HEX}.mp4`, {
        method: "GET",
        headers: { range: "bytes=-10" },
      }),
      fakeEnv(true, true, r2.bucket),
    );
    expect(suffix.status).toBe(206);
    expect(suffix.headers.get("content-range")).toBe(`bytes 1990-1999/${bytes.byteLength}`);
    expect(new Uint8Array(await suffix.arrayBuffer())).toEqual(bytes.slice(-10));
  });

  it("returns 416 with a content-range for an unsatisfiable range", async () => {
    const { bytes, r2 } = await seeded();
    for (const range of ["bytes=2000-", "bytes=5-1", "bytes=0-1,4-5", "bytes=-0"]) {
      const response = await worker.fetch(
        new Request(`${URL_BASE}/v2/v/${HEX}.mp4`, { method: "GET", headers: { range } }),
        fakeEnv(true, true, r2.bucket),
      );
      expect(response.status).toBe(416);
      expect(response.headers.get("content-range")).toBe(`bytes */${bytes.byteLength}`);
      expect(response.headers.get("accept-ranges")).toBe("bytes");
    }
  });

  it("returns 404 JSON when the video key does not exist", async () => {
    const response = await worker.fetch(
      new Request(`${URL_BASE}/v2/v/${HEX}.mp4`, { method: "GET" }),
      fakeEnv(),
    );
    expect(response.status).toBe(404);
    expect(await readJson(response)).toEqual({ ok: false, error: "not_found" });
  });

  it("returns 405 with allow GET, HEAD for other methods", async () => {
    for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
      const response = await worker.fetch(
        new Request(`${URL_BASE}/v2/v/${HEX}.mp4`, { method }),
        fakeEnv(),
      );
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET, HEAD");
    }
  });

  it("returns 404 for malformed video paths without querying R2", async () => {
    const r2 = createR2Mock();
    const badPaths = [
      `/v2/v/${HEX.toUpperCase()}.mp4`,
      `/v2/v/${HEX.slice(0, 31)}.mp4`,
      `/v2/v/${HEX}.m4a`,
      `/v2/v/${HEX}`,
      "/v2/v/",
    ];

    for (const badPath of badPaths) {
      const response = await worker.fetch(
        new Request(`${URL_BASE}${badPath}`, { method: "GET" }),
        fakeEnv(true, true, r2.bucket),
      );
      expect(response.status).toBe(404);
    }
    expect(r2.gets).toHaveLength(0);
  });
});
