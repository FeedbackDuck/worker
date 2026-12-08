import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { MediaKind } from "../src/contract";
import { handleFeedback } from "../src/index";
import { mediaKey, specFor } from "../src/media/limits";
import { base, validReportId } from "./fixtures";
import { createFetchMock, jsonResponse } from "./helpers/github";
import { buildTinyJpeg } from "./helpers/jpeg";
import { buildM4a } from "./helpers/m4a";
import { buildMp4 } from "./helpers/mp4";
import { createR2Mock, type R2Mock } from "./helpers/r2";
import {
  APP_ID,
  clearTokenCacheForTests,
  defaultGithub,
  entry,
  FEEDBACK_PATH,
  fakeEnv,
  githubMock,
  ISSUE_HTML_URL,
  issueBody,
  issueTitle,
  jsonRequest,
  loadTestPrivateKey,
  lookupFor,
  readJson,
  URL_BASE,
} from "./helpers/worker";

const SHOT_ID = "11111111111111111111111111111111";
const AUDIO_ID = "22222222222222222222222222222222";
const VIDEO_ID = "33333333333333333333333333333333";

beforeAll(async () => {
  await loadTestPrivateKey();
});

beforeEach(async () => {
  await clearTokenCacheForTests();
});

function jsonReport(media?: Record<string, string>): ReturnType<typeof base> {
  const body = base();
  body.appId = APP_ID;
  if (media !== undefined) {
    body.media = media;
  }
  return body;
}

async function seed(
  r2: R2Mock,
  kind: MediaKind,
  id: string,
  bytes: Uint8Array,
  metadata: Record<string, string> = {},
): Promise<void> {
  await r2.bucket.put(mediaKey(kind, id), bytes, {
    httpMetadata: { contentType: specFor(kind).contentType },
    customMetadata: {
      "app-id": APP_ID,
      "report-id": validReportId,
      ...metadata,
    },
  });
}

function sendJson(
  payload: unknown,
  env: ReturnType<typeof fakeEnv> = fakeEnv(),
  fetchImpl: typeof fetch = defaultGithub(),
  lookup = lookupFor(entry()),
): Promise<Response> {
  const request = jsonRequest(`${URL_BASE}${FEEDBACK_PATH}`, payload);
  return handleFeedback(request, env, lookup, fetchImpl);
}

async function seededAll(): Promise<R2Mock> {
  const r2 = createR2Mock();
  await seed(r2, "screenshot", SHOT_ID, buildTinyJpeg({ width: 320, height: 240 }));
  await seed(r2, "audio", AUDIO_ID, buildM4a({ timescale: 1000, duration: 65000 }));
  await seed(
    r2,
    "video",
    VIDEO_ID,
    buildMp4({ timescale: 1000, duration: 24000, mdatBytes: 4096 }),
  );
  // Seeding uses the same mock. The report itself must not put anything.
  r2.puts.length = 0;
  return r2;
}

