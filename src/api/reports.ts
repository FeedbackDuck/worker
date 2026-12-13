// Dashboard Reports Inbox API: filters, FTS5 search, cursor pagination, triage, notes, export.

import type { AuthPrincipal } from "../auth/guard";
import type { Env } from "../env";
import { errorJson, json } from "../http";
import { isReportStatus, isReportType, type ReportStatus, readJsonBody } from "./shared";

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;
const EXPORT_MAX_ROWS = 2000;
const MAX_BULK_IDS = 100;
const MAX_NOTE_LENGTH = 5000;

type ReportRow = {
  id: string;
  app_id: string;
  type: string;
  title: string;
  message: string;
  email: string | null;
  status: string;
  platform: string;
  os_version: string | null;
  app_version: string | null;
  build: string | null;
  locale: string | null;
  screenshot_key: string | null;
  audio_key: string | null;
  audio_seconds: number | null;
  video_key: string | null;
  video_seconds: number | null;
  created_at: string;
  updated_at: string;
  delivered_count?: number;
  failed_count?: number;
  total_deliveries?: number;
};

type NoteRow = {
  id: string;
  report_id: string;
  author: string;
  body: string;
  created_at: string;
};

type DeliveryRow = {
  id: string;
  report_id: string;
  channel_id: string | null;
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

function mediaUrl(baseUrl: string | undefined, key: string | null): string | null {
  if (key === null || typeof baseUrl !== "string" || baseUrl.length === 0) {
    return null;
  }
  const origin = baseUrl.replace(/\/+$/, "");
  if (key.startsWith("shots/")) {
    return `${origin}/v2/s/${key.slice("shots/".length)}`;
  }
  if (key.startsWith("voice/")) {
    return `${origin}/v2/a/${key.slice("voice/".length)}`;
  }
  if (key.startsWith("video/")) {
    return `${origin}/v2/v/${key.slice("video/".length)}`;
  }
  return null;
}

function serializeReport(row: ReportRow, mediaBaseUrl: string | undefined) {
  return {
    id: row.id,
    appId: row.app_id,
    type: row.type,
    title: row.title,
    message: row.message,
    email: row.email,
    status: row.status,
    diagnostics: {
      platform: row.platform,
      osVersion: row.os_version,
      appVersion: row.app_version,
      build: row.build,
      locale: row.locale,
    },
    media: {
      screenshot:
        row.screenshot_key === null
          ? null
          : { key: row.screenshot_key, url: mediaUrl(mediaBaseUrl, row.screenshot_key) },
      audio:
        row.audio_key === null
          ? null
          : {
              key: row.audio_key,
              url: mediaUrl(mediaBaseUrl, row.audio_key),
              seconds: row.audio_seconds,
            },
      video:
        row.video_key === null
          ? null
          : {
              key: row.video_key,
              url: mediaUrl(mediaBaseUrl, row.video_key),
              seconds: row.video_seconds,
            },
    },
    deliverySummary: {
      total: row.total_deliveries ?? 0,
      delivered: row.delivered_count ?? 0,
      failed: row.failed_count ?? 0,
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// Convert free-form user search text into safe FTS5 prefix phrases so quotes or
// operators like `C++` or `foo:bar` never throw SQLite FTS syntax errors.
export function buildSafeFtsQuery(raw: string): string | null {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .map((part) => part.replace(/"/g, "").trim())
    .filter((part) => part.length > 0)
    .slice(0, 8);
  if (tokens.length === 0) {
    return null;
  }
  return tokens.map((token) => `"${token}"*`).join(" ");
}

type FilterResult = {
  joins: string;
  whereSql: string;
  params: unknown[];
  error?: Response;
};

function buildReportFilters(url: URL): FilterResult {
  const clauses: string[] = [];
  const params: unknown[] = [];
  let joins = "";

  const appId = url.searchParams.get("appId")?.trim();
  if (appId !== undefined && appId.length > 0) {
    clauses.push("r.app_id = ?");
    params.push(appId);
  }

  const type = url.searchParams.get("type")?.trim();
  if (type !== undefined && type.length > 0) {
    if (!isReportType(type)) {
      return { joins, whereSql: "", params, error: errorJson(400, "invalid_type") };
    }
    clauses.push("r.type = ?");
    params.push(type);
  }

  const status = url.searchParams.get("status")?.trim();
  if (status !== undefined && status.length > 0) {
    if (!isReportStatus(status)) {
      return { joins, whereSql: "", params, error: errorJson(400, "invalid_status") };
    }
    clauses.push("r.status = ?");
    params.push(status);
  }

  const platform = url.searchParams.get("platform")?.trim();
  if (platform !== undefined && platform.length > 0) {
    clauses.push("r.platform = ?");
    params.push(platform);
  }

  const qRaw = url.searchParams.get("q");
  if (qRaw !== null && qRaw.trim().length > 0) {
    const ftsQuery = buildSafeFtsQuery(qRaw);
    if (ftsQuery !== null) {
      joins = "JOIN reports_fts fts ON fts.rowid = r.rowid";
      clauses.push("reports_fts MATCH ?");
      params.push(ftsQuery);
    }
  }

  const cursor = url.searchParams.get("cursor")?.trim();
  if (cursor !== undefined && cursor.length > 0) {
    const sep = cursor.indexOf("|");
    if (sep <= 0 || sep === cursor.length - 1) {
      return { joins, whereSql: "", params, error: errorJson(400, "invalid_cursor") };
    }
    const cursorCreated = cursor.slice(0, sep);
    const cursorId = cursor.slice(sep + 1);
    clauses.push("(r.created_at < ? OR (r.created_at = ? AND r.id < ?))");
    params.push(cursorCreated, cursorCreated, cursorId);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  return { joins, whereSql, params };
}

export async function listReports(url: URL, env: Env, db: D1Database): Promise<Response> {
  const limitParam = url.searchParams.get("limit");
  let limit = DEFAULT_LIMIT;
  if (limitParam !== null && limitParam.length > 0) {
    const parsed = Number(limitParam);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_LIMIT) {
      return errorJson(400, "invalid_limit");
    }
    limit = parsed;
  }

  const filter = buildReportFilters(url);
  if (filter.error !== undefined) {
    return filter.error;
  }

  const sql = `
    SELECT
      r.id, r.app_id, r.type, r.title, r.message, r.email, r.status,
      r.platform, r.os_version, r.app_version, r.build, r.locale,
      r.screenshot_key, r.audio_key, r.audio_seconds, r.video_key, r.video_seconds,
      r.created_at, r.updated_at,
      (SELECT COUNT(*) FROM report_deliveries d WHERE d.report_id = r.id) AS total_deliveries,
      (SELECT COUNT(*) FROM report_deliveries d WHERE d.report_id = r.id AND d.status = 'delivered') AS delivered_count,
      (SELECT COUNT(*) FROM report_deliveries d WHERE d.report_id = r.id AND d.status IN ('failed', 'retry_pending')) AS failed_count
    FROM reports r
    ${filter.joins}
    ${filter.whereSql}
    ORDER BY r.created_at DESC, r.id DESC
    LIMIT ?
  `;

  const rows = await db
    .prepare(sql)
    .bind(...filter.params, limit + 1)
    .all<ReportRow>();

  const hasMore = rows.results.length > limit;
  const page = hasMore ? rows.results.slice(0, limit) : rows.results;
  const last = page[page.length - 1];
  const nextCursor = hasMore && last !== undefined ? `${last.created_at}|${last.id}` : null;

  return json(200, {
    ok: true,
    reports: page.map((row) => serializeReport(row, env.MEDIA_BASE_URL)),
    nextCursor,
  });
}

export async function getReport(reportId: string, env: Env, db: D1Database): Promise<Response> {
  const [reportRes, notesRes, deliveriesRes] = await db.batch([
    db
      .prepare(
        `SELECT
          id, app_id, type, title, message, email, status,
          platform, os_version, app_version, build, locale,
          screenshot_key, audio_key, audio_seconds, video_key, video_seconds,
          created_at, updated_at
         FROM reports WHERE id = ?`,
      )
      .bind(reportId),
    db
      .prepare(
        "SELECT id, report_id, author, body, created_at FROM report_notes WHERE report_id = ? ORDER BY created_at ASC",
      )
      .bind(reportId),
    db
      .prepare(
        `SELECT
          id, report_id, channel_id, channel_kind, channel_name, status,
          attempt_count, next_retry_at, external_id, external_url,
          last_http_status, last_error, created_at, updated_at
         FROM report_deliveries
         WHERE report_id = ?
         ORDER BY created_at ASC`,
      )
      .bind(reportId),
  ]);

  const reportRow = (reportRes?.results[0] as ReportRow | undefined) ?? null;
  if (reportRow === null) {
    return errorJson(404, "not_found");
  }

  const notes = ((notesRes?.results ?? []) as NoteRow[]).map((note) => ({
    id: note.id,
    reportId: note.report_id,
    author: note.author,
    body: note.body,
    createdAt: note.created_at,
  }));

  const deliveries = ((deliveriesRes?.results ?? []) as DeliveryRow[]).map((d) => ({
    id: d.id,
    reportId: d.report_id,
    channelId: d.channel_id,
    channelKind: d.channel_kind,
    channelName: d.channel_name,
    status: d.status,
    attemptCount: d.attempt_count,
    nextRetryAt: d.next_retry_at,
    externalId: d.external_id,
    externalUrl: d.external_url,
    lastHttpStatus: d.last_http_status,
    lastError: d.last_error,
    createdAt: d.created_at,
    updatedAt: d.updated_at,
  }));

  const deliveredCount = deliveries.filter((d) => d.status === "delivered").length;
  const failedCount = deliveries.filter(
    (d) => d.status === "failed" || d.status === "retry_pending",
  ).length;

  return json(200, {
    ok: true,
    report: serializeReport(
      {
        ...reportRow,
        total_deliveries: deliveries.length,
        delivered_count: deliveredCount,
        failed_count: failedCount,
      },
      env.MEDIA_BASE_URL,
    ),
    notes,
    deliveries,
  });
}

export async function updateReport(
  reportId: string,
  request: Request,
  db: D1Database,
): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) {
    return body;
  }
  if (!isReportStatus(body.status)) {
    return errorJson(400, "invalid_status");
  }
  const now = new Date().toISOString();
  const res = await db
    .prepare("UPDATE reports SET status = ?, updated_at = ? WHERE id = ?")
    .bind(body.status, now, reportId)
    .run();
  if ((res.meta.changes ?? 0) === 0) {
    return errorJson(404, "not_found");
  }
  return json(200, { ok: true, id: reportId, status: body.status, updatedAt: now });
}

export async function bulkReports(request: Request, db: D1Database): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) {
    return body;
  }
  const rawIds = body.ids;
  if (!Array.isArray(rawIds) || rawIds.length === 0 || rawIds.length > MAX_BULK_IDS) {
    return errorJson(400, "invalid_ids");
  }
  const ids: string[] = [];
  for (const id of rawIds) {
    if (typeof id !== "string" || id.length === 0 || id.length > 64) {
      return errorJson(400, "invalid_ids");
    }
    if (!ids.includes(id)) {
      ids.push(id);
    }
  }

  const action = body.action;
  if (action === "delete") {
    const placeholders = ids.map(() => "?").join(", ");
    const res = await db
      .prepare(`DELETE FROM reports WHERE id IN (${placeholders}) RETURNING id`)
      .bind(...ids)
      .all<{ id: string }>();
    return json(200, { ok: true, action: "delete", affected: res.results.length });
  }

  if (action === "status") {
    if (!isReportStatus(body.status)) {
      return errorJson(400, "invalid_status");
    }
    const status: ReportStatus = body.status;
    const now = new Date().toISOString();
    const placeholders = ids.map(() => "?").join(", ");
    const res = await db
      .prepare(
        `UPDATE reports SET status = ?, updated_at = ? WHERE id IN (${placeholders}) RETURNING id`,
      )
      .bind(status, now, ...ids)
      .all<{ id: string }>();
    return json(200, { ok: true, action: "status", status, affected: res.results.length });
  }

  return errorJson(400, "invalid_action");
}

export async function deleteReport(reportId: string, db: D1Database): Promise<Response> {
  const res = await db.prepare("DELETE FROM reports WHERE id = ?").bind(reportId).run();
  if ((res.meta.changes ?? 0) === 0) {
    return errorJson(404, "not_found");
  }
  return json(200, { ok: true, id: reportId });
}

export async function addReportNote(
  reportId: string,
  request: Request,
  principal: AuthPrincipal,
  db: D1Database,
): Promise<Response> {
  const exists = await db.prepare("SELECT id FROM reports WHERE id = ?").bind(reportId).first();
  if (exists === null) {
    return errorJson(404, "not_found");
  }
  const body = await readJsonBody(request);
  if (body instanceof Response) {
    return body;
  }
  const text = typeof body.body === "string" ? body.body.trim() : "";
  if (text.length === 0 || text.length > MAX_NOTE_LENGTH) {
    return errorJson(400, "invalid_note");
  }
  const id = crypto.randomUUID();
  const author = principal.email ?? principal.sub;
  const now = new Date().toISOString();
  await db
    .prepare(
      "INSERT INTO report_notes (id, report_id, author, body, created_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(id, reportId, author, text, now)
    .run();

  return json(201, {
    ok: true,
    note: { id, reportId, author, body: text, createdAt: now },
  });
}

export async function deleteReportNote(
  reportId: string,
  noteId: string,
  db: D1Database,
): Promise<Response> {
  const res = await db
    .prepare("DELETE FROM report_notes WHERE id = ? AND report_id = ?")
    .bind(noteId, reportId)
    .run();
  if ((res.meta.changes ?? 0) === 0) {
    return errorJson(404, "not_found");
  }
  return json(200, { ok: true, id: noteId });
}

// RFC 4180 CSV cell escaping plus spreadsheet formula neutralization.
export function escapeCsvCell(value: string | null | undefined): string {
  if (value === null || value === undefined) {
    return "";
  }
  const trimmedStart = value.trimStart();
  const safe = trimmedStart.length > 0 && /^[=+\-@\t\r]/.test(trimmedStart) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export async function exportReports(url: URL, env: Env, db: D1Database): Promise<Response> {
  const format = (url.searchParams.get("format") ?? "json").toLowerCase();
  if (format !== "json" && format !== "csv") {
    return errorJson(400, "invalid_format");
  }

  const filter = buildReportFilters(url);
  if (filter.error !== undefined) {
    return filter.error;
  }

  const rows = await db
    .prepare(
      `SELECT
        r.id, r.app_id, r.type, r.title, r.message, r.email, r.status,
        r.platform, r.os_version, r.app_version, r.build, r.locale,
        r.screenshot_key, r.audio_key, r.audio_seconds, r.video_key, r.video_seconds,
        r.created_at, r.updated_at
       FROM reports r
       ${filter.joins}
       ${filter.whereSql}
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT ?`,
    )
    .bind(...filter.params, EXPORT_MAX_ROWS)
    .all<ReportRow>();

  if (format === "json") {
    return new Response(
      JSON.stringify(
        rows.results.map((row) => serializeReport(row, env.MEDIA_BASE_URL)),
        null,
        2,
      ),
      {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "content-disposition": 'attachment; filename="feedback-duck-reports.json"',
        },
      },
    );
  }

  const header = [
    "id",
    "app_id",
    "type",
    "status",
    "title",
    "message",
    "email",
    "platform",
    "os_version",
    "app_version",
    "build",
    "locale",
    "created_at",
  ].join(",");

  const lines = [header];
  for (const r of rows.results) {
    lines.push(
      [
        r.id,
        r.app_id,
        r.type,
        r.status,
        r.title,
        r.message,
        r.email,
        r.platform,
        r.os_version,
        r.app_version,
        r.build,
        r.locale,
        r.created_at,
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }

  return new Response(`${lines.join("\r\n")}\r\n`, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="feedback-duck-reports.csv"',
    },
  });
}
