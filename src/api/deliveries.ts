// Dashboard Deliveries API: the log of every send, and one action to retry all failures.

import {
  ADAPTER_CRASHED,
  dispatchDeliveryIds,
  SEND_NOW_LIMIT,
  STALE_DELIVERY_MS,
} from "../delivery/dispatch";
import type { Env } from "../env";
import type { WaitUntil } from "../github/app-auth";
import { errorJson, json } from "../http";

const PAGE_SIZE = 50;
const RETRY_ALL_LIMIT = 200;

// A send counts as failed when it failed, waits for a retry after a failure, or shows
// no result for 10 minutes. A queued send has no attempt yet, so it is not a failure.
// Bind one value: staleIso().
export const FAILED_DELIVERY_SQL =
  "(d.status = 'failed' OR (d.status = 'retry_pending' AND d.attempt_count > 0) OR (d.status IN ('pending', 'delivering', 'retry_pending') AND d.updated_at <= ?))";

// The tracker may hold the issue already, so a bulk retry could create a second one.
const UNKNOWN_RESULT_SQL = `(d.status = 'delivering' OR (d.status = 'failed' AND d.last_error IS '${ADAPTER_CRASHED}'))`;

export function staleIso(nowMs = Date.now()): string {
  return new Date(nowMs - STALE_DELIVERY_MS).toISOString();
}

type DeliveryListRow = {
  id: string;
  report_id: string;
  report_number: number;
  report_title: string;
  app_id: string;
  app_name: string;
  channel_kind: string;
  channel_name: string;
  status: string;
  attempt_count: number;
  next_retry_at: string | null;
  external_id: string | null;
  external_url: string | null;
  last_http_status: number | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

export async function listDeliveries(url: URL, db: D1Database): Promise<Response> {
  const state = url.searchParams.get("state") ?? "all";
  if (state !== "all" && state !== "failed") {
    return errorJson(400, "invalid_state");
  }
  const clauses = ["d.status <> 'held'"];
  const params: unknown[] = [];
  if (state === "failed") {
    clauses.push(FAILED_DELIVERY_SQL);
    params.push(staleIso());
  }
  const cursor = url.searchParams.get("cursor") ?? "";
  if (cursor.length > 0) {
    const sep = cursor.indexOf("|");
    if (sep <= 0 || sep === cursor.length - 1) {
      return errorJson(400, "invalid_cursor");
    }
    const createdAt = cursor.slice(0, sep);
    clauses.push("(d.created_at < ? OR (d.created_at = ? AND d.id < ?))");
    params.push(createdAt, createdAt, cursor.slice(sep + 1));
  }

  const rows = await db
    .prepare(
      `SELECT d.id, d.report_id, r.number AS report_number, r.title AS report_title,
              r.app_id, a.name AS app_name, d.channel_kind, d.channel_name, d.status,
              d.attempt_count, d.next_retry_at, d.external_id, d.external_url,
              d.last_http_status, d.last_error, d.created_at, d.updated_at
       FROM report_deliveries d
       JOIN reports r ON r.id = d.report_id
       JOIN apps a ON a.id = r.app_id
       WHERE ${clauses.join(" AND ")}
       ORDER BY d.created_at DESC, d.id DESC
       LIMIT ?`,
    )
    .bind(...params, PAGE_SIZE + 1)
    .all<DeliveryListRow>();

  const page = rows.results.slice(0, PAGE_SIZE);
  const last = page[page.length - 1];
  return json(200, {
    ok: true,
    deliveries: page.map((row) => ({
      id: row.id,
      reportId: row.report_id,
      reportNumber: row.report_number,
      reportTitle: row.report_title,
      appId: row.app_id,
      appName: row.app_name,
      channelKind: row.channel_kind,
      channelName: row.channel_name,
      status: row.status,
      attemptCount: row.attempt_count,
      nextRetryAt: row.next_retry_at,
      externalId: row.external_id,
      externalUrl: row.external_url,
      lastHttpStatus: row.last_http_status,
      lastError: row.last_error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    })),
    nextCursor:
      rows.results.length > PAGE_SIZE && last !== undefined
        ? `${last.created_at}|${last.id}`
        : null,
  });
}

export async function retryFailedDeliveries(
  env: Env,
  db: D1Database,
  fetchImpl: typeof fetch,
  waitUntil?: WaitUntil | undefined,
): Promise<Response> {
  const now = new Date().toISOString();
  const stale = staleIso();
  const unknown = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM report_deliveries d
       WHERE ${FAILED_DELIVERY_SQL} AND ${UNKNOWN_RESULT_SQL}`,
    )
    .bind(stale)
    .first<{ n: number }>();
  const queued = await db
    .prepare(
      `UPDATE report_deliveries
       SET status = 'retry_pending', attempt_count = 0, next_retry_at = ?, updated_at = ?
       WHERE id IN (
         SELECT d.id FROM report_deliveries d
         WHERE ${FAILED_DELIVERY_SQL} AND NOT ${UNKNOWN_RESULT_SQL}
         ORDER BY d.created_at ASC
         LIMIT ?
       )
       RETURNING id`,
    )
    .bind(now, now, stale, RETRY_ALL_LIMIT)
    .all<{ id: string }>();
  const ids = queued.results.map((row) => row.id);
  await dispatchDeliveryIds(db, ids.slice(0, SEND_NOW_LIMIT), env, fetchImpl, waitUntil);
  return json(200, {
    ok: true,
    queued: ids.length,
    sentNow: Math.min(ids.length, SEND_NOW_LIMIT),
    needsCheck: unknown?.n ?? 0,
  });
}
