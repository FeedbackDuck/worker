import { handleApiRequest } from "./api/router";
import { parseJsonSafe } from "./api/shared";
import { type AppLookup, isKnownOrigin, lookupApp } from "./apps";
import { decodeText, readCappedBody } from "./body";
import { deriveStoredTitle } from "./channels/format";
import { type FeedbackV2, MEDIA_KINDS, type MediaKind, parseReport } from "./contract";
import { runDueRetries, runScheduledTasks } from "./delivery/cron";
import { dispatchDeliveryIds } from "./delivery/dispatch";
import type { Env } from "./env";
import { evictInstallationToken, getInstallationToken, type WaitUntil } from "./github/app-auth";
import { createIssue, GitHubApiError, getRepoVisibility } from "./github/issues";
import { handleGitHubWebhook } from "./github/webhook";
import {
  corsHeaders,
  isPreflightOriginAllowed,
  originAllowed,
  preflightResponse,
} from "./guard/cors";
import { checkLimits, checkUploadLimit, RETRY_AFTER_SECONDS } from "./guard/rate-limit";
import { errorJson, isJsonContentType, json } from "./http";
import { formatIssue } from "./issue/format";
import { mediaHref, mediaKey, specFor } from "./media/limits";
import { checkMediaObject } from "./media/verify";
import { isMultipartContentType, parseMultipart, REPORT_MAX_BYTES } from "./multipart";
import { presignConfig, presignUpload } from "./r2/presign";
import { insertDelivery, insertEvent, loadAppRouting, planRoute } from "./routing/store";
import { parseUploadsRequest, UPLOADS_MAX_BYTES } from "./uploads";

const ALLOW = "POST, OPTIONS";
const IMAGE_ALLOW = "GET, HEAD";
const UPLOADS_PATH = "/v2/uploads";
const FEEDBACK_PATH = "/v2/feedback";
// Under /v2/, because a Cloudflare Access setup lets only /v2/* pass without a login.
const GITHUB_WEBHOOK_PATH = "/v2/github/webhook";
// A new report also retries a few old deliveries.
const INGEST_RETRY_LIMIT = 2;
const MAX_SENDS_WITH_RETRIES = 5;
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

// Media arrives in one of two shapes. The multipart path carries bytes that
// the Worker stores. The JSON path carries R2 IDs that the client uploaded.
type Media = {
  bytes: Partial<Record<MediaKind, Uint8Array>>;
  ids: Partial<Record<MediaKind, string>>;
  // Durations that the multipart path already read from the file.
  seconds: Partial<Record<MediaKind, number>>;
};

type StoredMedia = {
  key: string;
  url: string;
  seconds?: number;
};

// "stored": an R2 object with a URL. "failed": the store step failed, so the
// issue still goes out without the file. "uploaded" marks the objects that
// this Worker wrote, so cleanup never deletes a client's upload.
type MediaState = {
  stored: Partial<Record<MediaKind, StoredMedia>>;
  failed: Partial<Record<MediaKind, true>>;
  uploaded: Partial<Record<MediaKind, true>>;
};

// A public repository stores nothing, so a report with no text has no body.
class PublicEmptyMessageError extends Error {}

// An uploaded object is missing, holds the wrong media, or belongs to another
// report. The handler turns this into 400.
class MediaError extends Error {
  readonly error: string;

  constructor(error: string) {
    super(error);
    this.name = "MediaError";
    this.error = error;
  }
}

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

function withSeconds(media: StoredMedia, seconds: number | undefined): StoredMedia {
  return seconds === undefined ? media : { ...media, seconds };
}

async function deleteQuietly(env: Env, key: string): Promise<void> {
  try {
    await env.SHOTS.delete(key);
  } catch {
    // Best-effort cleanup: ignore delete failures.
  }
}

