import { type AppLookup, isKnownOrigin, lookupApp } from "./apps";
import { type FeedbackV2, parseReport } from "./contract";
import type { Env } from "./env";
import { evictInstallationToken, getInstallationToken } from "./github/app-auth";
import { createIssue, GitHubApiError, getRepoVisibility } from "./github/issues";
import {
  corsHeaders,
  isPreflightOriginAllowed,
  originAllowed,
  preflightResponse,
} from "./guard/cors";
import { checkLimits, RETRY_AFTER_SECONDS } from "./guard/rate-limit";
import { errorJson, json } from "./http";
import { formatIssue } from "./issue/format";
import { isMultipartContentType, parseMultipart } from "./multipart";

const ALLOW = "POST, OPTIONS";
const IMAGE_ALLOW = "GET, HEAD";
const SCREENSHOT_PATH = /^\/v2\/s\/([0-9a-f]{32})\.jpg$/;
const AUDIO_PATH = /^\/v2\/a\/([0-9a-f]{32})\.m4a$/;
const VIDEO_PATH = /^\/v2\/v\/([0-9a-f]{32})\.mp4$/;

const MEDIA_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow",
  "content-security-policy": "default-src 'none'; sandbox",
  "referrer-policy": "no-referrer",
  "cache-control": "private, max-age=86400",
};

// Early errors happen before the appId is known. Add CORS headers when the
// origin belongs to any app, so a browser client can read the error.
function earlyCors(request: Request): Record<string, string> {
  const origin = request.headers.get("origin");
  return origin !== null && isKnownOrigin(origin) ? corsHeaders(origin) : {};
}

type Target = { owner: string; repo: string };

type Media = {
  screenshot: Uint8Array | undefined;
  audio: Uint8Array | undefined;
  audioSeconds: number | undefined;
  video: Uint8Array | undefined;
  videoSeconds: number | undefined;
};

type UploadedMedia = {
  key: string;
  url: string;
};

// "current": object in R2. "failed": R2 put threw, file the issue without it.
type MediaState = {
  screenshot: UploadedMedia | null;
  screenshotFailed: boolean;
  audio: UploadedMedia | null;
  audioFailed: boolean;
  video: UploadedMedia | null;
  videoFailed: boolean;
};

// A public repository stores nothing, so a report with no text has no body.
class PublicEmptyMessageError extends Error {}

