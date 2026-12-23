// Dashboard CRUD handlers for /api/apps.

import { errorJson, json } from "../http";
import { isDefaultAction } from "../routing/rules";
import {
  isValidAppId,
  OPEN_STATUS_SQL,
  parseJsonSafe,
  readJsonBody,
  validateOrigins,
} from "./shared";

type AppRow = {
  id: string;
  name: string;
  enabled: number;
  origins_json: string;
  product_id: string | null;
  default_action: string;
  created_at: string;
  updated_at: string;
  report_count?: number;
  channel_count?: number;
  new_count?: number;
  open_count?: number;
  latest_version?: string | null;
};

const APP_SELECT = `SELECT
  a.id, a.name, a.enabled, a.origins_json, a.product_id, a.default_action,
  a.created_at, a.updated_at,
  (SELECT COUNT(*) FROM reports r WHERE r.app_id = a.id) AS report_count,
  (SELECT COUNT(*) FROM reports r WHERE r.app_id = a.id AND r.status = 'new') AS new_count,
  (SELECT COUNT(*) FROM reports r WHERE r.app_id = a.id AND r.status IN ${OPEN_STATUS_SQL}) AS open_count,
  (SELECT r.app_version FROM reports r WHERE r.app_id = a.id ORDER BY r.created_at DESC, r.id DESC LIMIT 1) AS latest_version,
  (SELECT COUNT(*) FROM app_channels c WHERE c.app_id = a.id) AS channel_count
 FROM apps a`;

async function readApp(db: D1Database, appId: string): Promise<AppRow | null> {
  return db.prepare(`${APP_SELECT} WHERE a.id = ?`).bind(appId).first<AppRow>();
}

// Undefined when the body does not change the product. Null removes the app from it.
async function readProductId(
  db: D1Database,
  value: unknown,
): Promise<{ ok: true; id: string | null } | { ok: false }> {
  if (value === null) {
    return { ok: true, id: null };
  }
  if (typeof value !== "string") {
    return { ok: false };
  }
  const row = await db.prepare("SELECT id FROM products WHERE id = ?").bind(value).first();
  return row === null ? { ok: false } : { ok: true, id: value };
}

function serializeApp(row: AppRow) {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled === 1,
    origins: parseJsonSafe<string[]>(row.origins_json, []),
    productId: row.product_id,
    defaultAction: row.default_action,
    reportCount: row.report_count ?? 0,
    newCount: row.new_count ?? 0,
    openCount: row.open_count ?? 0,
    latestVersion: row.latest_version ?? null,
    channelCount: row.channel_count ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listApps(db: D1Database): Promise<Response> {
  const result = await db.prepare(`${APP_SELECT} ORDER BY a.name ASC, a.id ASC`).all<AppRow>();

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

  const product = await readProductId(db, body.productId ?? null);
  if (!product.ok) {
    return errorJson(400, "invalid_product_id");
  }

  const existing = await db.prepare("SELECT id FROM apps WHERE id = ?").bind(id).first();
  if (existing !== null) {
    return errorJson(409, "app_already_exists");
  }

  const now = new Date().toISOString();
  await db
    .prepare(
      "INSERT INTO apps (id, name, enabled, origins_json, product_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(id, name, enabled ? 1 : 0, JSON.stringify(origins), product.id, now, now)
    .run();

  return json(201, {
    ok: true,
    app: serializeApp({
      id,
      name,
      enabled: enabled ? 1 : 0,
      origins_json: JSON.stringify(origins),
      product_id: product.id,
      default_action: "send",
      created_at: now,
      updated_at: now,
    }),
  });
}

export async function updateApp(
  appId: string,
  request: Request,
  db: D1Database,
): Promise<Response> {
  const existing = await readApp(db, appId);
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

  let productId = existing.product_id;
  if (body.productId !== undefined) {
    const product = await readProductId(db, body.productId);
    if (!product.ok) {
      return errorJson(400, "invalid_product_id");
    }
    productId = product.id;
  }

  let defaultAction = existing.default_action;
  if (body.defaultAction !== undefined) {
    if (!isDefaultAction(body.defaultAction)) {
      return errorJson(400, "invalid_default_action");
    }
    defaultAction = body.defaultAction;
  }

  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE apps
       SET name = ?, enabled = ?, origins_json = ?, product_id = ?, default_action = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(name, enabled ? 1 : 0, originsJson, productId, defaultAction, now, appId)
    .run();

  return json(200, {
    ok: true,
    app: serializeApp({
      ...existing,
      name,
      enabled: enabled ? 1 : 0,
      origins_json: originsJson,
      product_id: productId,
      default_action: defaultAction,
      updated_at: now,
    }),
  });
}

// An app deletes its reports, notes, and deliveries too. The caller must repeat the
// app ID, so one wrong click never removes the data.
export async function deleteApp(appId: string, url: URL, db: D1Database): Promise<Response> {
  const existing = await readApp(db, appId);
  if (existing === null) {
    return errorJson(404, "not_found");
  }
  const reportCount = existing.report_count ?? 0;
  if (reportCount > 0 && url.searchParams.get("confirm") !== appId) {
    return json(409, { ok: false, error: "confirm_required", reportCount });
  }
  await db.prepare("DELETE FROM apps WHERE id = ?").bind(appId).run();
  return json(200, { ok: true, id: appId });
}
