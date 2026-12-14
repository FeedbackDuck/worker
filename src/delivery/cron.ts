// Scheduled Cron handler (`*/5 * * * *`): retries up to 5 due deliveries per tick
// and runs optional D1 retention purge while staying inside Workers Free 10 ms CPU.

import { RETENTION_DAYS_KEY } from "../api/stats-settings";
import type { Env } from "../env";
import { executeDelivery, MAX_DELIVERY_ATTEMPTS } from "./dispatch";

export const CRON_RETRY_BATCH_SIZE = 5;
export const CRON_PURGE_BATCH_SIZE = 100;

export type CronRunSummary = {
  retried: number;
  succeeded: number;
  purgedReports: number;
};

export async function runScheduledTasks(
  env: Env,
  fetchImpl: typeof fetch = fetch,
  nowMs = Date.now(),
): Promise<CronRunSummary> {
  if (env.DB === undefined) {
    return { retried: 0, succeeded: 0, purgedReports: 0 };
  }
  const db = env.DB;
  const nowIso = new Date(nowMs).toISOString();

  // 1. Pick at most 5 due retries and execute in parallel.
  const due = await db
    .prepare(
      `SELECT id FROM report_deliveries
       WHERE status = 'retry_pending'
         AND attempt_count < ?
         AND (next_retry_at IS NULL OR next_retry_at <= ?)
       ORDER BY next_retry_at ASC, created_at ASC
       LIMIT ?`,
    )
    .bind(MAX_DELIVERY_ATTEMPTS, nowIso, CRON_RETRY_BATCH_SIZE)
    .all<{ id: string }>();

  let succeeded = 0;
  if (due.results.length > 0) {
    const outcomes = await Promise.allSettled(
      due.results.map((row) => executeDelivery(db, row.id, env, fetchImpl, undefined, nowMs)),
    );
    for (const outcome of outcomes) {
      if (outcome.status === "fulfilled" && outcome.value.ok) {
        succeeded += 1;
      }
    }
  }

  // 2. Optional retention auto-purge (when settings.retention_days > 0).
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
    retried: due.results.length,
    succeeded,
    purgedReports,
  };
}
