// D1 Delivery Outbox dispatcher with ctx.waitUntil() fan-out, exponential backoff,
// manual retry, and manual push-to-channel support.

import { isChannelKind, parseJsonSafe, type ReportType } from "../api/shared";
import { normalizePlatform } from "../channels/format";
import { getChannelAdapter } from "../channels/registry";
import type {
  DeliveryResult,
  ResolvedChannel,
  ResolvedConnection,
  StoredReportRecord,
} from "../channels/types";
import { decryptSecret } from "../crypto/vault";
import type { Env } from "../env";
import type { WaitUntil } from "../github/app-auth";
import {
  type DestinationRow,
  insertDelivery,
  insertEvent,
  pickDestinations,
} from "../routing/store";

// Backoff delays after failed attempts 1..4: 1m, 5m, 30m, 2h, 12h.
export const RETRY_BACKOFF_SECONDS = [60, 300, 1800, 7200, 43200] as const;
export const MAX_DELIVERY_ATTEMPTS = 5;
// The error text of a delivery that stopped because its report is a duplicate.
export const LINKED_DUPLICATE = "linked_duplicate";
// The adapter stopped without a result. The tracker may hold the issue already, so
// only the owner sends this again.
export const ADAPTER_CRASHED = "adapter_crashed";
// A send that shows no result after this time was interrupted.
export const STALE_DELIVERY_MS = 10 * 60 * 1000;

type DeliveryJoinRow = {
  delivery_id: string;
  report_id: string;
  channel_id: string | null;
  channel_kind: string;
  channel_name: string;
  status: string;
  attempt_count: number;
  d_updated_at: string;
  r_app_id: string;
  r_type: string;
  r_title: string;
  r_message: string;
  r_email: string | null;
  r_platform: string;
  r_os_version: string | null;
  r_app_version: string | null;
  r_build: string | null;
  r_locale: string | null;
  r_screenshot_key: string | null;
  r_audio_key: string | null;
  r_audio_seconds: number | null;
  r_video_key: string | null;
  r_video_seconds: number | null;
  r_created_at: string;
  c_target_json: string | null;
  conn_id: string | null;
  conn_kind: string | null;
  conn_name: string | null;
  conn_config_json: string | null;
  conn_secret_enc: string | null;
  conn_is_env_default: number | null;
};

function mediaUrlForKey(baseUrl: string | undefined, key: string | null): string | undefined {
  if (key === null || typeof baseUrl !== "string" || baseUrl.length === 0) {
    return undefined;
  }
  const origin = baseUrl.replace(/\/+$/, "");
  if (key.startsWith("shots/")) return `${origin}/v2/s/${key.slice("shots/".length)}`;
  if (key.startsWith("voice/")) return `${origin}/v2/a/${key.slice("voice/".length)}`;
  if (key.startsWith("video/")) return `${origin}/v2/v/${key.slice("video/".length)}`;
  return undefined;
}

export function nextRetryIso(attemptCount: number, nowMs = Date.now()): string {
  const index = Math.min(Math.max(attemptCount - 1, 0), RETRY_BACKOFF_SECONDS.length - 1);
  const seconds = RETRY_BACKOFF_SECONDS[index] ?? 43200;
  return new Date(nowMs + seconds * 1000).toISOString();
}