// One kind at a time. The second call in an attempt does nothing, so the 401
// retry never uploads or reads the same file twice.
async function prepareMediaKind(
  env: Env,
  report: FeedbackV2,
  kind: MediaKind,
  media: Media,
  state: MediaState,
): Promise<void> {
  if (state.stored[kind] !== undefined || state.failed[kind] === true) {
    return;
  }

  const origin = mediaOrigin(env.MEDIA_BASE_URL);
  const id = media.ids[kind];

  // JSON report: the object is already in R2. Check it before the issue.
  if (id !== undefined) {
    const check = await checkMediaObject(env.SHOTS, kind, id, report.appId, report.reportId);
    if (!check.ok) {
      // The report fails as a whole. Delete every file it names, so a retry
      // with new uploads leaves no orphans.
      for (const other of MEDIA_KINDS) {
        const otherId = media.ids[other];
        if (otherId !== undefined) {
          await deleteQuietly(env, mediaKey(other, otherId));
        }
      }
      throw new MediaError(check.error);
    }
    if (origin === null) {
      state.failed[kind] = true;
      return;
    }
    const seconds = check.seconds ?? media.seconds[kind];
    state.stored[kind] = withSeconds(
      { key: mediaKey(kind, id), url: mediaHref(origin, kind, id) },
      seconds,
    );
    return;
  }

  // Multipart: the Worker still holds the bytes and stores them.
  const bytes = media.bytes[kind];
  if (bytes === undefined) {
    return;
  }
  if (origin === null) {
    state.failed[kind] = true;
    return;
  }

  const newId = randomHex16();
  const key = mediaKey(kind, newId);
  try {
    await env.SHOTS.put(key, bytes, {
      httpMetadata: { contentType: specFor(kind).contentType },
      customMetadata: { "app-id": report.appId, "report-id": report.reportId },
    });
    state.stored[kind] = withSeconds(
      { key, url: mediaHref(origin, kind, newId) },
      media.seconds[kind],
    );
    state.uploaded[kind] = true;
  } catch {
    // R2 is down. The text still matters more: file the issue without the file.
    state.failed[kind] = true;
  }
}

