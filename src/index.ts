import { type AppLookup, isKnownOrigin, lookupApp } from "./apps";
import { type FeedbackV1, parseFeedback } from "./contract";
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

const MAX_TEXT_BODY_BYTES = 16384;
// 614400 base64 bytes + a 16384-byte text part + room for JSON escapes
// (`\uXXXX` pairs in the message, `\/` in base64).
const MAX_BODY_BYTES = 720896;
// The text part may grow by this much from JSON key and quote overhead.
const TEXT_PART_SLACK = 64;
const ALLOW = "POST, OPTIONS";
const IMAGE_ALLOW = "GET, HEAD";
const SCREENSHOT_PATH = /^\/v1\/s\/([0-9a-f]{32})\.jpg$/;

type BodyResult =
  | { ok: true; text: string; byteLength: number }
  | { ok: false; status: number; error: string };

const TOO_LARGE: BodyResult = { ok: false, status: 413, error: "payload_too_large" };

// Check the declared size first. Then stream the body and stop at the cap,
// so a chunked body with no Content-Length is never fully buffered.
async function readBody(request: Request): Promise<BodyResult> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const size = Number(declared);
    if (Number.isFinite(size) && size > MAX_BODY_BYTES) {
      return TOO_LARGE;
    }
  }
  if (request.body === null) {
    return { ok: true, text: "", byteLength: 0 };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        return TOO_LARGE;
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: "invalid_body" };
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(bytes), byteLength: total };
}

// Early errors happen before the appId is known. Add CORS headers when the
// origin belongs to any app, so a browser client can read the error.
function earlyCors(request: Request): Record<string, string> {
  const origin = request.headers.get("origin");
  return origin !== null && isKnownOrigin(origin) ? corsHeaders(origin) : {};
}

type Target = { owner: string; repo: string };

type UploadedShot = {
  key: string;
  url: string;
};

// "stored": object in R2. "failed": R2 put threw, file the issue without it.
type ShotState = { current: UploadedShot | null; failed: boolean };

