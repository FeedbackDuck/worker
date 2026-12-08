import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import worker, { handlePreflight, handleUploads } from "../src/index";
import { validInstallId, validReportId } from "./fixtures";
import {
  ALLOWED_ORIGIN,
  APP_ID,
  clearTokenCacheForTests,
  createLimiter,
  defaultGithub,
  entry,
  fakeEnv,
  githubMock,
  jsonRequest,
  type LimiterSpy,
  loadTestPrivateKey,
  lookupFor,
  readJson,
  UPLOADS_PATH,
  URL_BASE,
} from "./helpers/worker";

beforeAll(async () => {
  await loadTestPrivateKey();
});

beforeEach(async () => {
  await clearTokenCacheForTests();
});

type FileInput = { kind: string; size: number; type: string };

function uploadBody(files: unknown): Record<string, unknown> {
  return {
    v: 2,
    appId: APP_ID,
    installId: validInstallId,
    reportId: validReportId,
    files,
  };
}

const ONE_SHOT: FileInput[] = [{ kind: "screenshot", size: 460800, type: "image/jpeg" }];

const THREE_FILES: FileInput[] = [
  { kind: "screenshot", size: 460800, type: "image/jpeg" },
  { kind: "audio", size: 524288, type: "audio/mp4" },
  { kind: "video", size: 4194304, type: "video/mp4" },
];

