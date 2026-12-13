// Dashboard CRUD handlers for /api/apps.

import { errorJson, json } from "../http";
import { isValidAppId, parseJsonSafe, readJsonBody, validateOrigins } from "./shared";

type AppRow = {
  id: string;
  name: string;
  enabled: number;
  origins_json: string;
  created_at: string;
  updated_at: string;
  report_count?: number;
  channel_count?: number;
};

function serializeApp(row: AppRow) {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled === 1,
    origins: parseJsonSafe<string[]>(row.origins_json, []),
    reportCount: row.report_count ?? 0,
    channelCount: row.channel_count ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listApps(db: D1Database): Promise<Response> {
  const result = await db
    .prepare(
      `SELECT
        a.id, a.name, a.enabled, a.origins_json, a.created_at, a.updated_at,
        (SELECT COUNT(*) FROM reports r WHERE r.app_id = a.id) AS report_count,
        (SELECT COUNT(*) FROM app_channels c WHERE c.app_id = a.id) AS channel_count
       FROM apps a
       ORDER BY a.created_at DESC, a.id ASC`,
    )
    .all<AppRow>();

  return json(200, { ok: true, apps: result.results.map(serializeApp) });
}

export async function createApp(request: Request, db: D1Database): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) {
    return body;
  }

  const id = body.id;
  if (!isValidAppId(id)) {
    return errorJson(400, "invalid_app_id");
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length === 0 || name.length > 100) {
    return errorJson(400, "invalid_name");
  }
  const enabled = body.enabled === undefined ? true : body.enabled;
  if (typeof enabled !== "boolean") {
    return errorJson(400, "invalid_enabled");
  }
  const origins = body.origins === undefined ? [] : validateOrigins(body.origins);
  if (origins === null) {
    return errorJson(400, "invalid_origins");
  }

  const existing = await db.prepare("SELECT id FROM apps WHERE id = ?").bind(id).first();
  if (existing !== null) {
    return errorJson(409, "app_already_exists");
  }

  const now = new Date().toISOString();
  await db
    .prepare(
      "INSERT INTO apps (id, name, enabled, origins_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(id, name, enabled ? 1 : 0, JSON.stringify(origins), now, now)
    .run();

  return json(201, {
    ok: true,
    app: serializeApp({
      id,
      name,
      enabled: enabled ? 1 : 0,
      origins_json: JSON.stringify(origins),
      created_at: now,
      updated_at: now,
      report_count: 0,
      channel_count: 0,
    }),
  });
}

export async function updateApp(
  appId: string,
  request: Request,
  db: D1Database,
): Promise<Response> {
  const existing = await db
    .prepare(
      "SELECT id, name, enabled, origins_json, created_at, updated_at FROM apps WHERE id = ?",
    )
    .bind(appId)
    .first<AppRow>();
  if (existing === null) {
    return errorJson(404, "not_found");
  }

  const body = await readJsonBody(request);
  if (body instanceof Response) {
    return body;
  }

  let name = existing.name;
  if (body.name !== undefined) {
    if (
      typeof body.name !== "string" ||
      body.name.trim().length === 0 ||
      body.name.trim().length > 100
    ) {
      return errorJson(400, "invalid_name");
    }
    name = body.name.trim();
  }

  let enabled = existing.enabled === 1;
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== "boolean") {
      return errorJson(400, "invalid_enabled");
    }
    enabled = body.enabled;
  }

  let originsJson = existing.origins_json;
  if (body.origins !== undefined) {
    const origins = validateOrigins(body.origins);
    if (origins === null) {
      return errorJson(400, "invalid_origins");
    }
    originsJson = JSON.stringify(origins);
  }

  const now = new Date().toISOString();
  await db
    .prepare("UPDATE apps SET name = ?, enabled = ?, origins_json = ?, updated_at = ? WHERE id = ?")
    .bind(name, enabled ? 1 : 0, originsJson, now, appId)
    .run();

  const counts = await db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM reports WHERE app_id = ?) AS report_count,
        (SELECT COUNT(*) FROM app_channels WHERE app_id = ?) AS channel_count`,
    )
    .bind(appId, appId)
    .first<{ report_count: number; channel_count: number }>();

  return json(200, {
    ok: true,
    app: serializeApp({
      id: appId,
      name,
      enabled: enabled ? 1 : 0,
      origins_json: originsJson,
      created_at: existing.created_at,
      updated_at: now,
      report_count: counts?.report_count ?? 0,
      channel_count: counts?.channel_count ?? 0,
    }),
  });
}

export async function deleteApp(appId: string, db: D1Database): Promise<Response> {
  const result = await db.prepare("DELETE FROM apps WHERE id = ?").bind(appId).run();
  if ((result.meta.changes ?? 0) === 0) {
    return errorJson(404, "not_found");
  }
  return json(200, { ok: true, id: appId });
}