export async function executeDelivery(
  db: D1Database,
  deliveryId: string,
  env: Env,
  fetchImpl: typeof fetch = fetch,
  waitUntil?: WaitUntil | undefined,
  nowMs = Date.now(),
): Promise<{
  ok: boolean;
  status: string;
  externalUrl?: string | undefined;
  error?: string | undefined;
}> {
  const row = await db
    .prepare(
      `SELECT
        d.id AS delivery_id, d.report_id, d.channel_id, d.channel_kind, d.channel_name,
        d.status, d.attempt_count, d.updated_at AS d_updated_at,
        r.app_id AS r_app_id, r.type AS r_type, r.title AS r_title, r.message AS r_message,
        r.email AS r_email, r.platform AS r_platform, r.os_version AS r_os_version,
        r.app_version AS r_app_version, r.build AS r_build, r.locale AS r_locale,
        r.screenshot_key AS r_screenshot_key, r.audio_key AS r_audio_key,
        r.audio_seconds AS r_audio_seconds, r.video_key AS r_video_key,
        r.video_seconds AS r_video_seconds, r.created_at AS r_created_at,
        ac.target_json AS c_target_json,
        c.id AS conn_id, c.kind AS conn_kind, c.name AS conn_name,
        c.config_json AS conn_config_json, c.secret_enc AS conn_secret_enc,
        c.is_env_default AS conn_is_env_default
       FROM report_deliveries d
       JOIN reports r ON r.id = d.report_id
       LEFT JOIN app_channels ac ON ac.id = d.channel_id
       LEFT JOIN connections c ON c.id = ac.connection_id
       WHERE d.id = ?`,
    )
    .bind(deliveryId)
    .first<DeliveryJoinRow>();

  if (row === null) {
    return { ok: false, status: "not_found", error: "delivery_not_found" };
  }

  if (row.status === "delivered") {
    return { ok: true, status: "delivered" };
  }
  if (row.status === "delivering" && Date.parse(row.d_updated_at) > nowMs - STALE_DELIVERY_MS) {
    return { ok: false, status: "delivering", error: "delivery_in_progress" };
  }

  const nowIso = new Date(nowMs).toISOString();
  const nextAttempt = row.attempt_count + 1;

  // Claim the row before any work. Only one caller can win, so two retries at the
  // same time never create two issues.
  const claim = await db
    .prepare(
      `UPDATE report_deliveries SET status = 'delivering', attempt_count = ?, updated_at = ?
       WHERE id = ? AND status = ? AND attempt_count = ? AND updated_at = ?`,
    )
    .bind(nextAttempt, nowIso, deliveryId, row.status, row.attempt_count, row.d_updated_at)
    .run();
  if ((claim.meta.changes ?? 0) === 0) {
    return { ok: false, status: "delivering", error: "delivery_in_progress" };
  }

  if (
    row.channel_id === null ||
    row.conn_id === null ||
    row.conn_kind === null ||
    !isChannelKind(row.conn_kind)
  ) {
    await db
      .prepare(
        `UPDATE report_deliveries
         SET status = 'failed', attempt_count = ?, next_retry_at = NULL,
             last_error = 'channel_deleted', updated_at = ?
         WHERE id = ?`,
      )
      .bind(nextAttempt, nowIso, deliveryId)
      .run();
    return { ok: false, status: "failed", error: "channel_deleted" };
  }

  const adapter = getChannelAdapter(row.conn_kind);
  if (adapter === null) {
    await db
      .prepare(
        `UPDATE report_deliveries
         SET status = 'failed', attempt_count = ?, next_retry_at = NULL,
             last_error = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(nextAttempt, `adapter_not_implemented:${row.conn_kind}`, nowIso, deliveryId)
      .run();
    return { ok: false, status: "failed", error: `adapter_not_implemented:${row.conn_kind}` };
  }

  let secret: string | null = null;
  if (row.conn_secret_enc !== null && row.conn_secret_enc.length > 0) {
    try {
      secret = await decryptSecret(row.conn_secret_enc, env.ENCRYPTION_KEY);
    } catch {
      await db
        .prepare(
          `UPDATE report_deliveries
           SET status = 'failed', next_retry_at = NULL,
               last_error = 'secret_decrypt_failed', updated_at = ?
           WHERE id = ?`,
        )
        .bind(nowIso, deliveryId)
        .run();
      return { ok: false, status: "failed", error: "secret_decrypt_failed" };
    }
  }

  const report: StoredReportRecord = {
    id: row.report_id,
    appId: row.r_app_id,
    type: row.r_type as ReportType,
    title: row.r_title,
    message: row.r_message,
    email: row.r_email,
    diagnostics: {
      platform: normalizePlatform(row.r_platform),
      osVersion: row.r_os_version ?? "",
      appVersion: row.r_app_version ?? "",
      build: row.r_build ?? "",
      locale: row.r_locale ?? "",
    },
    media: {
      screenshotUrl: mediaUrlForKey(env.MEDIA_BASE_URL, row.r_screenshot_key),
      audioUrl: mediaUrlForKey(env.MEDIA_BASE_URL, row.r_audio_key),
      audioSeconds: row.r_audio_seconds ?? undefined,
      videoUrl: mediaUrlForKey(env.MEDIA_BASE_URL, row.r_video_key),
      videoSeconds: row.r_video_seconds ?? undefined,
    },
    createdAt: row.r_created_at,
  };

  const connection: ResolvedConnection = {
    id: row.conn_id,
    kind: row.conn_kind,
    name: row.conn_name ?? row.channel_name,
    config: parseJsonSafe<Record<string, unknown>>(row.conn_config_json ?? "{}", {}),
    secret,
    isEnvDefault: row.conn_is_env_default === 1,
  };

  const channel: ResolvedChannel = {
    id: row.channel_id,
    appId: row.r_app_id,
    name: row.channel_name,
    target: parseJsonSafe<Record<string, unknown>>(row.c_target_json ?? "{}", {}),
  };

  // The row is claimed. An adapter that throws must still end the attempt.
  const result: DeliveryResult = await adapter
    .deliver({ report, connection, channel, env, fetchImpl, waitUntil })
    .catch(() => ({ ok: false, error: ADAPTER_CRASHED, retryable: false }));

  const finishedIso = new Date(nowMs).toISOString();

  if (result.ok) {
    // The Dashboard shows this as a link, so a tracker cannot put another scheme in it.
    const externalUrl = result.externalUrl?.startsWith("https://") ? result.externalUrl : undefined;
    await db
      .prepare(
        `UPDATE report_deliveries
         SET status = 'delivered', next_retry_at = NULL, external_id = ?, external_url = ?,
             last_http_status = ?, last_error = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        result.externalId ?? null,
        externalUrl ?? null,
        result.httpStatus ?? null,
        finishedIso,
        deliveryId,
      )
      .run();
    return { ok: true, status: "delivered", externalUrl };
  }

  if (result.skipped === true) {
    await db
      .prepare(
        `UPDATE report_deliveries
         SET status = 'skipped', next_retry_at = NULL, last_http_status = ?, last_error = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(result.httpStatus ?? null, result.error, finishedIso, deliveryId)
      .run();
    return { ok: false, status: "skipped", error: result.error };
  }

  const shouldRetry = result.retryable && nextAttempt < MAX_DELIVERY_ATTEMPTS;
  const nextStatus = shouldRetry ? "retry_pending" : "failed";
  const retryAt = shouldRetry ? nextRetryIso(nextAttempt, nowMs) : null;

  await db
    .prepare(
      `UPDATE report_deliveries
       SET status = ?, next_retry_at = ?, last_http_status = ?, last_error = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(nextStatus, retryAt, result.httpStatus ?? null, result.error, finishedIso, deliveryId)
    .run();

  return { ok: false, status: nextStatus, error: result.error };
}

export async function dispatchDeliveryIds(
  db: D1Database,
  deliveryIds: string[],
  env: Env,
  fetchImpl: typeof fetch = fetch,
  waitUntil?: WaitUntil | undefined,
): Promise<void> {
  if (deliveryIds.length === 0) {
    return;
  }
  await Promise.allSettled(
    deliveryIds.map((id) => executeDelivery(db, id, env, fetchImpl, waitUntil)),
  );
}

export async function createManualDeliveryAndDispatch(
  db: D1Database,
  reportId: string,
  channelId: string,
  env: Env,
  fetchImpl: typeof fetch = fetch,
  waitUntil?: WaitUntil | undefined,
): Promise<
  | {
      ok: true;
      deliveryId: string;
      status: string;
      externalUrl?: string | undefined;
      error?: string | undefined;
    }
  | { ok: false; code: "report_not_found" | "channel_not_found" | "delivery_exists" }
> {
  const [reportRow, channelRow] = await db.batch([
    db.prepare("SELECT id FROM reports WHERE id = ?").bind(reportId),
    db
      .prepare(
        `SELECT ac.id AS channel_id, ac.name AS channel_name, ac.filter_types_json,
                c.kind AS connection_kind
         FROM app_channels ac
         JOIN connections c ON c.id = ac.connection_id
         WHERE ac.id = ?`,
      )
      .bind(channelId),
  ]);

  if ((reportRow?.results.length ?? 0) === 0) {
    return { ok: false, code: "report_not_found" };
  }
  const ch = (channelRow?.results[0] as DestinationRow | undefined) ?? null;
  if (ch === null) {
    return { ok: false, code: "channel_not_found" };
  }

  const deliveryId = crypto.randomUUID();
  const now = new Date().toISOString();
  const inserted = await insertDelivery(db, {
    id: deliveryId,
    reportId,
    destination: ch,
    status: "pending",
    now,
  }).run();
  if ((inserted.meta.changes ?? 0) === 0) {
    return { ok: false, code: "delivery_exists" };
  }

  const res = await executeDelivery(db, deliveryId, env, fetchImpl, waitUntil);
  return {
    ok: true,
    deliveryId,
    status: res.status,
    externalUrl: res.externalUrl,
    error: res.error,
  };
}

// Send at most this many deliveries inside one request. The rest wait for the
// next retry run, because Workers Free allows 50 subrequests for each request.
export const SEND_NOW_LIMIT = 8;

// `queued` counts sends. The other fields count reports that did not go out: `skipped`
// is spam and linked duplicates, `unchanged` is already sent or without a clear result.
export type SendSummary = {
  queued: number;
  noDestination: number;
  skipped: number;
  unchanged: number;
};

type SendRow = {
  id: string;
  app_id: string;
  type: string;
  status: string;
  duplicate_of: string | null;
};

type SendDeliveryRow = {
  id: string;
  report_id: string;
  status: string;
  last_error: string | null;
};

// Send reports on request of the owner. Held and failed deliveries go out again.
// A report without deliveries goes to each destination that accepts its type.
export async function sendReports(
  db: D1Database,
  reportIds: string[],
  actor: string,
  env: Env,
  fetchImpl: typeof fetch = fetch,
  waitUntil?: WaitUntil | undefined,
): Promise<SendSummary> {
  const idsJson = JSON.stringify(reportIds);
  const [reportsRes, deliveriesRes, channelsRes] = await db.batch([
    db
      .prepare(
        "SELECT id, app_id, type, status, duplicate_of FROM reports WHERE id IN (SELECT value FROM json_each(?))",
      )
      .bind(idsJson),
    db
      .prepare(
        `SELECT id, report_id, status, last_error FROM report_deliveries
         WHERE report_id IN (SELECT value FROM json_each(?))`,
      )
      .bind(idsJson),
    db
      .prepare(
        `SELECT ac.app_id, ac.id AS channel_id, ac.name AS channel_name, ac.filter_types_json,
                c.kind AS connection_kind
         FROM app_channels ac
         JOIN connections c ON c.id = ac.connection_id
         WHERE ac.enabled = 1
           AND ac.app_id IN (
             SELECT app_id FROM reports WHERE id IN (SELECT value FROM json_each(?))
           )
         ORDER BY ac.created_at ASC`,
      )
      .bind(idsJson),
  ]);
  const reports = (reportsRes?.results ?? []) as SendRow[];
  const deliveries = (deliveriesRes?.results ?? []) as SendDeliveryRow[];
  const channels = (channelsRes?.results ?? []) as (DestinationRow & { app_id: string })[];

  const now = new Date().toISOString();
  const queued: string[] = [];
  const statements: D1PreparedStatement[] = [];
  let noDestination = 0;
  let skipped = 0;

  for (const report of reports) {
    // Spam stays here, and the original already covers a linked duplicate.
    if (report.status === "spam" || report.duplicate_of !== null) {
      skipped += 1;
      continue;
    }
    const own = deliveries.filter((item) => item.report_id === report.id);
    const before = queued.length;
    for (const item of own) {
      if (canSendAgain(item)) {
        queued.push(item.id);
      }
    }
    if (own.length === 0) {
      const targets = pickDestinations(
        channels.filter((item) => item.app_id === report.app_id),
        report.type,
        null,
      );
      for (const destination of targets) {
        const id = crypto.randomUUID();
        queued.push(id);
        statements.push(
          insertDelivery(db, { id, reportId: report.id, destination, status: "held", now }),
        );
      }
    }
    if (queued.length === before && own.length === 0) {
      noDestination += 1;
    }
  }

  const summary = (sends: number, sentReports: number): SendSummary => ({
    queued: sends,
    noDestination,
    skipped,
    unchanged: reports.length - sentReports - noDestination - skipped,
  });
  if (queued.length === 0) {
    return summary(0, 0);
  }
  // The guard keeps a row that another request already sends, and a row that lost its
  // result after the read above.
  statements.push(
    db
      .prepare(
        `UPDATE report_deliveries
         SET status = 'retry_pending', attempt_count = 0, next_retry_at = ?, updated_at = ?
         WHERE id IN (SELECT value FROM json_each(?))
           AND status IN ('held', 'failed', 'retry_pending', 'skipped')
           AND last_error IS NOT ?
         RETURNING id, report_id`,
      )
      .bind(now, now, JSON.stringify(queued), ADAPTER_CRASHED),
  );
  const claimed = ((await db.batch(statements)).at(-1)?.results ?? []) as {
    id: string;
    report_id: string;
  }[];
  const sentIds = [...new Set(claimed.map((row) => row.report_id))];
  if (sentIds.length === 0) {
    return summary(0, 0);
  }
  await db.batch([
    ...sentIds.map((id) => insertEvent(db, id, "approved", actor, {}, now)),
    db
      .prepare(
        `UPDATE reports SET status = 'triaged', updated_at = ?
         WHERE status = 'new' AND id IN (SELECT value FROM json_each(?))`,
      )
      .bind(now, JSON.stringify(sentIds)),
  ]);

  const nextIds = claimed.slice(0, SEND_NOW_LIMIT).map((row) => row.id);
  const work = dispatchDeliveryIds(db, nextIds, env, fetchImpl, waitUntil);
  // One report: the owner waits for the result. Many reports: work in the background.
  if (waitUntil !== undefined && reportIds.length > 1) {
    waitUntil(work);
  } else {
    await work;
  }
  return summary(claimed.length, sentIds.length);
}

function canSendAgain(item: SendDeliveryRow): boolean {
  return (
    item.status === "held" ||
    (item.status === "failed" && item.last_error !== ADAPTER_CRASHED) ||
    item.status === "retry_pending" ||
    (item.status === "skipped" && item.last_error === LINKED_DUPLICATE)
  );
}
