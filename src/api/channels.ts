// Dashboard CRUD handlers for per-app channels (/api/apps/:appId/channels and /api/channels/:id).

import { assertSafeHttpsUrl, SsrfError } from "../channels/ssrf";
import { errorJson, json } from "../http";
import {
  isPlainObject,
  parseJsonSafe,
  REPORT_TYPES,
  type ReportType,
  readJsonBody,
  validateFilterTypes,
} from "./shared";

const MAX_CHANNELS_PER_APP = 10;

type ChannelRow = {
  id: string;
  app_id: string;
  connection_id: string;
  connection_kind: string;
  connection_name: string;
  name: string;
  enabled: number;
  target_json: string;
  filter_types_json: string;
  created_at: string;
  updated_at: string;
};

function serializeChannel(row: ChannelRow) {
  return {
    id: row.id,
    appId: row.app_id,
    connectionId: row.connection_id,
    connectionKind: row.connection_kind,
    connectionName: row.connection_name,
    name: row.name,
    enabled: row.enabled === 1,
    target: parseJsonSafe<Record<string, unknown>>(row.target_json, {}),
    filterTypes: parseJsonSafe<ReportType[]>(row.filter_types_json, [...REPORT_TYPES]),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listAppChannels(appId: string, db: D1Database): Promise<Response> {
  const app = await db.prepare("SELECT id FROM apps WHERE id = ?").bind(appId).first();
  if (app === null) {
    return errorJson(404, "not_found");
  }
  const result = await db
    .prepare(
      `SELECT
        ac.id, ac.app_id, ac.connection_id, c.kind AS connection_kind, c.name AS connection_name,
        ac.name, ac.enabled, ac.target_json, ac.filter_types_json, ac.created_at, ac.updated_at
       FROM app_channels ac
       JOIN connections c ON c.id = ac.connection_id
       WHERE ac.app_id = ?
       ORDER BY ac.created_at ASC`,
    )
    .bind(appId)
    .all<ChannelRow>();

  return json(200, { ok: true, channels: result.results.map(serializeChannel) });
}

export async function createAppChannel(
  appId: string,
  request: Request,
  db: D1Database,
): Promise<Response> {
  const app = await db.prepare("SELECT id FROM apps WHERE id = ?").bind(appId).first();
  if (app === null) {
    return errorJson(404, "not_found");
  }

  const body = await readJsonBody(request);
  if (body instanceof Response) {
    return body;
  }

  const connectionId = typeof body.connectionId === "string" ? body.connectionId.trim() : "";
  if (connectionId.length === 0) {
    return errorJson(400, "invalid_connection_id");
  }
  const connection = await db
    .prepare("SELECT id, kind, name FROM connections WHERE id = ?")
    .bind(connectionId)
    .first<{ id: string; kind: string; name: string }>();
  if (connection === null) {
    return errorJson(404, "connection_not_found");
  }

  const existingCount = await db
    .prepare("SELECT COUNT(*) AS count FROM app_channels WHERE app_id = ?")
    .bind(appId)
    .first<{ count: number }>();
  if ((existingCount?.count ?? 0) >= MAX_CHANNELS_PER_APP) {
    return errorJson(409, "channel_limit_reached");
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length === 0 || name.length > 100) {
    return errorJson(400, "invalid_name");
  }
  const enabled = body.enabled === undefined ? true : body.enabled;
  if (typeof enabled !== "boolean") {
    return errorJson(400, "invalid_enabled");
  }
  if (!isPlainObject(body.target)) {
    return errorJson(400, "invalid_target");
  }
  if (
    connection.kind === "webhook" &&
    typeof body.target.url === "string" &&
    body.target.url.trim().length > 0
  ) {
    try {
      assertSafeHttpsUrl(body.target.url);
    } catch (error) {
      return errorJson(400, error instanceof SsrfError ? error.message : "invalid_url");
    }
  }
  const targetJson = JSON.stringify(body.target);
  if (targetJson.length > 4096) {
    return errorJson(400, "target_too_large");
  }
  const filterTypes =
    body.filterTypes === undefined ? [...REPORT_TYPES] : validateFilterTypes(body.filterTypes);
  if (filterTypes === null) {
    return errorJson(400, "invalid_filter_types");
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const filterTypesJson = JSON.stringify(filterTypes);

  await db
    .prepare(
      `INSERT INTO app_channels
        (id, app_id, connection_id, name, enabled, target_json, filter_types_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, appId, connectionId, name, enabled ? 1 : 0, targetJson, filterTypesJson, now, now)
    .run();

  return json(201, {
    ok: true,
    channel: serializeChannel({
      id,
      app_id: appId,
      connection_id: connection.id,
      connection_kind: connection.kind,
      connection_name: connection.name,
      name,
      enabled: enabled ? 1 : 0,
      target_json: targetJson,
      filter_types_json: filterTypesJson,
      created_at: now,
      updated_at: now,
    }),
  });
}

export async function updateChannel(
  channelId: string,
  request: Request,
  db: D1Database,
): Promise<Response> {
  const existing = await db
    .prepare(
      `SELECT
        ac.id, ac.app_id, ac.connection_id, c.kind AS connection_kind, c.name AS connection_name,
        ac.name, ac.enabled, ac.target_json, ac.filter_types_json, ac.created_at, ac.updated_at
       FROM app_channels ac
       JOIN connections c ON c.id = ac.connection_id
       WHERE ac.id = ?`,
    )
    .bind(channelId)
    .first<ChannelRow>();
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

  let targetJson = existing.target_json;
  if (body.target !== undefined) {
    if (!isPlainObject(body.target)) {
      return errorJson(400, "invalid_target");
    }
    if (
      existing.connection_kind === "webhook" &&
      typeof body.target.url === "string" &&
      body.target.url.trim().length > 0
    ) {
      try {
        assertSafeHttpsUrl(body.target.url);
      } catch (error) {
        return errorJson(400, error instanceof SsrfError ? error.message : "invalid_url");
      }
    }
    targetJson = JSON.stringify(body.target);
    if (targetJson.length > 4096) {
      return errorJson(400, "target_too_large");
    }
  }

  let filterTypesJson = existing.filter_types_json;
  if (body.filterTypes !== undefined) {
    const filterTypes = validateFilterTypes(body.filterTypes);
    if (filterTypes === null) {
      return errorJson(400, "invalid_filter_types");
    }
    filterTypesJson = JSON.stringify(filterTypes);
  }

  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE app_channels
       SET name = ?, enabled = ?, target_json = ?, filter_types_json = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(name, enabled ? 1 : 0, targetJson, filterTypesJson, now, channelId)
    .run();

  return json(200, {
    ok: true,
    channel: serializeChannel({
      ...existing,
      name,
      enabled: enabled ? 1 : 0,
      target_json: targetJson,
      filter_types_json: filterTypesJson,
      updated_at: now,
    }),
  });
}

export async function deleteChannel(channelId: string, db: D1Database): Promise<Response> {
  const result = await db.prepare("DELETE FROM app_channels WHERE id = ?").bind(channelId).run();
  if ((result.meta.changes ?? 0) === 0) {
    return errorJson(404, "not_found");
  }
  return json(200, { ok: true, id: channelId });
}
