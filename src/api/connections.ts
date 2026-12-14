// Dashboard CRUD handlers for /api/connections (reusable encrypted provider credentials).
// Never returns secret_enc or raw plaintext secrets to clients.

import { assertSafeHttpsUrl, SsrfError } from "../channels/ssrf";
import { encryptSecret, maskSecret, VaultError } from "../crypto/vault";
import type { Env } from "../env";
import { errorJson, json } from "../http";
import { isChannelKind, isPlainObject, parseJsonSafe, readJsonBody } from "./shared";

type ConnectionRow = {
  id: string;
  kind: string;
  name: string;
  config_json: string;
  secret_enc: string | null;
  secret_hint: string | null;
  is_env_default: number;
  created_at: string;
  updated_at: string;
  channel_count?: number;
};

function serializeConnection(row: ConnectionRow) {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    config: parseJsonSafe<Record<string, unknown>>(row.config_json, {}),
    secretHint: row.secret_hint,
    hasSecret: row.secret_enc !== null && row.secret_enc.length > 0,
    isEnvDefault: row.is_env_default === 1,
    channelCount: row.channel_count ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listConnections(db: D1Database): Promise<Response> {
  const result = await db
    .prepare(
      `SELECT
        c.id, c.kind, c.name, c.config_json, c.secret_enc, c.secret_hint, c.is_env_default,
        c.created_at, c.updated_at,
        (SELECT COUNT(*) FROM app_channels ac WHERE ac.connection_id = c.id) AS channel_count
       FROM connections c
       ORDER BY c.is_env_default DESC, c.created_at DESC`,
    )
    .all<ConnectionRow>();

  return json(200, { ok: true, connections: result.results.map(serializeConnection) });
}

export async function createConnection(
  request: Request,
  env: Env,
  db: D1Database,
): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) {
    return body;
  }

  if (!isChannelKind(body.kind)) {
    return errorJson(400, "invalid_kind");
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length === 0 || name.length > 100) {
    return errorJson(400, "invalid_name");
  }
  const config = body.config === undefined ? {} : body.config;
  if (!isPlainObject(config)) {
    return errorJson(400, "invalid_config");
  }
  const urlCheck = validateConnectionUrls(body.kind, config);
  if (urlCheck !== null) {
    return errorJson(400, urlCheck);
  }
  const configJson = JSON.stringify(config);
  if (configJson.length > 8192) {
    return errorJson(400, "config_too_large");
  }

  let secretEnc: string | null = null;
  let secretHint: string | null = null;
  if (body.secret !== undefined && body.secret !== null && body.secret !== "") {
    if (typeof body.secret !== "string" || body.secret.length > 16_384) {
      return errorJson(400, "invalid_secret");
    }
    try {
      secretEnc = await encryptSecret(body.secret, env.ENCRYPTION_KEY);
      secretHint = maskSecret(body.secret);
    } catch (error) {
      if (error instanceof VaultError) {
        return errorJson(503, error.code);
      }
      throw error;
    }
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO connections
        (id, kind, name, config_json, secret_enc, secret_hint, is_env_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    )
    .bind(id, body.kind, name, configJson, secretEnc, secretHint, now, now)
    .run();

  return json(201, {
    ok: true,
    connection: serializeConnection({
      id,
      kind: body.kind,
      name,
      config_json: configJson,
      secret_enc: secretEnc,
      secret_hint: secretHint,
      is_env_default: 0,
      created_at: now,
      updated_at: now,
      channel_count: 0,
    }),
  });
}

export async function updateConnection(
  connectionId: string,
  request: Request,
  env: Env,
  db: D1Database,
): Promise<Response> {
  const existing = await db
    .prepare(
      `SELECT id, kind, name, config_json, secret_enc, secret_hint, is_env_default, created_at, updated_at
       FROM connections WHERE id = ?`,
    )
    .bind(connectionId)
    .first<ConnectionRow>();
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

  let configJson = existing.config_json;
  if (body.config !== undefined) {
    if (!isPlainObject(body.config)) {
      return errorJson(400, "invalid_config");
    }
    const urlCheck = validateConnectionUrls(existing.kind, body.config);
    if (urlCheck !== null) {
      return errorJson(400, urlCheck);
    }
    configJson = JSON.stringify(body.config);
    if (configJson.length > 8192) {
      return errorJson(400, "config_too_large");
    }
  }

  let secretEnc = existing.secret_enc;
  let secretHint = existing.secret_hint;
  if (body.secret !== undefined) {
    if (body.secret === null || body.secret === "") {
      secretEnc = null;
      secretHint = null;
    } else if (typeof body.secret === "string" && body.secret.length <= 16_384) {
      try {
        secretEnc = await encryptSecret(body.secret, env.ENCRYPTION_KEY);
        secretHint = maskSecret(body.secret);
      } catch (error) {
        if (error instanceof VaultError) {
          return errorJson(503, error.code);
        }
        throw error;
      }
    } else {
      return errorJson(400, "invalid_secret");
    }
  }

  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE connections
       SET name = ?, config_json = ?, secret_enc = ?, secret_hint = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(name, configJson, secretEnc, secretHint, now, connectionId)
    .run();

  const count = await db
    .prepare("SELECT COUNT(*) AS count FROM app_channels WHERE connection_id = ?")
    .bind(connectionId)
    .first<{ count: number }>();

  return json(200, {
    ok: true,
    connection: serializeConnection({
      ...existing,
      name,
      config_json: configJson,
      secret_enc: secretEnc,
      secret_hint: secretHint,
      updated_at: now,
      channel_count: count?.count ?? 0,
    }),
  });
}

function validateConnectionUrls(kind: string, config: Record<string, unknown>): string | null {
  try {
    if (kind === "webhook" && typeof config.url === "string" && config.url.trim().length > 0) {
      assertSafeHttpsUrl(config.url);
    }
    if (
      kind === "gitlab" &&
      typeof config.baseUrl === "string" &&
      config.baseUrl.trim().length > 0
    ) {
      assertSafeHttpsUrl(config.baseUrl);
    }
    if (kind === "jira" && typeof config.siteUrl === "string" && config.siteUrl.trim().length > 0) {
      assertSafeHttpsUrl(config.siteUrl);
    }
  } catch (error) {
    return error instanceof SsrfError ? error.message : "invalid_url";
  }
  return null;
}

export async function deleteConnection(connectionId: string, db: D1Database): Promise<Response> {
  const existing = await db
    .prepare("SELECT id, is_env_default FROM connections WHERE id = ?")
    .bind(connectionId)
    .first<{ id: string; is_env_default: number }>();
  if (existing === null) {
    return errorJson(404, "not_found");
  }
  if (existing.is_env_default === 1) {
    return errorJson(409, "cannot_delete_env_default");
  }
  const refs = await db
    .prepare("SELECT COUNT(*) AS count FROM app_channels WHERE connection_id = ?")
    .bind(connectionId)
    .first<{ count: number }>();
  if ((refs?.count ?? 0) > 0) {
    return errorJson(409, "connection_in_use");
  }

  await db.prepare("DELETE FROM connections WHERE id = ?").bind(connectionId).run();
  return json(200, { ok: true, id: connectionId });
}
