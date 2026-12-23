// Dashboard routing API: rules of an app or a product, their order, and a preview
// that runs them against past reports.

import { errorJson, json } from "../http";
import {
  conditionsMatch,
  type DefaultAction,
  decideRoute,
  isDefaultAction,
  isRuleAction,
  MAX_RULES_PER_SCOPE,
  parseConditions,
  type RoutingRule,
  type RuleFacts,
  type RuleRow,
  ruleFromRow,
} from "../routing/rules";
import { RULE_COLUMNS } from "../routing/store";
import { isPlainObject, readJsonBody } from "./shared";

export const PREVIEW_SAMPLE_SIZE = 100;
const PREVIEW_EXAMPLES = 5;
const MAX_CHANNEL_IDS = 10;

type Scope = { kind: "app" | "product"; id: string };

function readScope(appId: unknown, productId: unknown): Scope | null {
  const hasApp = typeof appId === "string" && appId.length > 0;
  const hasProduct = typeof productId === "string" && productId.length > 0;
  if (hasApp === hasProduct) {
    return null;
  }
  return hasApp ? { kind: "app", id: appId } : { kind: "product", id: productId as string };
}

type AppScopeRow = { id: string; product_id: string | null; default_action: string };

function serializeRule(row: RuleRow) {
  const rule = ruleFromRow(row);
  return {
    ...rule,
    scope: row.app_id === null ? "product" : "app",
    enabled: row.enabled === 1,
    position: row.position,
  };
}

type FactRow = {
  id: string;
  number: number;
  app_id: string;
  type: string;
  title: string;
  message: string;
  email: string | null;
  platform: string;
  app_version: string | null;
  screenshot_key: string | null;
  audio_key: string | null;
  video_key: string | null;
  video_seconds: number | null;
};

function toFacts(row: FactRow): RuleFacts {
  return {
    type: row.type,
    title: row.title,
    message: row.message,
    email: row.email,
    platform: row.platform,
    appVersion: row.app_version,
    hasScreenshot: row.screenshot_key !== null,
    hasVoice: row.audio_key !== null,
    hasVideo: row.video_key !== null,
    videoSeconds: row.video_seconds,
  };
}