function randomHex16(): string {
  const raw = crypto.getRandomValues(new Uint8Array(16));
  let hex = "";
  for (const byte of raw) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

// Null when the base URL is not an absolute https URL (config bug).
function mediaOrigin(baseUrl: string | undefined): string | null {
  if (typeof baseUrl !== "string" || baseUrl.length === 0) {
    return null;
  }
  try {
    const url = new URL(baseUrl);
    return url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

// Only a definite non-2xx answer proves GitHub did not create the issue.
// A network error or a malformed 2xx may hide a created issue that uses the media.
function isDefiniteRejection(error: unknown): boolean {
  return (
    error instanceof GitHubApiError &&
    error.status !== undefined &&
    (error.status < 200 || error.status >= 300)
  );
}

async function putScreenshot(
  env: Env,
  report: FeedbackV2,
  bytes: Uint8Array,
  state: MediaState,
): Promise<void> {
  if (state.screenshot !== null || state.screenshotFailed) {
    return;
  }
  const origin = mediaOrigin(env.MEDIA_BASE_URL);
  if (origin === null) {
    state.screenshotFailed = true;
    return;
  }

  const hex = randomHex16();
  const key = `shots/${hex}.jpg`;
  try {
    await env.SHOTS.put(key, bytes, {
      httpMetadata: { contentType: "image/jpeg" },
      customMetadata: { appId: report.appId, reportId: report.reportId },
    });
    state.screenshot = { key, url: `${origin}/v2/s/${hex}.jpg` };
  } catch {
    // R2 is down. The text still matters more: file the issue without the image.
    state.screenshotFailed = true;
  }
}

async function putAudio(
  env: Env,
  report: FeedbackV2,
  bytes: Uint8Array,
  state: MediaState,
): Promise<void> {
  if (state.audio !== null || state.audioFailed) {
    return;
  }
  const origin = mediaOrigin(env.MEDIA_BASE_URL);
  if (origin === null) {
    state.audioFailed = true;
    return;
  }

  const hex = randomHex16();
  const key = `voice/${hex}.m4a`;
  try {
    await env.SHOTS.put(key, bytes, {
      httpMetadata: { contentType: "audio/mp4" },
      customMetadata: { appId: report.appId, reportId: report.reportId },
    });
    state.audio = { key, url: `${origin}/v2/a/${hex}.m4a` };
  } catch {
    state.audioFailed = true;
  }
}

async function putVideo(
  env: Env,
  report: FeedbackV2,
  bytes: Uint8Array,
  state: MediaState,
): Promise<void> {
  if (state.video !== null || state.videoFailed) {
    return;
  }
  const origin = mediaOrigin(env.MEDIA_BASE_URL);
  if (origin === null) {
    state.videoFailed = true;
    return;
  }

  const hex = randomHex16();
  const key = `video/${hex}.mp4`;
  try {
    await env.SHOTS.put(key, bytes, {
      httpMetadata: { contentType: "video/mp4" },
      customMetadata: { appId: report.appId, reportId: report.reportId },
    });
    state.video = { key, url: `${origin}/v2/v/${hex}.mp4` };
  } catch {
    state.videoFailed = true;
  }
}

// One attempt: token, visibility, optional R2 uploads, issue. Throws on any failure.
async function fileIssue(
  env: Env,
  target: Target,
  report: FeedbackV2,
  media: Media,
  fetchImpl: typeof fetch,
  state: MediaState,
): Promise<{ isPrivate: boolean; htmlUrl: string }> {
  const token = await getInstallationToken({
    appId: env.GITHUB_APP_ID,
    privateKeyPem: env.GITHUB_APP_PRIVATE_KEY,
    owner: target.owner,
    repo: target.repo,
    fetchImpl,
  });
  const { isPrivate } = await getRepoVisibility(token, target.owner, target.repo, fetchImpl);

  // Public repositories drop all media. An audio-only report then has no body.
  if (!isPrivate && report.message.length === 0) {
    throw new PublicEmptyMessageError();
  }

  if (isPrivate) {
    if (media.screenshot !== undefined) {
      await putScreenshot(env, report, media.screenshot, state);
    }
    if (media.audio !== undefined) {
      await putAudio(env, report, media.audio, state);
    }
    if (media.video !== undefined) {
      await putVideo(env, report, media.video, state);
    }
  }

  const draft = formatIssue(report, {
    isPrivate,
    screenshotUrl: isPrivate ? state.screenshot?.url : undefined,
    screenshotUnavailable: isPrivate && media.screenshot !== undefined && state.screenshotFailed,
    audioUrl: isPrivate ? state.audio?.url : undefined,
    audioUnavailable: isPrivate && media.audio !== undefined && state.audioFailed,
    audioSeconds: media.audioSeconds,
    videoUrl: isPrivate ? state.video?.url : undefined,
    videoUnavailable: isPrivate && media.video !== undefined && state.videoFailed,
    videoSeconds: media.videoSeconds,
  });
  const issue = await createIssue(token, target.owner, target.repo, draft, fetchImpl);
  return { isPrivate, htmlUrl: issue.htmlUrl };
}

async function deleteQuietly(env: Env, key: string): Promise<void> {
  try {
    await env.SHOTS.delete(key);
  } catch {
    // Best-effort cleanup: ignore delete failures.
  }
}

// A revoked or stale cached token gets 401. Evict it and try once more without
// uploading a second R2 object. Delete the objects only when GitHub definitely
// rejected the issue. The 90-day lifecycle rule covers the other cases.
async function fileIssueWithRetry(
  env: Env,
  target: Target,
  report: FeedbackV2,
  media: Media,
  fetchImpl: typeof fetch,
): Promise<{ isPrivate: boolean; htmlUrl: string }> {
  const state: MediaState = {
    screenshot: null,
    screenshotFailed: false,
    audio: null,
    audioFailed: false,
    video: null,
    videoFailed: false,
  };

  try {
    try {
      return await fileIssue(env, target, report, media, fetchImpl, state);
    } catch (error) {
      if (error instanceof GitHubApiError && error.status === 401) {
        evictInstallationToken(target.owner, target.repo);
        return await fileIssue(env, target, report, media, fetchImpl, state);
      }
      throw error;
    }
  } catch (error) {
    if (isDefiniteRejection(error)) {
      if (state.screenshot !== null) {
        await deleteQuietly(env, state.screenshot.key);
      }
      if (state.audio !== null) {
        await deleteQuietly(env, state.audio.key);
      }
      if (state.video !== null) {
        await deleteQuietly(env, state.video.key);
      }
    }
    throw error;
  }
}

export async function handleFeedback(
  request: Request,
  env: Env,
  lookup: AppLookup = lookupApp,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  // 1. The v2 endpoint takes multipart only.
  if (!isMultipartContentType(request.headers.get("content-type"))) {
    return errorJson(415, "unsupported_media_type", earlyCors(request));
  }

  // 2. Cap and parse the multipart body.
  const parsed = await parseMultipart(request);
  if (!parsed.ok) {
    return errorJson(parsed.status, parsed.error, earlyCors(request));
  }

  let payload: unknown;
  try {
    payload = JSON.parse(parsed.value.reportText);
  } catch {
    return errorJson(400, "invalid_json", earlyCors(request));
  }

  const result = parseReport(payload, {
    hasAudio: parsed.value.audio !== undefined,
    hasVideo: parsed.value.video !== undefined,
  });
  if (!result.ok) {
    return errorJson(400, result.error, earlyCors(request));
  }

  const report = result.value;
  const media: Media = {
    screenshot: parsed.value.screenshot,
    audio: parsed.value.audio,
    audioSeconds: parsed.value.audioSeconds,
    video: parsed.value.video,
    videoSeconds: parsed.value.videoSeconds,
  };
  const { appId, installId, reportId } = report;

  // 3. Kill switch: unknown or disabled app.
  const app = lookup(appId);
  if (app === undefined || !app.enabled) {
    return errorJson(403, "app_not_allowed");
  }

  // 4. CORS: browsers must send an origin listed for this app.
  const origin = request.headers.get("origin");
  if (!originAllowed(app.origins, origin)) {
    return errorJson(403, "origin_not_allowed");
  }
  const cors = corsHeaders(origin);

  // A malformed apps.json entry is a config bug. Fail before the rate limits.
  const target = splitRepo(app.repo);
  if (target === null) {
    return errorJson(500, "repo_not_configured", cors);
  }

  // 5. Abuse limits: per install first, then per app.
  if (!(await checkLimits(env, appId, installId))) {
    return errorJson(429, "rate_limited", {
      ...cors,
      "retry-after": RETRY_AFTER_SECONDS,
    });
  }

  // 6. Create the issue. Any upstream failure returns 502, so the client
  // keeps its draft.
  try {
    const issue = await fileIssueWithRetry(env, target, report, media, fetchImpl);

    const responseBody: { ok: true; reportId: string; issueUrl?: string } = {
      ok: true,
      reportId,
    };
    // Public repos only: the issue URL is public content.
    if (!issue.isPrivate) {
      responseBody.issueUrl = issue.htmlUrl;
    }
    return json(201, responseBody, cors);
  } catch (error) {
    if (error instanceof PublicEmptyMessageError) {
      return errorJson(400, "invalid:message", cors);
    }
    return errorJson(502, "upstream_failed", cors);
  }
}

// `owner/repo` from apps.json. A malformed entry is a configuration bug.
function splitRepo(repo: string): { owner: string; repo: string } | null {
  const parts = repo.split("/");
  if (parts.length !== 2) {
    return null;
  }
  const [owner, name] = parts;
  if (owner === undefined || name === undefined || owner.length === 0 || name.length === 0) {
    return null;
  }
  return { owner, repo: name };
}

export function handlePreflight(
  request: Request,
  isKnown: (origin: string) => boolean = isKnownOrigin,
): Response {
  const origin = request.headers.get("origin");
  if (!isPreflightOriginAllowed(origin, isKnown)) {
    return errorJson(403, "origin_not_allowed");
  }
  return preflightResponse(origin as string);
}

function objectHeaders(
  contentType: string,
  object: R2Object | R2ObjectBody,
): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": contentType,
    ...MEDIA_HEADERS,
  };
  if (typeof object.size === "number" && Number.isFinite(object.size)) {
    headers["content-length"] = String(object.size);
  }
  if (typeof object.httpEtag === "string" && object.httpEtag.length > 0) {
    headers.etag = object.httpEtag;
  }
  return headers;
}

async function handleScreenshot(method: "GET" | "HEAD", env: Env, key: string): Promise<Response> {
  let object: R2Object | R2ObjectBody | null;
  try {
    object = method === "HEAD" ? await env.SHOTS.head(key) : await env.SHOTS.get(key);
  } catch {
    return errorJson(502, "upstream_failed");
  }

  if (object === null) {
    return errorJson(404, "not_found");
  }

  const headers = objectHeaders("image/jpeg", object);
  if (method === "HEAD" || !("body" in object)) {
    return new Response(null, { status: 200, headers });
  }

  return new Response((object as R2ObjectBody).body, { status: 200, headers });
}

type ByteRange = {
  offset: number;
  end: number;
  length: number;
};

const DIGITS = /^\d+$/;

// Single `bytes=` range only. A suffix range (`bytes=-N`) counts from the end.
function parseRange(value: string, size: number): ByteRange | null {
  if (!value.startsWith("bytes=")) {
    return null;
  }
  const spec = value.slice("bytes=".length).trim();
  if (spec.length === 0 || spec.includes(",")) {
    return null;
  }
  const dash = spec.indexOf("-");
  if (dash < 0) {
    return null;
  }
  const startText = spec.slice(0, dash).trim();
  const endText = spec.slice(dash + 1).trim();

  if (size < 1) {
    return null;
  }

  if (startText.length === 0) {
    if (!DIGITS.test(endText)) {
      return null;
    }
    const suffix = Number(endText);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) {
      return null;
    }
    const length = Math.min(suffix, size);
    return { offset: size - length, end: size - 1, length };
  }

  if (!DIGITS.test(startText)) {
    return null;
  }
  const start = Number(startText);
  if (!Number.isSafeInteger(start) || start >= size) {
    return null;
  }

  if (endText.length === 0) {
    return { offset: start, end: size - 1, length: size - start };
  }

  if (!DIGITS.test(endText)) {
    return null;
  }
  const end = Number(endText);
  if (!Number.isSafeInteger(end) || end < start) {
    return null;
  }
  const capped = Math.min(end, size - 1);
  return { offset: start, end: capped, length: capped - start + 1 };
}