// One attempt: token, visibility, media checks, issue. Throws on any failure.
async function fileIssue(
  env: Env,
  target: Target,
  report: FeedbackV2,
  media: Media,
  fetchImpl: typeof fetch,
  state: MediaState,
  waitUntil?: WaitUntil | undefined,
): Promise<{ isPrivate: boolean; htmlUrl: string }> {
  const token = await getInstallationToken({
    appId: env.GITHUB_APP_ID ?? "",
    privateKeyPem: env.GITHUB_APP_PRIVATE_KEY ?? "",
    owner: target.owner,
    repo: target.repo,
    fetchImpl,
    waitUntil,
  });
  const { isPrivate } = await getRepoVisibility(token, target.owner, target.repo, fetchImpl);

  // Public repositories drop all media. An audio-only report then has no body.
  if (!isPrivate && report.message.length === 0) {
    throw new PublicEmptyMessageError();
  }

  if (isPrivate) {
    for (const kind of MEDIA_KINDS) {
      await prepareMediaKind(env, report, kind, media, state);
    }
  }

  const draft = formatIssue(report, {
    isPrivate,
    screenshotUrl: isPrivate ? state.stored.screenshot?.url : undefined,
    screenshotUnavailable:
      isPrivate && media.bytes.screenshot !== undefined && state.failed.screenshot === true,
    audioUrl: isPrivate ? state.stored.audio?.url : undefined,
    audioUnavailable: isPrivate && media.bytes.audio !== undefined && state.failed.audio === true,
    audioSeconds: state.stored.audio?.seconds,
    videoUrl: isPrivate ? state.stored.video?.url : undefined,
    videoUnavailable: isPrivate && media.bytes.video !== undefined && state.failed.video === true,
    videoSeconds: state.stored.video?.seconds,
  });
  const issue = await createIssue(token, target.owner, target.repo, draft, fetchImpl);
  return { isPrivate, htmlUrl: issue.htmlUrl };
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
  waitUntil?: WaitUntil | undefined,
): Promise<{ isPrivate: boolean; htmlUrl: string }> {
  const state: MediaState = { stored: {}, failed: {}, uploaded: {} };

  try {
    try {
      return await fileIssue(env, target, report, media, fetchImpl, state, waitUntil);
    } catch (error) {
      if (error instanceof GitHubApiError && error.status === 401) {
        // The delete must finish before the retry, so the retry mints a new
        // token instead of reading the rejected shared entry.
        await evictInstallationToken({
          appId: env.GITHUB_APP_ID ?? "",
          owner: target.owner,
          repo: target.repo,
        });
        return await fileIssue(env, target, report, media, fetchImpl, state, waitUntil);
      }
      throw error;
    }
  } catch (error) {
    if (isDefiniteRejection(error)) {
      for (const kind of MEDIA_KINDS) {
        const stored = state.stored[kind];
        // The client sent a JSON report's file. Leave it for its next try.
        if (stored !== undefined && state.uploaded[kind] === true) {
          await deleteQuietly(env, stored.key);
        }
      }
    }
    throw error;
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

// Guards, rate limits, and the issue call. Both body paths end here.
async function submitReportToD1(
  request: Request,
  env: Env,
  db: D1Database,
  report: FeedbackV2,
  media: Media,
  fetchImpl: typeof fetch,
  waitUntil?: WaitUntil | undefined,
): Promise<Response> {
  const { appId, installId, reportId } = report;

  const appRow = await db
    .prepare("SELECT id, enabled, origins_json, product_id, default_action FROM apps WHERE id = ?")
    .bind(appId)
    .first<{
      id: string;
      enabled: number;
      origins_json: string;
      product_id: string | null;
      default_action: string;
    }>();
  if (appRow === null || appRow.enabled !== 1) {
    return errorJson(403, "app_not_allowed");
  }

  const origins = parseJsonSafe<string[]>(appRow.origins_json, []);
  const origin = request.headers.get("origin");
  if (!originAllowed(origins, origin)) {
    return errorJson(403, "origin_not_allowed");
  }
  const cors = corsHeaders(origin);

  if (!(await checkLimits(env, appId, installId))) {
    return errorJson(429, "rate_limited", {
      ...cors,
      "retry-after": RETRY_AFTER_SECONDS,
    });
  }

  // Idempotency: SDK retries with the same reportId must not duplicate deliveries.
  const existing = await db.prepare("SELECT id FROM reports WHERE id = ?").bind(reportId).first();
  if (existing !== null) {
    return json(201, { ok: true, reportId }, cors);
  }

  const state: MediaState = { stored: {}, failed: {}, uploaded: {} };
  try {
    for (const kind of MEDIA_KINDS) {
      await prepareMediaKind(env, report, kind, media, state);
    }
  } catch (error) {
    if (error instanceof MediaError) {
      return errorJson(400, error.error, cors);
    }
    return errorJson(502, "upstream_failed", cors);
  }

  const title = deriveStoredTitle(report, state.stored.audio?.seconds, state.stored.video?.seconds);
  const nowIso = new Date().toISOString();
  const plan = planRoute(
    await loadAppRouting(db, appId, appRow.product_id, appRow.default_action),
    {
      type: report.type,
      title,
      message: report.message,
      email: report.email ?? null,
      platform: report.diagnostics.platform,
      appVersion: report.diagnostics.appVersion,
      hasScreenshot: state.stored.screenshot !== undefined,
      hasVoice: state.stored.audio !== undefined,
      hasVideo: state.stored.video !== undefined,
      videoSeconds: state.stored.video?.seconds ?? null,
    },
  );
  const deliveryIds: string[] = [];

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT OR IGNORE INTO reports
          (id, app_id, type, title, message, email, status, platform, os_version, app_version, build, locale,
           screenshot_key, audio_key, audio_seconds, video_key, video_seconds, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        reportId,
        appId,
        report.type,
        title,
        report.message,
        report.email ?? null,
        plan.action === "spam" ? "spam" : "new",
        report.diagnostics.platform,
        report.diagnostics.osVersion,
        report.diagnostics.appVersion,
        report.diagnostics.build,
        report.diagnostics.locale,
        state.stored.screenshot?.key ?? null,
        state.stored.audio?.key ?? null,
        state.stored.audio?.seconds ?? null,
        state.stored.video?.key ?? null,
        state.stored.video?.seconds ?? null,
        nowIso,
        nowIso,
      ),
  ];

  if (plan.rule !== null) {
    statements.push(
      insertEvent(
        db,
        reportId,
        "routed",
        "rule",
        { ruleId: plan.rule.id, ruleName: plan.rule.name, action: plan.action },
        nowIso,
      ),
    );
  }
  for (const destination of plan.destinations) {
    const id = crypto.randomUUID();
    const held = plan.action === "hold";
    if (!held) {
      deliveryIds.push(id);
    }
    statements.push(
      insertDelivery(db, {
        id,
        reportId,
        destination,
        status: held ? "held" : "pending",
        now: nowIso,
      }),
    );
  }

  const [reportInsert] = await db.batch(statements);
  if (reportInsert?.meta.changes === 0) {
    // Another request saved this report first and has its own files and sends.
    for (const kind of MEDIA_KINDS) {
      const stored = state.stored[kind];
      if (stored !== undefined && state.uploaded[kind] === true) {
        await deleteQuietly(env, stored.key);
      }
    }
    return json(201, { ok: true, reportId }, cors);
  }

  if (deliveryIds.length > 0) {
    const dispatchWork = dispatchDeliveryIds(db, deliveryIds, env, fetchImpl, waitUntil);
    if (waitUntil !== undefined) {
      waitUntil(dispatchWork);
    } else {
      await dispatchWork;
    }
  }
  // Workers Free allows 50 subrequests, so a report with many sends leaves no room.
  if (deliveryIds.length <= MAX_SENDS_WITH_RETRIES) {
    waitUntil?.(runDueRetries(env, fetchImpl, Date.now(), INGEST_RETRY_LIMIT));
  }

  return json(201, { ok: true, reportId }, cors);
}

async function submitReport(
  request: Request,
  env: Env,
  report: FeedbackV2,
  media: Media,
  lookup: AppLookup,
  fetchImpl: typeof fetch,
  waitUntil?: WaitUntil | undefined,
): Promise<Response> {
  if (env.DB !== undefined && lookup === lookupApp) {
    return submitReportToD1(request, env, env.DB, report, media, fetchImpl, waitUntil);
  }
  const { appId, installId, reportId } = report;

  // Kill switch: unknown or disabled app.
  const app = lookup(appId);
  if (app === undefined || !app.enabled) {
    return errorJson(403, "app_not_allowed");
  }

  // CORS: browsers must send an origin listed for this app.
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

  // Abuse limits: per install first, then per app.
  if (!(await checkLimits(env, appId, installId))) {
    return errorJson(429, "rate_limited", {
      ...cors,
      "retry-after": RETRY_AFTER_SECONDS,
    });
  }

  // Any upstream failure returns 502, so the client keeps its draft.
  try {
    const issue = await fileIssueWithRetry(env, target, report, media, fetchImpl, waitUntil);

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
    if (error instanceof MediaError) {
      return errorJson(400, error.error, cors);
    }
    return errorJson(502, "upstream_failed", cors);
  }
}

// POST /v2/feedback with a multipart body: report text plus optional parts.
async function handleMultipartReport(
  request: Request,
  env: Env,
  lookup: AppLookup,
  fetchImpl: typeof fetch,
  waitUntil?: WaitUntil | undefined,
): Promise<Response> {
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
    // The multipart path no longer carries a video part.
    hasVideo: false,
  });
  if (!result.ok) {
    return errorJson(400, result.error, earlyCors(request));
  }

  const media: Media = { bytes: {}, ids: {}, seconds: {} };
  if (parsed.value.screenshot !== undefined) {
    media.bytes.screenshot = parsed.value.screenshot;
  }
  if (parsed.value.audio !== undefined) {
    media.bytes.audio = parsed.value.audio;
  }
  const audioSeconds = parsed.value.audioSeconds;
  if (audioSeconds !== undefined) {
    media.seconds.audio = audioSeconds;
  }

  return submitReport(request, env, result.value, media, lookup, fetchImpl, waitUntil);
}

