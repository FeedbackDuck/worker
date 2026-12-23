// Dashboard Reports Inbox API: filters, FTS5 search, cursor pagination, triage, notes, export.

import type { AuthPrincipal } from "../auth/guard";
import { sendReports } from "../delivery/dispatch";
import type { Env } from "../env";
import type { WaitUntil } from "../github/app-auth";
import { errorJson, json } from "../http";
import { insertEvent } from "../routing/store";
import { FAILED_DELIVERY_SQL, staleIso } from "./deliveries";
import {
  isOpenStatus,
  isReportStatus,
  isReportType,
  OPEN_STATUS_SQL,
  parseJsonSafe,
  type ReportStatus,
  readJsonBody,
} from "./shared";

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;
const EXPORT_MAX_ROWS = 2000;
const MAX_BULK_IDS = 100;
const MAX_NOTE_LENGTH = 5000;

type ReportRow = {
  id: string;
  number: number;
  duplicate_of: string | null;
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
  duplicate_count?: number;
};

const REPORT_COLUMNS = `
  r.id, r.number, r.duplicate_of, r.app_id, r.type, r.title, r.message, r.email, r.status,
  r.platform, r.os_version, r.app_version, r.build, r.locale,
  r.screenshot_key, r.audio_key, r.audio_seconds, r.video_key, r.video_seconds,
  r.created_at, r.updated_at,
  (SELECT COUNT(*) FROM reports d WHERE d.duplicate_of = r.id) AS duplicate_count`;

type EventRow = { id: string; kind: string; actor: string; data_json: string; created_at: string };
type LinkRow = { id: string; number: number; title: string; app_id: string; status: string };

function serializeLink(row: LinkRow) {
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    appId: row.app_id,
    status: row.status,
  };
}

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

export type DeliveryState = "failed" | "held" | "sending" | "sent" | "inbox";

type DeliverySummary = {
  state: DeliveryState;
  total: number;
  delivered: number;
  failed: number;
  held: number;
  // The first created issue, for the link in the list.
  externalId: string | null;
  externalUrl: string | null;
  channelName: string | null;
};

type SummaryInput = Pick<
  DeliveryRow,
  "status" | "attempt_count" | "updated_at" | "external_id" | "external_url" | "channel_name"
>;

export function summarizeDeliveries(rows: SummaryInput[], stale = staleIso()): DeliverySummary {
  const count = (test: (row: SummaryInput) => boolean) => rows.filter(test).length;
  const isSending = (row: SummaryInput) =>
    row.status === "pending" ||
    row.status === "delivering" ||
    (row.status === "retry_pending" && row.attempt_count === 0);
  const failed = count(
    (row) =>
      row.status === "failed" ||
      (row.status === "retry_pending" && row.attempt_count > 0) ||
      (isSending(row) && row.updated_at <= stale),
  );
  const held = count((row) => row.status === "held");
  const delivered = count((row) => row.status === "delivered");
  const sending = count(isSending);
  const first =
    rows.find((row) => row.status === "delivered" && row.external_url !== null) ??
    rows.find((row) => row.status === "delivered");
  let state: DeliveryState = "inbox";
  if (failed > 0) state = "failed";
  else if (held > 0) state = "held";
  else if (sending > 0) state = "sending";
  else if (delivered > 0) state = "sent";
  return {
    state,
    total: rows.length,
    delivered,
    failed,
    held,
    externalId: first?.external_id ?? null,
    externalUrl: first?.external_url ?? null,
    channelName: first?.channel_name ?? null,
  };
}