async function handleMediaRange(
  method: "GET" | "HEAD",
  request: Request,
  env: Env,
  key: string,
  contentType: string,
): Promise<Response> {
  const rangeHeader = request.headers.get("range");

  if (rangeHeader === null) {
    let object: R2Object | R2ObjectBody | null;
    try {
      object = method === "HEAD" ? await env.SHOTS.head(key) : await env.SHOTS.get(key);
    } catch {
      return errorJson(502, "upstream_failed");
    }
    if (object === null) {
      return errorJson(404, "not_found");
    }
    const headers = { ...objectHeaders(contentType, object), "accept-ranges": "bytes" };
    if (method === "HEAD" || !("body" in object)) {
      return new Response(null, { status: 200, headers });
    }
    return new Response((object as R2ObjectBody).body, { status: 200, headers });
  }

  let head: R2Object | null;
  try {
    head = await env.SHOTS.head(key);
  } catch {
    return errorJson(502, "upstream_failed");
  }
  if (head === null) {
    return errorJson(404, "not_found");
  }

  const size = head.size;
  const range = parseRange(rangeHeader, size);
  if (range === null) {
    return errorJson(416, "range_not_satisfiable", {
      ...MEDIA_HEADERS,
      "accept-ranges": "bytes",
      "content-range": `bytes */${size}`,
    });
  }

  if (method === "HEAD") {
    return new Response(null, {
      status: 206,
      headers: {
        ...objectHeaders(contentType, head),
        "accept-ranges": "bytes",
        "content-length": String(range.length),
        "content-range": `bytes ${range.offset}-${range.end}/${size}`,
      },
    });
  }

  let object: R2ObjectBody | null;
  try {
    object = await env.SHOTS.get(key, {
      range: { offset: range.offset, length: range.length },
    });
  } catch {
    return errorJson(502, "upstream_failed");
  }
  if (object === null) {
    return errorJson(404, "not_found");
  }

  const headers = {
    ...objectHeaders(contentType, object),
    "accept-ranges": "bytes",
    "content-length": String(range.length),
    "content-range": `bytes ${range.offset}-${range.end}/${size}`,
  };
  return new Response(object.body, { status: 206, headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);

    const shotMatch = SCREENSHOT_PATH.exec(pathname);
    if (shotMatch !== null) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorJson(405, "method_not_allowed", { allow: IMAGE_ALLOW });
      }
      const hex = shotMatch[1];
      if (hex === undefined) {
        return errorJson(404, "not_found");
      }
      return handleScreenshot(request.method, env, `shots/${hex}.jpg`);
    }

    const audioMatch = AUDIO_PATH.exec(pathname);
    if (audioMatch !== null) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorJson(405, "method_not_allowed", { allow: IMAGE_ALLOW });
      }
      const hex = audioMatch[1];
      if (hex === undefined) {
        return errorJson(404, "not_found");
      }
      return handleMediaRange(request.method, request, env, `voice/${hex}.m4a`, "audio/mp4");
    }

    const videoMatch = VIDEO_PATH.exec(pathname);
    if (videoMatch !== null) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorJson(405, "method_not_allowed", { allow: IMAGE_ALLOW });
      }
      const hex = videoMatch[1];
      if (hex === undefined) {
        return errorJson(404, "not_found");
      }
      return handleMediaRange(request.method, request, env, `video/${hex}.mp4`, "video/mp4");
    }

    if (pathname !== "/v2/feedback") {
      return errorJson(404, "not_found");
    }

    switch (request.method) {
      case "POST":
        return handleFeedback(request, env);
      case "OPTIONS":
        return handlePreflight(request);
      default:
        return errorJson(405, "method_not_allowed", { allow: ALLOW });
    }
  },
};