// POST /v2/feedback with a JSON body: report text plus media IDs.
async function handleJsonReport(
  request: Request,
  env: Env,
  lookup: AppLookup,
  fetchImpl: typeof fetch,
  waitUntil?: WaitUntil | undefined,
): Promise<Response> {
  const raw = await readCappedBody(request, REPORT_MAX_BYTES);
  if (raw === "too_large") {
    return errorJson(413, "payload_too_large", earlyCors(request));
  }
  if (raw === "unreadable") {
    return errorJson(400, "invalid_body", earlyCors(request));
  }
  const text = decodeText(raw);
  if (text === null) {
    return errorJson(400, "invalid_json", earlyCors(request));
  }

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return errorJson(400, "invalid_json", earlyCors(request));
  }

  const result = parseReport(payload, { hasAudio: false, hasVideo: false });
  if (!result.ok) {
    return errorJson(400, result.error, earlyCors(request));
  }

  const media: Media = { bytes: {}, ids: result.value.media ?? {}, seconds: {} };
  return submitReport(request, env, result.value, media, lookup, fetchImpl, waitUntil);
}

export async function handleFeedback(
  request: Request,
  env: Env,
  lookup: AppLookup = lookupApp,
  fetchImpl: typeof fetch = fetch,
  waitUntil?: WaitUntil | undefined,
): Promise<Response> {
  const contentType = request.headers.get("content-type");
  if (isMultipartContentType(contentType)) {
    return handleMultipartReport(request, env, lookup, fetchImpl, waitUntil);
  }
  if (isJsonContentType(contentType)) {
    return handleJsonReport(request, env, lookup, fetchImpl, waitUntil);
  }
  return errorJson(415, "unsupported_media_type", earlyCors(request));
}