async function post(
  payload: unknown,
  options: {
    init?: RequestInit;
    env?: ReturnType<typeof fakeEnv>;
    lookup?: ReturnType<typeof lookupFor>;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<Response> {
  const request = jsonRequest(`${URL_BASE}${UPLOADS_PATH}`, payload, options.init ?? {});
  return handleUploads(
    request,
    options.env ?? fakeEnv(),
    options.lookup ?? lookupFor(entry()),
    options.fetchImpl ?? defaultGithub(),
  );
}

type Upload = {
  kind: string;
  id: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  expiresAt: string;
};

function uploadsOf(body: Record<string, unknown>): Upload[] {
  return body.uploads as Upload[];
}

describe("POST /v2/uploads", () => {
  it("returns one presigned PUT URL for one file", async () => {
    const response = await post(uploadBody(ONE_SHOT));
    expect(response.status).toBe(201);
    expect(response.headers.get("content-type")).toContain("application/json");

    const body = await readJson(response);
    expect(body.ok).toBe(true);
    const uploads = uploadsOf(body);
    expect(uploads).toHaveLength(1);

    const upload = uploads[0];
    expect(upload).toBeDefined();
    if (upload === undefined) {
      return;
    }
    expect(upload.kind).toBe("screenshot");
    expect(upload.id).toMatch(/^[0-9a-f]{32}$/);
    expect(upload.method).toBe("PUT");
    expect(upload.headers).toEqual({
      "content-length": "460800",
      "content-type": "image/jpeg",
      "if-none-match": "*",
      "x-amz-meta-app-id": APP_ID,
      "x-amz-meta-report-id": validReportId,
    });
    expect(new Date(upload.expiresAt).getTime()).toBeGreaterThan(Date.now());

    const url = new URL(upload.url);
    expect(url.host).toBe("0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com");
    expect(url.pathname).toBe(`/feedback-duck-screenshots/shots/${upload.id}.jpg`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe(
      "content-length;content-type;host;if-none-match;x-amz-meta-app-id;x-amz-meta-report-id",
    );
  });

  it("returns three uploads with distinct IDs and key shapes", async () => {
    const body = await readJson(await post(uploadBody(THREE_FILES)));
    const uploads = uploadsOf(body);
    expect(uploads.map((upload) => upload.kind)).toEqual(["screenshot", "audio", "video"]);

    const ids = new Set(uploads.map((upload) => upload.id));
    expect(ids.size).toBe(3);

    const [screenshot, audio, video] = uploads;
    expect(new URL(String(screenshot?.url)).pathname).toBe(
      `/feedback-duck-screenshots/shots/${screenshot?.id}.jpg`,
    );
    expect(new URL(String(audio?.url)).pathname).toBe(
      `/feedback-duck-screenshots/voice/${audio?.id}.m4a`,
    );
    expect(new URL(String(video?.url)).pathname).toBe(
      `/feedback-duck-screenshots/video/${video?.id}.mp4`,
    );
    expect(audio?.headers["content-type"]).toBe("audio/mp4");
    expect(video?.headers["content-type"]).toBe("video/mp4");
    expect(video?.headers["content-length"]).toBe("4194304");

    // Every URL shares one expiry stamp.
    const stamps = new Set(uploads.map((upload) => upload.expiresAt));
    expect(stamps.size).toBe(1);
  });

  it.each([
    [
      "screenshot size 0",
      { kind: "screenshot", size: 0, type: "image/jpeg" },
      "invalid:screenshot",
    ],
    [
      "screenshot over 460800 bytes",
      { kind: "screenshot", size: 460801, type: "image/jpeg" },
      "invalid:screenshot",
    ],
    [
      "screenshot with a PNG type",
      { kind: "screenshot", size: 100, type: "image/png" },
      "invalid:screenshot",
    ],
    [
      "screenshot with a float size",
      { kind: "screenshot", size: 1.5, type: "image/jpeg" },
      "invalid:screenshot",
    ],
    ["audio size 0", { kind: "audio", size: 0, type: "audio/mp4" }, "invalid:audio"],
    [
      "audio over 524288 bytes",
      { kind: "audio", size: 524289, type: "audio/mp4" },
      "invalid:audio",
    ],
    ["audio with an aac type", { kind: "audio", size: 100, type: "audio/aac" }, "invalid:audio"],
    ["video size 0", { kind: "video", size: 0, type: "video/mp4" }, "invalid:video"],
    [
      "video over 4194304 bytes",
      { kind: "video", size: 4194305, type: "video/mp4" },
      "invalid:video",
    ],
    [
      "video with a quicktime type",
      { kind: "video", size: 100, type: "video/quicktime" },
      "invalid:video",
    ],
  ])("returns 400 for %s", async (_name, file, error) => {
    const response = await post(uploadBody([file]));
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error });
  });

  it("accepts the smallest and largest allowed sizes", async () => {
    for (const file of [
      { kind: "screenshot", size: 1, type: "image/jpeg" },
      { kind: "audio", size: 1, type: "audio/mp4" },
      { kind: "video", size: 4194304, type: "video/mp4" },
    ]) {
      const response = await post(uploadBody([file]));
      expect(response.status).toBe(201);
    }
  });

  it("returns 400 for a duplicate kind", async () => {
    const response = await post(
      uploadBody([
        { kind: "screenshot", size: 100, type: "image/jpeg" },
        { kind: "screenshot", size: 200, type: "image/jpeg" },
      ]),
    );
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "duplicate:screenshot" });
  });

  it.each([
    ["no files", { files: [] }],
    [
      "four files",
      { files: [...THREE_FILES, { kind: "screenshot", size: 1, type: "image/jpeg" }] },
    ],
    ["files is not an array", { files: "screenshot" }],
    ["an unknown kind", { files: [{ kind: "log", size: 10, type: "text/plain" }] }],
    [
      "an unknown file key",
      { files: [{ kind: "screenshot", size: 10, type: "image/jpeg", name: "shot.jpg" }] },
    ],
    ["a missing file key", { files: [{ kind: "screenshot", size: 10 }] }],
  ])("returns 400 for %s", async (_name, patch) => {
    const response = await post({ ...uploadBody(ONE_SHOT), ...patch });
    expect(response.status).toBe(400);
    expect((await readJson(response)).ok).toBe(false);
  });

  it("returns 400 for an unknown top-level key", async () => {
    const response = await post({ ...uploadBody(ONE_SHOT), extra: true });
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "unknown_key:extra" });
  });

  it("returns 400 for the wrong contract version", async () => {
    const response = await post({ ...uploadBody(ONE_SHOT), v: 1 });
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:v" });
  });

  it("returns 400 for a bad appId, installId, and reportId", async () => {
    for (const patch of [{ appId: "MyApp" }, { installId: "short" }, { reportId: "not-a-uuid" }]) {
      const response = await post({ ...uploadBody(ONE_SHOT), ...patch });
      expect(response.status).toBe(400);
      expect((await readJson(response)).ok).toBe(false);
    }
  });

  it("returns 415 for a multipart body", async () => {
    const request = new Request(`${URL_BASE}${UPLOADS_PATH}`, {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body: "x",
    });
    const response = await handleUploads(request, fakeEnv(), lookupFor(entry()), defaultGithub());
    expect(response.status).toBe(415);
    expect(await readJson(response)).toEqual({ ok: false, error: "unsupported_media_type" });
  });

  it("returns 400 for a malformed JSON body", async () => {
    const request = new Request(`${URL_BASE}${UPLOADS_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });
    const response = await handleUploads(request, fakeEnv(), lookupFor(entry()), defaultGithub());
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid_json" });
  });

  it("returns 413 for a body over 16384 bytes", async () => {
    const response = await post({ ...uploadBody(ONE_SHOT), pad: "x".repeat(20000) });
    expect(response.status).toBe(413);
    expect(await readJson(response)).toEqual({ ok: false, error: "payload_too_large" });
  });

  it("returns 403 for an unknown appId", async () => {
    const response = await post(uploadBody(ONE_SHOT), { lookup: lookupFor(undefined) });
    expect(response.status).toBe(403);
    expect(await readJson(response)).toEqual({ ok: false, error: "app_not_allowed" });
  });

  it("returns 403 for a disabled appId", async () => {
    const response = await post(uploadBody(ONE_SHOT), {
      lookup: lookupFor(entry({ enabled: false })),
    });
    expect(response.status).toBe(403);
    expect(await readJson(response)).toEqual({ ok: false, error: "app_not_allowed" });
  });

  it("returns 403 for a public repository", async () => {
    const mock = githubMock({ isPrivate: false });
    const response = await post(uploadBody(ONE_SHOT), { fetchImpl: mock.fetchImpl });
    expect(response.status).toBe(403);
    expect(await readJson(response)).toEqual({ ok: false, error: "private_repo_only" });
  });

  it("returns 502 when the visibility lookup fails", async () => {
    const response = await post(uploadBody(ONE_SHOT), {
      fetchImpl: githubMock({ visibilityStatus: 500 }).fetchImpl,
    });
    expect(response.status).toBe(502);
    expect(await readJson(response)).toEqual({ ok: false, error: "upstream_failed" });
  });

  it("returns 503 when an R2 value is missing", async () => {
    for (const key of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"] as const) {
      const env = fakeEnv();
      delete env[key];
      const response = await post(uploadBody(ONE_SHOT), { env });
      expect(response.status).toBe(503);
      expect(await readJson(response)).toEqual({ ok: false, error: "uploads_not_configured" });
    }
  });

  it("returns 503 for a malformed R2_ACCOUNT_ID", async () => {
    for (const bad of [
      "ABCDEF0123456789abcdef0123456789",
      "abc",
      "0123456789abcdef0123456789abcdef/x",
    ]) {
      const env = fakeEnv();
      env.R2_ACCOUNT_ID = bad;
      const response = await post(uploadBody(ONE_SHOT), { env });
      expect(response.status).toBe(503);
    }
  });

  it("returns 503 before it spends the upload limit", async () => {
    const env = fakeEnv();
    delete env.R2_ACCESS_KEY_ID;
    env.RL_UPLOAD = createLimiter(true);
    const response = await post(uploadBody(ONE_SHOT), { env });
    expect(response.status).toBe(503);
    expect((env.RL_UPLOAD as LimiterSpy).keys).toEqual([]);
  });

  it("returns 429 with retry-after when the upload limit fails", async () => {
    const env = fakeEnv();
    env.RL_UPLOAD = createLimiter(false);
    const response = await post(uploadBody(ONE_SHOT), { env });
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(await readJson(response)).toEqual({ ok: false, error: "rate_limited" });
    expect((env.RL_UPLOAD as LimiterSpy).keys).toEqual([`${APP_ID}:${validInstallId}`]);
  });

  it("echoes an allowed origin and sets Vary: Origin", async () => {
    const response = await post(uploadBody(ONE_SHOT), {
      init: { headers: { origin: ALLOWED_ORIGIN } },
      lookup: lookupFor(entry({ origins: [ALLOWED_ORIGIN] })),
    });
    expect(response.status).toBe(201);
    expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(response.headers.get("vary")).toBe("Origin");
  });

  it("returns 403 for a disallowed origin", async () => {
    const response = await post(uploadBody(ONE_SHOT), {
      init: { headers: { origin: "https://evil.example.com" } },
      lookup: lookupFor(entry({ origins: [ALLOWED_ORIGIN] })),
    });
    expect(response.status).toBe(403);
    expect(await readJson(response)).toEqual({ ok: false, error: "origin_not_allowed" });
  });

  it("returns 502 when the installation lookup fails", async () => {
    const response = await post(uploadBody(ONE_SHOT), {
      fetchImpl: githubMock({ installationStatus: 404 }).fetchImpl,
    });
    expect(response.status).toBe(502);
  });

  it("returns 502 when the app private key is invalid", async () => {
    const env = fakeEnv();
    env.GITHUB_APP_PRIVATE_KEY = "";
    const response = await post(uploadBody(ONE_SHOT), { env });
    expect(response.status).toBe(502);
  });

  it("never signs the same report twice into one key", async () => {
    const first = await readJson(await post(uploadBody(ONE_SHOT)));
    const second = await readJson(await post(uploadBody(ONE_SHOT)));
    expect(uploadsOf(first)[0]?.id).not.toBe(uploadsOf(second)[0]?.id);
  });
});

describe("OPTIONS /v2/uploads preflight", () => {
  it("returns 204 for a known origin", () => {
    const request = new Request(`${URL_BASE}${UPLOADS_PATH}`, {
      method: "OPTIONS",
      headers: { origin: ALLOWED_ORIGIN },
    });
    const response = handlePreflight(request, (origin) => origin === ALLOWED_ORIGIN);
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
  });

  it("returns 405 for GET", async () => {
    const response = await worker.fetch(new Request(`${URL_BASE}${UPLOADS_PATH}`), fakeEnv());
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST, OPTIONS");
  });

  it("uses the worker route for OPTIONS", async () => {
    const response = await worker.fetch(
      new Request(`${URL_BASE}${UPLOADS_PATH}`, {
        method: "OPTIONS",
        headers: { origin: "https://unknown.example.com" },
      }),
      fakeEnv(),
    );
    expect(response.status).toBe(403);
  });
});
