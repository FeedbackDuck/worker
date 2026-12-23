// Dashboard Overview Stats (/api/stats) and Instance Settings (/api/settings).

import { detectAuthMode } from "../auth/guard";
import type { Env } from "../env";
import { errorJson, json } from "../http";
import { FAILED_DELIVERY_SQL, staleIso } from "./deliveries";
import { OPEN_STATUS_SQL, OPEN_STATUSES, readJsonBody } from "./shared";

export const RETENTION_DAYS_KEY = "retention_days";
const MAX_RETENTION_DAYS = 3650;

export async function getStats(db: D1Database): Promise<Response> {
  const now = Date.now();
  const since7d = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
  const since30d = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();

  const [totalsRes, byStatusRes, byTypeRes, byAppRes, failedRes, heldRes] = await db.batch([
    db
      .prepare(
        `SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS last_7d,
          SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS last_30d
         FROM reports`,
      )
      .bind(since7d, since30d),
    db.prepare("SELECT status, COUNT(*) AS count FROM reports GROUP BY status"),
    db.prepare("SELECT type, COUNT(*) AS count FROM reports GROUP BY type"),
    db
      .prepare(
        `SELECT app_id, COUNT(*) AS count
         FROM reports
         WHERE created_at >= ?
         GROUP BY app_id
         ORDER BY count DESC`,
      )
      .bind(since30d),
    db
      .prepare(`SELECT COUNT(*) AS count FROM report_deliveries d WHERE ${FAILED_DELIVERY_SQL}`)
      .bind(staleIso(now)),
    db.prepare(
      `SELECT COUNT(DISTINCT d.report_id) AS count
       FROM report_deliveries d JOIN reports r ON r.id = d.report_id
       WHERE d.status = 'held' AND r.status IN ${OPEN_STATUS_SQL}`,
    ),
  ]);

  const totals = (totalsRes?.results[0] as
    | { total: number; last_7d: number | null; last_30d: number | null }
    | undefined) ?? { total: 0, last_7d: 0, last_30d: 0 };

  const byStatus: Record<string, number> = {};
  for (const row of (byStatusRes?.results ?? []) as { status: string; count: number }[]) {
    byStatus[row.status] = row.count;
  }

  const byType: Record<string, number> = {};
  for (const row of (byTypeRes?.results ?? []) as { type: string; count: number }[]) {
    byType[row.type] = row.count;
  }

  const byApp = ((byAppRes?.results ?? []) as { app_id: string; count: number }[]).map((row) => ({
    appId: row.app_id,
    count: row.count,
  }));

  const failedDeliveries = (failedRes?.results[0] as { count: number } | undefined)?.count ?? 0;

  const heldReports = (heldRes?.results[0] as { count: number } | undefined)?.count ?? 0;

  return json(200, {
    ok: true,
    stats: {
      total: totals.total ?? 0,
      last7d: totals.last_7d ?? 0,
      last30d: totals.last_30d ?? 0,
      newCount: byStatus.new ?? 0,
      resolvedCount: byStatus.resolved ?? 0,
      openCount: OPEN_STATUSES.reduce((sum, status) => sum + (byStatus[status] ?? 0), 0),
      failedDeliveries,
      heldReports,
      byStatus,
      byType,
      byApp30d: byApp,
    },
  });
}

export async function getSettings(env: Env, db: D1Database): Promise<Response> {
  const [authMode, retentionRow] = await Promise.all([
    detectAuthMode(env, db),
    db
      .prepare("SELECT value FROM settings WHERE key = ?")
      .bind(RETENTION_DAYS_KEY)
      .first<{ value: string }>(),
  ]);

  const parsedDays = retentionRow !== null ? Number(retentionRow.value) : 0;
  const retentionDays =
    Number.isInteger(parsedDays) && parsedDays >= 0 && parsedDays <= MAX_RETENTION_DAYS
      ? parsedDays
      : 0;

  return json(200, {
    ok: true,
    settings: {
      authMode,
      retentionDays,
      vaultConfigured:
        typeof env.ENCRYPTION_KEY === "string" && env.ENCRYPTION_KEY.trim().length > 0,
      githubWebhookConfigured: (env.GITHUB_WEBHOOK_SECRET?.trim() ?? "").length > 0,
      r2MediaRetentionDays: 90,
    },
  });
}

export async function updateSettings(
  request: Request,
  env: Env,
  db: D1Database,
): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) {
    return body;
  }

  if (body.retentionDays !== undefined) {
    if (
      typeof body.retentionDays !== "number" ||
      !Number.isInteger(body.retentionDays) ||
      body.retentionDays < 0 ||
      body.retentionDays > MAX_RETENTION_DAYS
    ) {
      return errorJson(400, "invalid_retention_days");
    }
    const now = new Date().toISOString();
    await db
      .prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)")
      .bind(RETENTION_DAYS_KEY, String(body.retentionDays), now)
      .run();
  }

  return getSettings(env, db);
}