function serializeReport(
  row: ReportRow,
  mediaBaseUrl: string | undefined,
  deliveries: SummaryInput[],
) {
  return {
    id: row.id,
    number: row.number,
    duplicateOf: row.duplicate_of,
    duplicateCount: row.duplicate_count ?? 0,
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
    deliverySummary: summarizeDeliveries(deliveries),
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

const HAS_COLUMNS: Record<string, string> = {
  screenshot: "r.screenshot_key",
  voice: "r.audio_key",
  video: "r.video_key",
};

const deliveryExists = (test: string) =>
  `EXISTS (SELECT 1 FROM report_deliveries d WHERE d.report_id = r.id AND ${test})`;

// "ignoreState" drops the open, closed, and page filters. The tab counts use it.
function buildReportFilters(url: URL, ignoreState = false): FilterResult {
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

  const productId = url.searchParams.get("productId")?.trim();
  if (productId !== undefined && productId.length > 0) {
    clauses.push("r.app_id IN (SELECT id FROM apps WHERE product_id = ?)");
    params.push(productId);
  }

  const status = url.searchParams.get("status")?.trim();
  if (status !== undefined && status.length > 0) {
    if (!isReportStatus(status)) {
      return { joins, whereSql: "", params, error: errorJson(400, "invalid_status") };
    }
    if (!ignoreState) {
      clauses.push("r.status = ?");
      params.push(status);
    }
  }

  const is = url.searchParams.get("is")?.trim();
  if (is !== undefined && is.length > 0) {
    if (is !== "open" && is !== "closed") {
      return { joins, whereSql: "", params, error: errorJson(400, "invalid_is") };
    }
    if (!ignoreState) {
      clauses.push(`r.status ${is === "open" ? "IN" : "NOT IN"} ${OPEN_STATUS_SQL}`);
    }
  }

  const has = url.searchParams.get("has")?.trim();
  if (has !== undefined && has.length > 0) {
    const column = Object.hasOwn(HAS_COLUMNS, has) ? HAS_COLUMNS[has] : undefined;
    if (column === undefined) {
      return { joins, whereSql: "", params, error: errorJson(400, "invalid_has") };
    }
    clauses.push(`${column} IS NOT NULL`);
  }

  // The order is the same as in summarizeDeliveries: failed, held, sent, inbox.
  const sent = url.searchParams.get("sent")?.trim();
  if (sent !== undefined && sent.length > 0) {
    if (sent === "failed") {
      clauses.push(deliveryExists(FAILED_DELIVERY_SQL));
      params.push(staleIso());
    } else if (sent === "held") {
      clauses.push(deliveryExists("d.status = 'held'"));
    } else if (sent === "sent") {
      clauses.push(deliveryExists("d.status = 'delivered'"));
    } else if (sent === "inbox") {
      clauses.push(`NOT ${deliveryExists("d.status <> 'skipped'")}`);
    } else {
      return { joins, whereSql: "", params, error: errorJson(400, "invalid_sent") };
    }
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
  if (!ignoreState && cursor !== undefined && cursor.length > 0) {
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

  const rows = await db
    .prepare(
      `SELECT ${REPORT_COLUMNS}
       FROM reports r
       ${filter.joins}
       ${filter.whereSql}
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT ?`,
    )
    .bind(...filter.params, limit + 1)
    .all<ReportRow>();

  const hasMore = rows.results.length > limit;
  const page = hasMore ? rows.results.slice(0, limit) : rows.results;
  const last = page[page.length - 1];
  const nextCursor = hasMore && last !== undefined ? `${last.created_at}|${last.id}` : null;

  const [deliveries, counts] = await Promise.all([
    loadDeliverySummaryRows(
      db,
      page.map((row) => row.id),
    ),
    url.searchParams.get("cursor") ? Promise.resolve(null) : countByState(url, db),
  ]);

  return json(200, {
    ok: true,
    reports: page.map((row) =>
      serializeReport(
        row,
        env.MEDIA_BASE_URL,
        deliveries.filter((item) => item.report_id === row.id),
      ),
    ),
    counts,
    nextCursor,
  });
}

async function loadDeliverySummaryRows(
  db: D1Database,
  reportIds: string[],
): Promise<(SummaryInput & { report_id: string })[]> {
  if (reportIds.length === 0) {
    return [];
  }
  const rows = await db
    .prepare(
      `SELECT report_id, status, updated_at, external_id, external_url, channel_name
       FROM report_deliveries
       WHERE report_id IN (SELECT value FROM json_each(?))
       ORDER BY created_at ASC`,
    )
    .bind(JSON.stringify(reportIds))
    .all<SummaryInput & { report_id: string }>();
  return rows.results;
}

// Totals for the Open and Closed tabs. A status filter applies to its own tab only.
async function countByState(url: URL, db: D1Database): Promise<{ open: number; closed: number }> {
  const filter = buildReportFilters(url, true);
  const rows = await db
    .prepare(
      `SELECT r.status, COUNT(*) AS count FROM reports r ${filter.joins} ${filter.whereSql} GROUP BY r.status`,
    )
    .bind(...filter.params)
    .all<{ status: string; count: number }>();
  const status = url.searchParams.get("status")?.trim() ?? "";
  const totals = { open: 0, closed: 0 };
  for (const row of rows.results) {
    const tab = isOpenStatus(row.status) ? "open" : "closed";
    const filtersThisTab = status !== "" && isOpenStatus(status) === (tab === "open");
    if (!filtersThisTab || row.status === status) {
      totals[tab] += row.count;
    }
  }
  return totals;
}

// The page URL uses the short number. The API accepts the number and the ID.
export async function resolveReportId(raw: string, db: D1Database): Promise<string | null> {
  const byNumber = /^\d{1,9}$/.test(raw);
  const row = await db
    .prepare(`SELECT id FROM reports WHERE ${byNumber ? "number" : "id"} = ?`)
    .bind(byNumber ? Number(raw) : raw)
    .first<{ id: string }>();
  return row?.id ?? null;
}

export async function getReport(ref: string, env: Env, db: D1Database): Promise<Response> {
  const reportId = await resolveReportId(ref, db);
  if (reportId === null) {
    return errorJson(404, "not_found");
  }
  const [reportRes, notesRes, deliveriesRes, eventsRes, linksRes] = await db.batch([
    db.prepare(`SELECT ${REPORT_COLUMNS} FROM reports r WHERE r.id = ?`).bind(reportId),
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
    db
      .prepare(
        "SELECT id, kind, actor, data_json, created_at FROM report_events WHERE report_id = ? ORDER BY created_at ASC",
      )
      .bind(reportId),
    // The report that this one repeats, and the reports that repeat this one.
    db
      .prepare(
        `SELECT id, number, title, app_id, status FROM reports
         WHERE duplicate_of = ? OR id = (SELECT duplicate_of FROM reports WHERE id = ?)
         ORDER BY number ASC`,
      )
      .bind(reportId, reportId),
  ]);

  const reportRow = (reportRes?.results[0] as ReportRow | undefined) ?? null;
  if (reportRow === null) {
    return errorJson(404, "not_found");
  }
  const links = (linksRes?.results ?? []) as LinkRow[];
  const original = links.find((row) => row.id === reportRow.duplicate_of);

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

  const events = ((eventsRes?.results ?? []) as EventRow[]).map((event) => ({
    id: event.id,
    kind: event.kind,
    actor: event.actor,
    data: parseJsonSafe<Record<string, unknown>>(event.data_json, {}),
    createdAt: event.created_at,
  }));

  return json(200, {
    ok: true,
    report: serializeReport(
      reportRow,
      env.MEDIA_BASE_URL,
      (deliveriesRes?.results ?? []) as DeliveryRow[],
    ),
    notes,
    deliveries,
    events,
    original: original === undefined ? null : serializeLink(original),
    duplicates: links.filter((row) => row.id !== reportRow.duplicate_of).map(serializeLink),
  });
}

export async function updateReport(
  reportId: string,
  request: Request,
  principal: AuthPrincipal,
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
  if ((await setStatus(db, [reportId], body.status, actorOf(principal), now)) === 0) {
    return errorJson(404, "not_found");
  }
  return json(200, { ok: true, id: reportId, status: body.status, updatedAt: now });
}

export function actorOf(principal: AuthPrincipal): string {
  return principal.email ?? principal.sub;
}

// Change the status and write one event for each report that really changed.
async function setStatus(
  db: D1Database,
  ids: string[],
  status: ReportStatus,
  actor: string,
  now: string,
): Promise<number> {
  const idsJson = JSON.stringify(ids);
  const before = await db
    .prepare("SELECT id, status FROM reports WHERE id IN (SELECT value FROM json_each(?))")
    .bind(idsJson)
    .all<{ id: string; status: string }>();
  const changed = before.results.filter((row) => row.status !== status);
  if (changed.length > 0) {
    await db.batch([
      db
        .prepare(
          "UPDATE reports SET status = ?, updated_at = ? WHERE id IN (SELECT value FROM json_each(?))",
        )
        .bind(status, now, JSON.stringify(changed.map((row) => row.id))),
      ...changed.map((row) => insertEvent(db, row.id, "status", actor, { status }, now)),
    ]);
  }
  return before.results.length;
}

export async function bulkReports(
  request: Request,
  principal: AuthPrincipal,
  env: Env,
  db: D1Database,
  fetchImpl: typeof fetch,
  waitUntil?: WaitUntil | undefined,
): Promise<Response> {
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
    const res = await db
      .prepare("DELETE FROM reports WHERE id IN (SELECT value FROM json_each(?)) RETURNING id")
      .bind(JSON.stringify(ids))
      .all<{ id: string }>();
    return json(200, { ok: true, action: "delete", affected: res.results.length });
  }

  if (action === "send") {
    const summary = await sendReports(db, ids, actorOf(principal), env, fetchImpl, waitUntil);
    return json(200, { ok: true, action: "send", affected: summary.queued, ...summary });
  }

  if (action === "status") {
    if (!isReportStatus(body.status)) {
      return errorJson(400, "invalid_status");
    }
    const status: ReportStatus = body.status;
    const now = new Date().toISOString();
    const affected = await setStatus(db, ids, status, actorOf(principal), now);
    return json(200, { ok: true, action: "status", status, affected });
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
  const author = actorOf(principal);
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
      `SELECT ${REPORT_COLUMNS}
       FROM reports r
       ${filter.joins}
       ${filter.whereSql}
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT ?`,
    )
    .bind(...filter.params, EXPORT_MAX_ROWS)
    .all<ReportRow>();

  if (format === "json") {
    const deliveries = await loadDeliverySummaryRows(
      db,
      rows.results.map((row) => row.id),
    );
    const byReport = new Map<string, SummaryInput[]>();
    for (const item of deliveries) {
      byReport.set(item.report_id, [...(byReport.get(item.report_id) ?? []), item]);
    }
    return new Response(
      JSON.stringify(
        rows.results.map((row) =>
          serializeReport(row, env.MEDIA_BASE_URL, byReport.get(row.id) ?? []),
        ),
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
    "number",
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
        String(r.number),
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
