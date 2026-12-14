// D1 Delivery Outbox dispatcher with ctx.waitUntil() fan-out, exponential backoff,
// manual retry, and manual push-to-channel support.

import { isChannelKind, parseJsonSafe, REPORT_TYPES, type ReportType } from "../api/shared";
import { normalizePlatform } from "../channels/format";
import { getChannelAdapter } from "../channels/registry";
import type { ResolvedChannel, ResolvedConnection, StoredReportRecord } from "../channels/types";
import { decryptSecret } from "../crypto/vault";
import type { Env } from "../env";
import type { WaitUntil } from "../github/app-auth";

// Backoff delays after failed attempts 1..4: 1m, 5m, 30m, 2h, 12h.
export const RETRY_BACKOFF_SECONDS = [60, 300, 1800, 7200, 43200] as const;
export const MAX_DELIVERY_ATTEMPTS = 5;

type ChannelJoinRow = {
  channel_id: string;
  channel_name: string;
  target_json: string;
  filter_types_json: string;
  connection_id: string;
  connection_kind: string;
  connection_name: string;
  config_json: string;
  secret_enc: string | null;
  is_env_default: number;
};

type DeliveryJoinRow = {
  delivery_id: string;
  report_id: string;
  channel_id: string | null;
  channel_kind: string;
  channel_name: string;
  status: string;
  attempt_count: number;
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

export async function loadEnabledChannelsForApp(
  db: D1Database,
  appId: string,
  reportType: ReportType,
): Promise<ChannelJoinRow[]> {
  const rows = await db
    .prepare(
      `SELECT
        ac.id AS channel_id, ac.name AS channel_name, ac.target_json, ac.filter_types_json,
        c.id AS connection_id, c.kind AS connection_kind, c.name AS connection_name,
        c.config_json, c.secret_enc, c.is_env_default
       FROM app_channels ac
       JOIN connections c ON c.id = ac.connection_id
       WHERE ac.app_id = ? AND ac.enabled = 1
       ORDER BY ac.created_at ASC`,
    )
    .bind(appId)
    .all<ChannelJoinRow>();

  return rows.results.filter((row) => {
    const allowed = parseJsonSafe<string[]>(row.filter_types_json, [...REPORT_TYPES]);
    return allowed.includes(reportType);
  });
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
        d.status, d.attempt_count,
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

  const nowIso = new Date(nowMs).toISOString();
  const nextAttempt = row.attempt_count + 1;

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

  // Mark delivering optimistically before outbound I/O.
  await db
    .prepare(
      "UPDATE report_deliveries SET status = 'delivering', attempt_count = ?, updated_at = ? WHERE id = ?",
    )
    .bind(nextAttempt, nowIso, deliveryId)
    .run();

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

  const result = await adapter.deliver({
    report,
    connection,
    channel,
    env,
    fetchImpl,
    waitUntil,
  });

  const finishedIso = new Date(nowMs).toISOString();

  if (result.ok) {
    await db
      .prepare(
        `UPDATE report_deliveries
         SET status = 'delivered', next_retry_at = NULL, external_id = ?, external_url = ?,
             last_http_status = ?, last_error = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        result.externalId ?? null,
        result.externalUrl ?? null,
        result.httpStatus ?? null,
        finishedIso,
        deliveryId,
      )
      .run();
    return { ok: true, status: "delivered", externalUrl: result.externalUrl };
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
  | { ok: false; code: "report_not_found" | "channel_not_found" }
> {
  const [reportRow, channelRow] = await db.batch([
    db.prepare("SELECT id FROM reports WHERE id = ?").bind(reportId),
    db
      .prepare(
        `SELECT ac.id, ac.name, c.kind AS connection_kind
         FROM app_channels ac
         JOIN connections c ON c.id = ac.connection_id
         WHERE ac.id = ?`,
      )
      .bind(channelId),
  ]);

  if ((reportRow?.results.length ?? 0) === 0) {
    return { ok: false, code: "report_not_found" };
  }
  const ch =
    (channelRow?.results[0] as { id: string; name: string; connection_kind: string } | undefined) ??
    null;
  if (ch === null) {
    return { ok: false, code: "channel_not_found" };
  }

  const deliveryId = crypto.randomUUID();
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO report_deliveries
        (id, report_id, channel_id, channel_kind, channel_name, status, attempt_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?)`,
    )
    .bind(deliveryId, reportId, ch.id, ch.connection_kind, ch.name, now, now)
    .run();

  const res = await executeDelivery(db, deliveryId, env, fetchImpl, waitUntil);
  return {
    ok: true,
    deliveryId,
    status: res.status,
    externalUrl: res.externalUrl,
    error: res.error,
  };
}