async function loadSample(db: D1Database, scope: Scope): Promise<FactRow[]> {
  const where =
    scope.kind === "app" ? "app_id = ?" : "app_id IN (SELECT id FROM apps WHERE product_id = ?)";
  const rows = await db
    .prepare(
      `SELECT id, number, app_id, type, title, message, email, platform, app_version,
              screenshot_key, audio_key, video_key, video_seconds
       FROM reports WHERE ${where}
       ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .bind(scope.id, PREVIEW_SAMPLE_SIZE)
    .all<FactRow>();
  return rows.results;
}

function countMatches(rules: RoutingRule[], action: DefaultAction, sample: FactRow[]) {
  const byRule: Record<string, number> = {};
  let unmatched = 0;
  for (const row of sample) {
    const { rule } = decideRoute(rules, action, toFacts(row));
    if (rule === null) {
      unmatched += 1;
    } else {
      byRule[rule.id] = (byRule[rule.id] ?? 0) + 1;
    }
  }
  return { sampleSize: sample.length, byRule, unmatched };
}

export async function getRouting(url: URL, db: D1Database): Promise<Response> {
  const scope = readScope(url.searchParams.get("appId"), url.searchParams.get("productId"));
  if (scope === null) {
    return errorJson(400, "invalid_scope");
  }
  let defaultAction: DefaultAction = "send";
  let productId: string | null = null;
  if (scope.kind === "app") {
    const app = await db
      .prepare("SELECT id, product_id, default_action FROM apps WHERE id = ?")
      .bind(scope.id)
      .first<AppScopeRow>();
    if (app === null) {
      return errorJson(404, "not_found");
    }
    productId = app.product_id;
    defaultAction = isDefaultAction(app.default_action) ? app.default_action : "send";
  } else {
    const product = await db.prepare("SELECT id FROM products WHERE id = ?").bind(scope.id).first();
    if (product === null) {
      return errorJson(404, "not_found");
    }
    productId = scope.id;
  }

  const [rulesRes, sample] = await Promise.all([
    db
      .prepare(
        `SELECT ${RULE_COLUMNS} FROM routing_rules
         WHERE product_id = ? OR app_id = ?
         ORDER BY (product_id IS NULL) ASC, position ASC, created_at ASC`,
      )
      .bind(productId, scope.kind === "app" ? scope.id : null)
      .all<RuleRow>(),
    loadSample(db, scope),
  ]);

  return json(200, {
    ok: true,
    rules: rulesRes.results.map(serializeRule),
    defaultAction,
    preview: countMatches(rulesRes.results.map(ruleFromRow), defaultAction, sample),
  });
}

// Match the conditions of an unsaved rule, without the effect of other rules.
export async function previewRule(request: Request, db: D1Database): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) {
    return body;
  }
  const scope = readScope(body.appId, body.productId);
  if (scope === null) {
    return errorJson(400, "invalid_scope");
  }
  const conditions = parseConditions(body.conditions);
  if (conditions === null) {
    return errorJson(400, "invalid_conditions");
  }
  const sample = await loadSample(db, scope);
  const matches = sample.filter((row) => conditionsMatch(conditions, toFacts(row)));
  return json(200, {
    ok: true,
    sampleSize: sample.length,
    matched: matches.length,
    examples: matches
      .slice(0, PREVIEW_EXAMPLES)
      .map((row) => ({ number: row.number, title: row.title, appId: row.app_id })),
  });
}

type RuleFields = {
  name: string;
  enabled: boolean;
  conditions: string;
  action: string;
  channelIds: string | null;
};

// Destinations must belong to the app. A product rule has no single app, so it uses all.
async function readRuleFields(
  body: Record<string, unknown>,
  scope: Scope,
  db: D1Database,
): Promise<RuleFields | string> {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length === 0 || name.length > 100) {
    return "invalid_name";
  }
  const enabled = body.enabled ?? true;
  if (typeof enabled !== "boolean") {
    return "invalid_enabled";
  }
  const conditions = parseConditions(body.conditions);
  if (conditions === null) {
    return "invalid_conditions";
  }
  if (!isRuleAction(body.action)) {
    return "invalid_action";
  }
  const sends = body.action === "send" || body.action === "hold";
  const raw = sends ? (body.channelIds ?? null) : null;
  if (raw !== null) {
    if (
      scope.kind === "product" ||
      !Array.isArray(raw) ||
      raw.length === 0 ||
      raw.length > MAX_CHANNEL_IDS ||
      !raw.every((item) => typeof item === "string")
    ) {
      return "invalid_channel_ids";
    }
    const found = await db
      .prepare(
        "SELECT COUNT(*) AS count FROM app_channels WHERE app_id = ? AND id IN (SELECT value FROM json_each(?))",
      )
      .bind(scope.id, JSON.stringify(raw))
      .first<{ count: number }>();
    if (found?.count !== new Set(raw).size) {
      return "invalid_channel_ids";
    }
  }
  return {
    name,
    enabled,
    conditions: JSON.stringify(conditions),
    action: body.action,
    channelIds: raw === null ? null : JSON.stringify([...new Set(raw)]),
  };
}

export async function createRule(request: Request, db: D1Database): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) {
    return body;
  }
  const scope = readScope(body.appId, body.productId);
  if (scope === null) {
    return errorJson(400, "invalid_scope");
  }
  const table = scope.kind === "app" ? "apps" : "products";
  const owner = await db.prepare(`SELECT id FROM ${table} WHERE id = ?`).bind(scope.id).first();
  if (owner === null) {
    return errorJson(404, "not_found");
  }
  const fields = await readRuleFields(body, scope, db);
  if (typeof fields === "string") {
    return errorJson(400, fields);
  }

  const column = scope.kind === "app" ? "app_id" : "product_id";
  const now = new Date().toISOString();
  const row = await db
    .prepare(
      `INSERT INTO routing_rules
        (id, ${column}, name, enabled, position, conditions_json, action, channel_ids_json, created_at, updated_at)
       SELECT ?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM routing_rules WHERE ${column} = ?),
              ?, ?, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM routing_rules WHERE ${column} = ?) < ?
       RETURNING ${RULE_COLUMNS}`,
    )
    .bind(
      crypto.randomUUID(),
      scope.id,
      fields.name,
      fields.enabled ? 1 : 0,
      scope.id,
      fields.conditions,
      fields.action,
      fields.channelIds,
      now,
      now,
      scope.id,
      MAX_RULES_PER_SCOPE,
    )
    .first<RuleRow>();
  return row === null
    ? errorJson(409, "rule_limit_reached")
    : json(201, { ok: true, rule: serializeRule(row) });
}

export async function updateRule(
  ruleId: string,
  request: Request,
  db: D1Database,
): Promise<Response> {
  const existing = await db
    .prepare(`SELECT ${RULE_COLUMNS} FROM routing_rules WHERE id = ?`)
    .bind(ruleId)
    .first<RuleRow>();
  if (existing === null) {
    return errorJson(404, "not_found");
  }
  const body = await readJsonBody(request);
  if (body instanceof Response) {
    return body;
  }
  const now = new Date().toISOString();

  // The on/off switch sends one field. It must work even when a destination is gone.
  if (Object.keys(body).length === 1 && typeof body.enabled === "boolean") {
    await db
      .prepare("UPDATE routing_rules SET enabled = ?, updated_at = ? WHERE id = ?")
      .bind(body.enabled ? 1 : 0, now, ruleId)
      .run();
    return json(200, {
      ok: true,
      rule: serializeRule({ ...existing, enabled: body.enabled ? 1 : 0 }),
    });
  }

  const scope: Scope =
    existing.app_id === null
      ? { kind: "product", id: existing.product_id ?? "" }
      : { kind: "app", id: existing.app_id };
  const current = ruleFromRow(existing);
  const fields = await readRuleFields(
    {
      name: existing.name,
      enabled: existing.enabled === 1,
      conditions: current.conditions,
      action: current.action,
      channelIds: current.channelIds,
      ...body,
    },
    scope,
    db,
  );
  if (typeof fields === "string") {
    return errorJson(400, fields);
  }
  const row = await db
    .prepare(
      `UPDATE routing_rules
       SET name = ?, enabled = ?, conditions_json = ?, action = ?, channel_ids_json = ?, updated_at = ?
       WHERE id = ?
       RETURNING ${RULE_COLUMNS}`,
    )
    .bind(
      fields.name,
      fields.enabled ? 1 : 0,
      fields.conditions,
      fields.action,
      fields.channelIds,
      now,
      ruleId,
    )
    .first<RuleRow>();
  return row === null
    ? errorJson(404, "not_found")
    : json(200, { ok: true, rule: serializeRule(row) });
}

export async function deleteRule(ruleId: string, db: D1Database): Promise<Response> {
  const row = await db
    .prepare("DELETE FROM routing_rules WHERE id = ? RETURNING id")
    .bind(ruleId)
    .first();
  return row === null ? errorJson(404, "not_found") : json(200, { ok: true, id: ruleId });
}

export async function reorderRules(request: Request, db: D1Database): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) {
    return body;
  }
  const scope = readScope(body.appId, body.productId);
  if (scope === null || !isPlainObject(body)) {
    return errorJson(400, "invalid_scope");
  }
  const ids = body.ids;
  if (!Array.isArray(ids) || !ids.every((item) => typeof item === "string")) {
    return errorJson(400, "invalid_ids");
  }
  const column = scope.kind === "app" ? "app_id" : "product_id";
  const rows = await db
    .prepare(`SELECT id FROM routing_rules WHERE ${column} = ?`)
    .bind(scope.id)
    .all<{ id: string }>();
  const known = new Set(rows.results.map((row) => row.id));
  if (
    ids.length !== known.size ||
    new Set(ids).size !== ids.length ||
    !ids.every((id) => known.has(id))
  ) {
    return errorJson(409, "rules_changed");
  }
  if (ids.length > 0) {
    await db.batch(
      ids.map((id, index) =>
        db.prepare("UPDATE routing_rules SET position = ? WHERE id = ?").bind(index + 1, id),
      ),
    );
  }
  return json(200, { ok: true });
}