// POST /v2/uploads: one write-once presigned PUT URL per file.
export async function handleUploads(
  request: Request,
  env: Env,
  lookup: AppLookup = lookupApp,
  fetchImpl: typeof fetch = fetch,
  waitUntil?: WaitUntil | undefined,
): Promise<Response> {
  if (!isJsonContentType(request.headers.get("content-type"))) {
    return errorJson(415, "unsupported_media_type", earlyCors(request));
  }

  const raw = await readCappedBody(request, UPLOADS_MAX_BYTES);
  if (raw === "too_large") {
    return errorJson(413, "payload_too_large", earlyCors(request));
  }
  if (raw === "unreadable") {
    return errorJson(400, "invalid_body", earlyCors(request));
  }
  const text = decodeText(raw);
  if (text === null) {
    return errorJson(400, "invalid_json", earlyCors(request));
  }

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return errorJson(400, "invalid_json", earlyCors(request));
  }

  const parsed = parseUploadsRequest(payload);
  if (!parsed.ok) {
    return errorJson(parsed.status, parsed.error, earlyCors(request));
  }

  const { appId, installId, reportId, files } = parsed.value;

  // v5 D1 path: resolve app from D1 and allow direct uploads for any enabled app.
  // Public GitHub repo privacy is enforced on outbound GitHub delivery.
  if (env.DB !== undefined && lookup === lookupApp) {
    const appRow = await env.DB.prepare("SELECT id, enabled, origins_json FROM apps WHERE id = ?")
      .bind(appId)
      .first<{ id: string; enabled: number; origins_json: string }>();
    if (appRow === null || appRow.enabled !== 1) {
      return errorJson(403, "app_not_allowed");
    }
    const origins = parseJsonSafe<string[]>(appRow.origins_json, []);
    const origin = request.headers.get("origin");
    if (!originAllowed(origins, origin)) {
      return errorJson(403, "origin_not_allowed");
    }
    const cors = corsHeaders(origin);
    const config = presignConfig(env);
    if (config === null) {
      return errorJson(503, "uploads_not_configured", cors);
    }
    if (!(await checkUploadLimit(env, appId, installId))) {
      return errorJson(429, "rate_limited", {
        ...cors,
        "retry-after": RETRY_AFTER_SECONDS,
      });
    }
    const now = Date.now();
    const uploads = [];
    for (const file of files) {
      const id = randomHex16();
      const signed = await presignUpload(
        config,
        { kind: file.kind, id, appId, reportId, size: file.size },
        now,
      );
      uploads.push({
        kind: signed.kind,
        id: signed.id,
        url: signed.url,
        method: signed.method,
        headers: signed.headers,
        expiresAt: signed.expiresAt,
      });
    }
    return json(201, { ok: true, uploads }, cors);
  }

  // Same guards and order as the report route.
  const app = lookup(appId);
  if (app === undefined || !app.enabled) {
    return errorJson(403, "app_not_allowed");
  }

  const origin = request.headers.get("origin");
  if (!originAllowed(app.origins, origin)) {
    return errorJson(403, "origin_not_allowed");
  }
  const cors = corsHeaders(origin);

  const target = splitRepo(app.repo);
  if (target === null) {
    return errorJson(500, "repo_not_configured", cors);
  }

  // No token, no upload link. There is no fallback to a Worker upload.
  const config = presignConfig(env);
  if (config === null) {
    return errorJson(503, "uploads_not_configured", cors);
  }

  if (!(await checkUploadLimit(env, appId, installId))) {
    return errorJson(429, "rate_limited", {
      ...cors,
      "retry-after": RETRY_AFTER_SECONDS,
    });
  }

  // Upload links exist for private repositories only.
  try {
    const token = await getInstallationToken({
      appId: env.GITHUB_APP_ID ?? "",
      privateKeyPem: env.GITHUB_APP_PRIVATE_KEY ?? "",
      owner: target.owner,
      repo: target.repo,
      fetchImpl,
      waitUntil,
    });
    const { isPrivate } = await getRepoVisibility(token, target.owner, target.repo, fetchImpl);
    if (!isPrivate) {
      return errorJson(403, "private_repo_only", cors);
    }
  } catch {
    return errorJson(502, "upstream_failed", cors);
  }

  const now = Date.now();
  const uploads: {
    kind: MediaKind;
    id: string;
    url: string;
    method: "PUT";
    headers: Record<string, string>;
    expiresAt: string;
  }[] = [];

  for (const file of files) {
    const id = randomHex16();
    const signed = await presignUpload(
      config,
      { kind: file.kind, id, appId, reportId, size: file.size },
      now,
    );
    uploads.push({
      kind: signed.kind,
      id: signed.id,
      url: signed.url,
      method: signed.method,
      headers: signed.headers,
      expiresAt: signed.expiresAt,
    });
  }

  return json(201, { ok: true, uploads }, cors);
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