describe("POST /v2/feedback with JSON and media IDs", () => {
  it("files one issue with all three media files and no R2 upload", async () => {
    const r2 = await seededAll();
    const mock = githubMock({ isPrivate: true });
    const response = await sendJson(
      jsonReport({ screenshot: SHOT_ID, audio: AUDIO_ID, video: VIDEO_ID }),
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    expect(await readJson(response)).toEqual({ ok: true, reportId: validReportId });

    // The Worker never stores a JSON report's media: the client did.
    expect(r2.puts).toHaveLength(0);

    const body = issueBody(mock);
    expect(body).toContain(`![Screenshot](https://feedback.example.com/v2/s/${SHOT_ID}.jpg)`);
    expect(body).toContain(
      `[Voice note (1:05)](https://feedback.example.com/v2/a/${AUDIO_ID}.m4a)`,
    );
    expect(body).toContain(
      `[Screen video (0:24)](https://feedback.example.com/v2/v/${VIDEO_ID}.mp4)`,
    );

    // Duration comes from `mvhd`, not from the client.
    expect(body).toMatch(/expires \d{4}-\d{2}-\d{2}/);
  });

  it("reads only small ranges, never a whole object", async () => {
    const r2 = await seededAll();
    const response = await sendJson(
      jsonReport({ screenshot: SHOT_ID, audio: AUDIO_ID, video: VIDEO_ID }),
      fakeEnv(true, true, r2.bucket),
    );

    expect(response.status).toBe(201);
    expect(r2.gets.length).toBeGreaterThan(0);
    for (const range of r2.ranges) {
      const length = range.length ?? range.suffix ?? 0;
      expect(length).toBeLessThanOrEqual(65536);
    }
    // One get per file: screenshot, voice note, and video.
    expect(r2.gets).toHaveLength(3);
    expect(r2.heads).toHaveLength(0);
  });

  it("ignores media that a JSON report does not name", async () => {
    const r2 = await seededAll();
    const mock = githubMock({ isPrivate: true });
    const response = await sendJson(
      jsonReport({ screenshot: SHOT_ID }),
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    const body = issueBody(mock);
    expect(body).toContain("Screenshot");
    expect(body).not.toContain("Voice note");
    expect(body).not.toContain("Screen video");
  });

  it("returns 400 missing:video when the object is absent", async () => {
    const r2 = createR2Mock();
    const response = await sendJson(
      jsonReport({ video: VIDEO_ID }),
      fakeEnv(true, true, r2.bucket),
    );
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "missing:video" });
  });

  it("returns 400 invalid:screenshot and deletes the object for a wrong report-id", async () => {
    const r2 = createR2Mock();
    await seed(r2, "screenshot", SHOT_ID, buildTinyJpeg(), {
      "report-id": "9f1a9c2e-7b4d-4e6a-9c1b-2d8f0a5b7c11",
    });
    const response = await sendJson(
      jsonReport({ screenshot: SHOT_ID }),
      fakeEnv(true, true, r2.bucket),
    );

    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:screenshot" });
    expect(r2.deletes).toEqual([`shots/${SHOT_ID}.jpg`]);
    expect(r2.objects.size).toBe(0);
  });

  it("returns 400 invalid:audio for a wrong app-id", async () => {
    const r2 = createR2Mock();
    await seed(r2, "audio", AUDIO_ID, buildM4a(), { "app-id": "another-app" });
    const response = await sendJson(
      jsonReport({ audio: AUDIO_ID }),
      fakeEnv(true, true, r2.bucket),
    );
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:audio" });
  });

  it("deletes every file of the report when one check fails", async () => {
    const r2 = createR2Mock();
    await seed(r2, "screenshot", SHOT_ID, buildTinyJpeg({ width: 320, height: 240 }));
    await seed(r2, "audio", AUDIO_ID, buildM4a({ timescale: 1000, duration: 65000 }));
    await seed(r2, "video", VIDEO_ID, new Uint8Array([0, 0, 0, 8, 0x6a, 0x75, 0x6e, 0x6b]));
    const response = await sendJson(
      jsonReport({ screenshot: SHOT_ID, audio: AUDIO_ID, video: VIDEO_ID }),
      fakeEnv(true, true, r2.bucket),
    );
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:video" });
    expect(r2.objects.size).toBe(0);
  });

  it("accepts an upper-case reportId and binds it in lower case", async () => {
    const r2 = createR2Mock();
    await seed(r2, "screenshot", SHOT_ID, buildTinyJpeg({ width: 320, height: 240 }));
    const body = jsonReport({ screenshot: SHOT_ID });
    body.reportId = validReportId.toUpperCase();
    const response = await sendJson(body, fakeEnv(true, true, r2.bucket));
    expect(response.status).toBe(201);
    expect(await readJson(response)).toEqual({ ok: true, reportId: validReportId });
  });

  it("returns 400 invalid:screenshot for a JPEG without EOI", async () => {
    const jpeg = buildTinyJpeg({ width: 100, height: 100 });
    const r2 = createR2Mock();
    await seed(r2, "screenshot", SHOT_ID, jpeg.slice(0, jpeg.byteLength - 1));

    const response = await sendJson(
      jsonReport({ screenshot: SHOT_ID }),
      fakeEnv(true, true, r2.bucket),
    );
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:screenshot" });
    expect(r2.deletes).toEqual([`shots/${SHOT_ID}.jpg`]);
  });

  it("returns 400 invalid:screenshot for a 2049 px image", async () => {
    const r2 = createR2Mock();
    await seed(r2, "screenshot", SHOT_ID, buildTinyJpeg({ width: 100, height: 2049 }));
    const response = await sendJson(
      jsonReport({ screenshot: SHOT_ID }),
      fakeEnv(true, true, r2.bucket),
    );
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:screenshot" });
  });

  it("returns 400 invalid:video for a non-avc1 sample entry", async () => {
    const r2 = createR2Mock();
    await seed(r2, "video", VIDEO_ID, buildMp4({ codec: "hvc1" }));
    const response = await sendJson(
      jsonReport({ video: VIDEO_ID }),
      fakeEnv(true, true, r2.bucket),
    );
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:video" });
    expect(r2.deletes).toEqual([`video/${VIDEO_ID}.mp4`]);
  });

  it("returns 400 invalid:video for a 40 second clip", async () => {
    const r2 = createR2Mock();
    await seed(r2, "video", VIDEO_ID, buildMp4({ timescale: 1000, duration: 40000 }));
    const response = await sendJson(
      jsonReport({ video: VIDEO_ID }),
      fakeEnv(true, true, r2.bucket),
    );
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:video" });
  });

  it("returns 400 invalid:video when ftyp is not the first box", async () => {
    const r2 = createR2Mock();
    await seed(r2, "video", VIDEO_ID, buildMp4({ leadWithFreeBox: true }));
    const response = await sendJson(
      jsonReport({ video: VIDEO_ID }),
      fakeEnv(true, true, r2.bucket),
    );
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:video" });
  });

  it("returns 400 invalid:audio for a 126 second voice note", async () => {
    const r2 = createR2Mock();
    await seed(r2, "audio", AUDIO_ID, buildM4a({ timescale: 1000, duration: 126000 }));
    const response = await sendJson(
      jsonReport({ audio: AUDIO_ID }),
      fakeEnv(true, true, r2.bucket),
    );
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:audio" });
  });

  it.each([
    ["64-bit moov header", { moovHeader: "large" as const }],
    ["moov with size 0", { moovHeader: "zero" as const }],
    ["moov at the end after mdat", { mdatBytes: 8192 }],
    ["64-bit mvhd", { mvhdVersion: 1 as const }],
  ])("accepts a file with a %s", async (_name, options) => {
    const r2 = createR2Mock();
    await seed(r2, "video", VIDEO_ID, buildMp4({ timescale: 1000, duration: 24000, ...options }));
    const response = await sendJson(
      jsonReport({ video: VIDEO_ID }),
      fakeEnv(true, true, r2.bucket),
    );
    expect(response.status).toBe(201);
  });

  it("accepts an empty message when the report names a video", async () => {
    const r2 = createR2Mock();
    await seed(r2, "video", VIDEO_ID, buildMp4({ timescale: 1000, duration: 24000 }));
    const body = jsonReport({ video: VIDEO_ID });
    body.message = "";
    delete body.title;

    const mock = githubMock({ isPrivate: true });
    const response = await sendJson(body, fakeEnv(true, true, r2.bucket), mock.fetchImpl);

    expect(response.status).toBe(201);
    expect(issueTitle(mock)).toBe("Bug: Screen video (0:24)");
  });

  it("returns 400 for an empty message without media", async () => {
    const body = jsonReport();
    body.message = "";
    delete body.title;
    const response = await sendJson(body);
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:message" });
  });

  it("returns 400 for an unknown media kind", async () => {
    const response = await sendJson(jsonReport({ log: SHOT_ID }));
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "unknown_key:media.log" });
  });

  it.each([
    ["uppercase hex", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"],
    ["31 characters", "1111111111111111111111111111111"],
    ["not a string", 42],
  ])("returns 400 for a media ID with %s", async (_name, id) => {
    const response = await sendJson(jsonReport({ audio: id as unknown as string }));
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:media.audio" });
  });

  it("returns 400 for an empty media object", async () => {
    const response = await sendJson(jsonReport({}));
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:media" });
  });

  it("returns 413 for a JSON body over 16384 bytes", async () => {
    const body = jsonReport();
    body.message = "m".repeat(17000);
    const response = await sendJson(body);
    expect(response.status).toBe(413);
    expect(await readJson(response)).toEqual({ ok: false, error: "payload_too_large" });
  });

  it("returns 400 for a malformed JSON body", async () => {
    const request = new Request(`${URL_BASE}${FEEDBACK_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });
    const response = await handleFeedback(request, fakeEnv());
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid_json" });
  });

  it("accepts a JSON body with no media at all", async () => {
    const response = await sendJson(jsonReport());
    expect(response.status).toBe(201);
  });
});

describe("R2 reads for one JSON media file", () => {
  async function checkOne(
    kind: MediaKind,
    id: string,
    bytes: Uint8Array,
  ): Promise<{ r2: R2Mock; response: Response }> {
    const r2 = createR2Mock();
    await seed(r2, kind, id, bytes);
    const response = await sendJson(jsonReport({ [kind]: id }), fakeEnv(true, true, r2.bucket));
    return { r2, response };
  }

  it("checks a faststart video with one get and no head", async () => {
    const { r2, response } = await checkOne(
      "video",
      VIDEO_ID,
      buildMp4({ timescale: 1000, duration: 24000 }),
    );
    expect(response.status).toBe(201);
    expect(r2.gets).toHaveLength(1);
    expect(r2.heads).toHaveLength(0);
    // The one read is the ranged get that replaces head().
    expect(r2.ranges).toEqual([{ offset: 0, length: 65536 }]);
  });

  it("checks a video with moov after a large mdat in three gets", async () => {
    const { r2, response } = await checkOne(
      "video",
      VIDEO_ID,
      buildMp4({ timescale: 1000, duration: 24000, mdatBytes: 200000 }),
    );
    expect(response.status).toBe(201);
    expect(r2.gets.length).toBeLessThanOrEqual(4);
    // First read, one 16-byte moov header, then the moov bytes.
    expect(r2.gets).toHaveLength(3);
  });

  it("checks a small JPEG with one get", async () => {
    const { r2, response } = await checkOne(
      "screenshot",
      SHOT_ID,
      buildTinyJpeg({ width: 320, height: 240 }),
    );
    expect(response.status).toBe(201);
    expect(r2.gets).toHaveLength(1);
  });

  it("checks a JPEG over 64 KiB with two gets", async () => {
    const bytes = buildTinyJpeg({ width: 320, height: 240, padBeforeEoi: 70000 });
    const { r2, response } = await checkOne("screenshot", SHOT_ID, bytes);
    expect(response.status).toBe(201);
    expect(r2.gets).toHaveLength(2);
    // The second get is the two EOI bytes at the end of the file.
    expect(r2.ranges[1]).toEqual({ offset: bytes.byteLength - 2, length: 2 });
  });

  it("catches a missing EOI in a JPEG over 64 KiB", async () => {
    const bytes = buildTinyJpeg({ width: 320, height: 240, padBeforeEoi: 70000 });
    const { r2, response } = await checkOne("screenshot", SHOT_ID, bytes.slice(0, -1));
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:screenshot" });
    expect(r2.gets).toHaveLength(2);
  });

  it.each([
    [65534, 1],
    [65535, 1],
    [65536, 1],
    [65537, 2],
    [65538, 2],
  ])("checks the EOI of a %i-byte JPEG with %i get(s)", async (size, calls) => {
    const plain = buildTinyJpeg({ width: 320, height: 240 });
    const bytes = buildTinyJpeg({
      width: 320,
      height: 240,
      padBeforeEoi: size - plain.byteLength,
    });
    expect(bytes.byteLength).toBe(size);

    const good = await checkOne("screenshot", SHOT_ID, bytes);
    expect(good.response.status).toBe(201);
    expect(good.r2.gets).toHaveLength(calls);

    const broken = bytes.slice();
    broken[size - 1] = 0x00;
    const bad = await checkOne("screenshot", SHOT_ID, broken);
    expect(bad.response.status).toBe(400);
    expect(await readJson(bad.response)).toEqual({ ok: false, error: "invalid:screenshot" });
  });

  it("rejects an empty object as invalid, not 502", async () => {
    const { r2, response } = await checkOne("screenshot", SHOT_ID, new Uint8Array(0));
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:screenshot" });
    expect(r2.objects.size).toBe(0);
  });

  it("checks an M4A with moov at the end", async () => {
    const { r2, response } = await checkOne(
      "audio",
      AUDIO_ID,
      buildM4a({ timescale: 1000, duration: 65000, mdatBytes: 120000 }),
    );
    expect(response.status).toBe(201);
    // First read, moov header, moov bytes.
    expect(r2.gets).toHaveLength(3);
  });

  it("checks a moov that starts inside the first read and ends after it", async () => {
    const { r2, response } = await checkOne(
      "video",
      VIDEO_ID,
      buildMp4({ timescale: 1000, duration: 24000, mdatBytes: 65450 }),
    );
    expect(response.status).toBe(201);
    expect(r2.gets).toHaveLength(2);
    const moov = r2.ranges[1];
    expect(moov?.offset).toBeLessThan(65536);
    expect((moov?.offset ?? 0) + (moov?.length ?? 0)).toBeGreaterThan(65536);
  });

  it("returns 400 invalid:video for a top-level box under 8 bytes", async () => {
    const { r2, response } = await checkOne("video", VIDEO_ID, buildMp4({ badBoxSize: 4 }));
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:video" });
    expect(r2.deletes).toEqual([`video/${VIDEO_ID}.mp4`]);
  });

  it("returns 400 invalid:video after 16 top-level boxes without moov", async () => {
    const { r2, response } = await checkOne("video", VIDEO_ID, buildMp4({ freeBoxes: 16 }));
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:video" });
    expect(r2.gets).toHaveLength(1);
  });

  it("returns 400 invalid:video for a moov over 512 KiB", async () => {
    const { r2, response } = await checkOne("video", VIDEO_ID, buildMp4({ moovPadBytes: 524289 }));
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:video" });
    expect(r2.gets).toHaveLength(1);
  });

  it("returns 400 invalid:screenshot for a screenshot over the size cap", async () => {
    const { r2, response } = await checkOne(
      "screenshot",
      SHOT_ID,
      buildTinyJpeg({ width: 320, height: 240, targetBytes: 460801 }),
    );
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:screenshot" });
    expect(r2.deletes).toEqual([`shots/${SHOT_ID}.jpg`]);
    // The size check fails before the body read matters.
    expect(r2.gets).toHaveLength(1);
  });
});

describe("JSON reports for a public repository", () => {
  it("drops the media IDs without reading or deleting the objects", async () => {
    const r2 = await seededAll();
    const mock = githubMock({ isPrivate: false });
    const response = await sendJson(
      jsonReport({ screenshot: SHOT_ID, audio: AUDIO_ID, video: VIDEO_ID }),
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(201);
    expect(r2.heads).toHaveLength(0);
    expect(r2.gets).toHaveLength(0);
    expect(r2.deletes).toHaveLength(0);
    expect(r2.objects.size).toBe(3);

    const body = issueBody(mock);
    expect(body).not.toContain("Screenshot");
    expect(body).not.toContain("Voice note");
    expect(body).not.toContain("Screen video");
    expect(await readJson(response)).toEqual({
      ok: true,
      reportId: validReportId,
      issueUrl: ISSUE_HTML_URL,
    });
  });

  it("rejects an empty message because the media is dropped", async () => {
    const r2 = await seededAll();
    const body = jsonReport({ video: VIDEO_ID });
    body.message = "";
    delete body.title;
    const response = await sendJson(
      body,
      fakeEnv(true, true, r2.bucket),
      githubMock({ isPrivate: false }).fetchImpl,
    );

    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ ok: false, error: "invalid:message" });
    expect(r2.heads).toHaveLength(0);
  });
});

describe("R2 failures on the JSON path", () => {
  it("returns 502 when get throws", async () => {
    const r2 = createR2Mock({ failGet: true });
    const response = await sendJson(
      jsonReport({ screenshot: SHOT_ID }),
      fakeEnv(true, true, r2.bucket),
    );
    expect(response.status).toBe(502);
    expect(await readJson(response)).toEqual({ ok: false, error: "upstream_failed" });
  });

  it("returns 502 when GitHub rejects the issue and keeps the object", async () => {
    const r2 = await seededAll();
    const mock = createFetchMock((url, init) => {
      if (init.method === "POST" && url.pathname.endsWith("/issues")) {
        return jsonResponse(500, { message: "boom" });
      }
      return githubMock({ isPrivate: true }).fetchImpl(url, init);
    });

    const response = await sendJson(
      jsonReport({ screenshot: SHOT_ID }),
      fakeEnv(true, true, r2.bucket),
      mock.fetchImpl,
    );

    expect(response.status).toBe(502);
    // The client's object is not ours to delete.
    expect(r2.deletes).toHaveLength(0);
    expect(r2.objects.size).toBe(3);
  });
});