function randomHex16(): string {
  const raw = crypto.getRandomValues(new Uint8Array(16));
  let hex = "";
  for (const byte of raw) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

// Null when the base URL is not an absolute https URL (config bug).
function screenshotUrlFor(baseUrl: string | undefined, hex: string): string | null {
  if (typeof baseUrl !== "string" || !baseUrl.startsWith("https://")) {
    return null;
  }
  const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return `${base}${hex}.jpg`;
}

// Only a definite non-2xx answer proves GitHub did not create the issue.
// A network error or a malformed 2xx may hide a created issue that uses the image.
function isDefiniteRejection(error: unknown): boolean {
  return (
    error instanceof GitHubApiError &&
    error.status !== undefined &&
    (error.status < 200 || error.status >= 300)
  );
}

// One attempt: token, visibility, optional R2 upload, issue. Throws on any failure.
async function fileIssue(
  env: Env,
  target: Target,
  report: FeedbackV1,
  fetchImpl: typeof fetch,
  shotState: ShotState,
): Promise<{ isPrivate: boolean; htmlUrl: string }> {
  const token = await getInstallationToken({
    appId: env.GITHUB_APP_ID,
    privateKeyPem: env.GITHUB_APP_PRIVATE_KEY,
    owner: target.owner,
    repo: target.repo,
    fetchImpl,
  });
  const { isPrivate } = await getRepoVisibility(token, target.owner, target.repo, fetchImpl);

  if (
    isPrivate &&
    report.screenshot !== undefined &&
    shotState.current === null &&
    !shotState.failed
  ) {
    const hex = randomHex16();
    const key = `shots/${hex}.jpg`;
    const url = screenshotUrlFor(env.SCREENSHOT_BASE_URL, hex);
    if (url === null) {
      shotState.failed = true;
    } else {
      try {
        await env.SHOTS.put(key, report.screenshot, {
          httpMetadata: { contentType: "image/jpeg" },
          customMetadata: { appId: report.appId, reportId: report.reportId },
        });
        shotState.current = { key, url };
      } catch {
        // R2 is down. The text still matters more: file the issue without the image.
        shotState.failed = true;
      }
    }
  }

  const draft = formatIssue(report, {
    isPrivate,
    screenshotUrl: isPrivate ? shotState.current?.url : undefined,
    screenshotUnavailable: isPrivate && report.screenshot !== undefined && shotState.failed,
  });
  const issue = await createIssue(token, target.owner, target.repo, draft, fetchImpl);
  return { isPrivate, htmlUrl: issue.htmlUrl };
}

// A revoked or stale cached token gets 401. Evict it and try once more without
// uploading a second R2 object. Delete the object only when GitHub definitely
// rejected the issue. The 180-day lifecycle rule covers the other cases.
async function fileIssueWithRetry(
  env: Env,
  target: Target,
  report: FeedbackV1,
  fetchImpl: typeof fetch,
): Promise<{ isPrivate: boolean; htmlUrl: string }> {
  const shotState: ShotState = { current: null, failed: false };

  try {
    try {
      return await fileIssue(env, target, report, fetchImpl, shotState);
    } catch (error) {
      if (error instanceof GitHubApiError && error.status === 401) {
        evictInstallationToken(target.owner, target.repo);
        return await fileIssue(env, target, report, fetchImpl, shotState);
      }
      throw error;
    }
  } catch (error) {
    if (shotState.current !== null && isDefiniteRejection(error)) {
      try {
        await env.SHOTS.delete(shotState.current.key);
      } catch {
        // Best-effort cleanup: ignore delete failures.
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
  const body = await readBody(request);
  if (!body.ok) {
    return errorJson(body.status, body.error, earlyCors(request));
  }
  // Cheap pre-check before JSON.parse: a large body must at least name a screenshot.
  if (body.byteLength > MAX_TEXT_BODY_BYTES && !body.text.includes('"screenshot"')) {
    return errorJson(413, "payload_too_large", earlyCors(request));
  }

  let payload: unknown;
  try {
    payload = JSON.parse(body.text);
  } catch {
    return errorJson(400, "invalid_json", earlyCors(request));
  }

  // The text part keeps the old 16384-byte cap. Subtract the raw screenshot
  // string (each "/" may arrive escaped as "\/") and allow small JSON overhead.
  if (body.byteLength > MAX_TEXT_BODY_BYTES) {
    const raw =
      typeof payload === "object" && payload !== null && !Array.isArray(payload)
        ? (payload as Record<string, unknown>).screenshot
        : undefined;
    const rawBytes = typeof raw === "string" ? raw.length + countSlashes(raw) : 0;
    if (body.byteLength - rawBytes > MAX_TEXT_BODY_BYTES + TEXT_PART_SLACK) {
      return errorJson(413, "payload_too_large", earlyCors(request));
    }
  }

  const result = parseFeedback(payload);
  if (!result.ok) {
    return errorJson(400, result.error, earlyCors(request));
  }

  const { appId, installId, reportId } = result.value;

  // 1. Kill switch: unknown or disabled app.
  const app = lookup(appId);
  if (app === undefined || !app.enabled) {
    return errorJson(403, "app_not_allowed");
  }

  // 2. CORS: browsers must send an origin listed for this app.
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

  // 3. Abuse limits: per install first, then per app.
  if (!(await checkLimits(env, appId, installId))) {
    return errorJson(429, "rate_limited", {
      ...cors,
      "retry-after": RETRY_AFTER_SECONDS,
    });
  }

  // 4. Create the issue. Any upstream failure returns 502, so the client
  // keeps its draft.
  try {
    const issue = await fileIssueWithRetry(env, target, result.value, fetchImpl);

    const payload: { ok: true; reportId: string; issueUrl?: string } = {
      ok: true,
      reportId,
    };
    // Public repos only: the issue URL is public content.
    if (!issue.isPrivate) {
      payload.issueUrl = issue.htmlUrl;
    }
    return json(201, payload, cors);
  } catch {
    return errorJson(502, "upstream_failed", cors);
  }
}

function countSlashes(value: string): number {
  let count = 0;
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) === 47) {
      count += 1;
    }
  }
  return count;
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

  const headers: Record<string, string> = {
    "content-type": "image/jpeg",
    "x-content-type-options": "nosniff",
    "x-robots-tag": "noindex, nofollow",
    "content-security-policy": "default-src 'none'; sandbox",
    "referrer-policy": "no-referrer",
    "cache-control": "private, max-age=86400",
  };
  if (typeof object.size === "number" && Number.isFinite(object.size)) {
    headers["content-length"] = String(object.size);
  }
  if (typeof object.httpEtag === "string" && object.httpEtag.length > 0) {
    headers.etag = object.httpEtag;
  }

  if (method === "HEAD" || !("body" in object)) {
    return new Response(null, { status: 200, headers });
  }

  return new Response((object as R2ObjectBody).body, { status: 200, headers });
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

    if (pathname !== "/v1/feedback") {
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