async function isKnownOriginForEnv(origin: string, env: Env): Promise<boolean> {
  if (env.DB === undefined) {
    return isKnownOrigin(origin);
  }
  const rows = await env.DB.prepare("SELECT origins_json FROM apps WHERE enabled = 1").all<{
    origins_json: string;
  }>();
  for (const row of rows.results) {
    const origins = parseJsonSafe<string[]>(row.origins_json, []);
    if (origins.includes(origin)) {
      return true;
    }
  }
  return false;
}

async function handlePreflightForEnv(request: Request, env: Env): Promise<Response> {
  const origin = request.headers.get("origin");
  if (origin === null || !(await isKnownOriginForEnv(origin, env))) {
    return errorJson(403, "origin_not_allowed");
  }
  return preflightResponse(origin);
}

export default {
  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(runScheduledTasks(env));
  },

  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    // Tests call fetch without a context. Production always passes one.
    const waitUntil = ctx === undefined ? undefined : ctx.waitUntil.bind(ctx);

    if (pathname.startsWith("/api/")) {
      return handleApiRequest(request, env, { waitUntil });
    }

    if (pathname === GITHUB_WEBHOOK_PATH) {
      return request.method === "POST"
        ? handleGitHubWebhook(request, env)
        : errorJson(405, "method_not_allowed", { allow: "POST" });
    }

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

    if (pathname === UPLOADS_PATH) {
      switch (request.method) {
        case "POST":
          return handleUploads(request, env, lookupApp, fetch, waitUntil);
        case "OPTIONS":
          return handlePreflightForEnv(request, env);
        default:
          return errorJson(405, "method_not_allowed", { allow: ALLOW });
      }
    }

    if (pathname !== FEEDBACK_PATH) {
      return errorJson(404, "not_found");
    }

    switch (request.method) {
      case "POST":
        return handleFeedback(request, env, lookupApp, fetch, waitUntil);
      case "OPTIONS":
        return handlePreflight(request);
      default:
        return errorJson(405, "method_not_allowed", { allow: ALLOW });
    }
  },
};
