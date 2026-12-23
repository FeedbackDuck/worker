// Background work: retry due deliveries and purge old reports.
// The Cron Trigger runs it. New reports and Dashboard visits run it too, so an
// account without a free Cron slot still retries.

import { RETENTION_DAYS_KEY } from "../api/stats-settings";
import type { Env } from "../env";
import { executeDelivery, MAX_DELIVERY_ATTEMPTS, STALE_DELIVERY_MS } from "./dispatch";

export const CRON_RETRY_BATCH_SIZE = 5;
export const CRON_PURGE_BATCH_SIZE = 100;

export type CronRunSummary = {
  retried: number;
  succeeded: number;
  purgedReports: number;
};

// Pick a small set of due deliveries. A pending row that nobody started also counts.
export async function runDueRetries(
  env: Env,
  fetchImpl: typeof fetch = fetch,
  nowMs = Date.now(),
  limit = CRON_RETRY_BATCH_SIZE,
): Promise<{ retried: number; succeeded: number }> {
  if (env.DB === undefined) {
    return { retried: 0, succeeded: 0 };
  }
  const db = env.DB;
  const due = await db
    .prepare(
      `SELECT id FROM report_deliveries
       WHERE (status = 'retry_pending'
              AND attempt_count < ?
              AND (next_retry_at IS NULL OR next_retry_at <= ?))
          OR (status = 'pending' AND updated_at <= ?)
       ORDER BY next_retry_at ASC, created_at ASC
       LIMIT ?`,
    )
    .bind(
      MAX_DELIVERY_ATTEMPTS,
      new Date(nowMs).toISOString(),
      new Date(nowMs - STALE_DELIVERY_MS).toISOString(),
      limit,
    )
    .all<{ id: string }>();

  const outcomes = await Promise.allSettled(
    due.results.map((row) => executeDelivery(db, row.id, env, fetchImpl, undefined, nowMs)),
  );
  const succeeded = outcomes.filter((item) => item.status === "fulfilled" && item.value.ok).length;
  return { retried: due.results.length, succeeded };
}

export async function runScheduledTasks(
  env: Env,
  fetchImpl: typeof fetch = fetch,
  nowMs = Date.now(),
): Promise<CronRunSummary> {
  if (env.DB === undefined) {
    return { retried: 0, succeeded: 0, purgedReports: 0 };
  }
  const db = env.DB;

  const { retried, succeeded } = await runDueRetries(env, fetchImpl, nowMs);

  // Optional retention auto-purge (when settings.retention_days > 0).
  let purgedReports = 0;
  const retentionRow = await db
    .prepare("SELECT value FROM settings WHERE key = ?")
    .bind(RETENTION_DAYS_KEY)
    .first<{ value: string }>();
  const retentionDays = retentionRow !== null ? Number(retentionRow.value) : 0;
  if (Number.isInteger(retentionDays) && retentionDays > 0) {
    const cutoffIso = new Date(nowMs - retentionDays * 86_400_000).toISOString();
    const deleted = await db
      .prepare(
        `DELETE FROM reports
         WHERE id IN (
           SELECT id FROM reports WHERE created_at < ? ORDER BY created_at ASC LIMIT ?
         )
         RETURNING id`,
      )
      .bind(cutoffIso, CRON_PURGE_BATCH_SIZE)
      .all<{ id: string }>();
    purgedReports = deleted.results.length;
  }

  return {
    retried,
    succeeded,
    purgedReports,
  };
}
