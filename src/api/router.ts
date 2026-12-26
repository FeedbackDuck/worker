// Dashboard JSON API router for /api/*.

import { isSameOriginMutation } from "../auth/csrf";
import {
  type AuthOptions,
  authenticateRequest,
  handleAuthLogin,
  handleAuthLogout,
  handleAuthMe,
  handleSetupComplete,
  handleSetupStatus,
} from "../auth/guard";
import { getChannelAdapter } from "../channels/registry";
import { decryptSecret } from "../crypto/vault";
import { runScheduledTasks } from "../delivery/cron";
import {
  createManualDeliveryAndDispatch,
  executeDelivery,
  sendReports,
} from "../delivery/dispatch";
import type { Env } from "../env";
import type { WaitUntil } from "../github/app-auth";
import { errorJson, json } from "../http";
import { createApp, deleteApp, listApps, updateApp } from "./apps";
import { createAppChannel, deleteChannel, listAppChannels, updateChannel } from "./channels";
import {
  createConnection,
  deleteConnection,
  listConnections,
  updateConnection,
} from "./connections";
import { listDeliveries, retryFailedDeliveries } from "./deliveries";
import { linkReport, listSimilar, unlinkReport } from "./duplicates";
import {
  createProduct,
  createView,
  deleteProduct,
  deleteView,
  listProducts,
  listViews,
  updateProduct,
} from "./products";
import {
  actorOf,
  addReportNote,
  bulkReports,
  deleteReport,
  deleteReportNote,
  exportReports,
  getReport,
  listReports,
  resolveReportId,
  updateReport,
} from "./reports";
import { createRule, deleteRule, getRouting, previewRule, reorderRules, updateRule } from "./rules";
import { isChannelKind, parseJsonSafe, readJsonBody } from "./shared";
import { getSettings, getStats, updateSettings } from "./stats-settings";

export type ApiOptions = AuthOptions & {
  fetchImpl?: typeof fetch;
  waitUntil?: WaitUntil | undefined;
};

function decodeSegment(raw: string): string | null {
  try {
    const decoded = decodeURIComponent(raw);
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

export async function handleApiRequest(
  request: Request,
  env: Env,
  options: ApiOptions = {},
): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? fetch;
  if (!isSameOriginMutation(request)) {
    return errorJson(403, "cross_origin_forbidden");
  }
  if (env.DB === undefined) {
    return errorJson(503, "db_not_configured");
  }
  const db = env.DB;
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;

  // Public auth & one-time setup routes.
  if (pathname === "/api/auth/me") {
    return method === "GET"
      ? handleAuthMe(request, env, db, options)
      : errorJson(405, "method_not_allowed", { allow: "GET" });
  }
  if (pathname === "/api/auth/login") {
    return method === "POST"
      ? handleAuthLogin(request, env, db)
      : errorJson(405, "method_not_allowed", { allow: "POST" });
  }
  if (pathname === "/api/auth/logout") {
    return method === "POST"
      ? handleAuthLogout(request)
      : errorJson(405, "method_not_allowed", { allow: "POST" });
  }
  if (pathname === "/api/setup/status") {
    return method === "GET"
      ? handleSetupStatus(env, db)
      : errorJson(405, "method_not_allowed", { allow: "GET" });
  }
  if (pathname === "/api/setup") {
    return method === "POST"
      ? handleSetupComplete(request, env, db)
      : errorJson(405, "method_not_allowed", { allow: "POST" });
  }

  // Every other /api/* route requires valid Dashboard authentication.
  const { principal } = await authenticateRequest(request, env, db, options);
  if (principal === null) {
    return errorJson(401, "unauthorized");
  }

  // Stats & Settings
  if (pathname === "/api/stats") {
    if (method !== "GET") return errorJson(405, "method_not_allowed", { allow: "GET" });
    // Every Dashboard visit also runs the due retries and the retention purge.
    options.waitUntil?.(runScheduledTasks(env, fetchImpl));
    return getStats(db);
  }
  if (pathname === "/api/settings") {
    if (method === "GET") return getSettings(env, db);
    if (method === "PATCH") return updateSettings(request, env, db);
    return errorJson(405, "method_not_allowed", { allow: "GET, PATCH" });
  }

  // Reports
  if (pathname === "/api/reports") {
    return method === "GET"
      ? listReports(url, env, db)
      : errorJson(405, "method_not_allowed", { allow: "GET" });
  }
  if (pathname === "/api/reports/bulk") {
    return method === "POST"
      ? bulkReports(request, principal, env, db, fetchImpl, options.waitUntil)
      : errorJson(405, "method_not_allowed", { allow: "POST" });
  }
  if (pathname === "/api/reports/export") {
    return method === "GET"
      ? exportReports(url, env, db)
      : errorJson(405, "method_not_allowed", { allow: "GET" });
  }

  const reportNotesDelete = /^\/api\/reports\/([^/]+)\/notes\/([^/]+)$/.exec(pathname);
  if (reportNotesDelete !== null) {
    const reportId = decodeSegment(reportNotesDelete[1] ?? "");
    const noteId = decodeSegment(reportNotesDelete[2] ?? "");
    if (reportId === null || noteId === null) return errorJson(400, "invalid_id");
    return method === "DELETE"
      ? deleteReportNote(reportId, noteId, db)
      : errorJson(405, "method_not_allowed", { allow: "DELETE" });
  }

  const reportNotes = /^\/api\/reports\/([^/]+)\/notes$/.exec(pathname);
  if (reportNotes !== null) {
    const reportId = decodeSegment(reportNotes[1] ?? "");
    if (reportId === null) return errorJson(400, "invalid_id");
    return method === "POST"
      ? addReportNote(reportId, request, principal, db)
      : errorJson(405, "method_not_allowed", { allow: "POST" });
  }

  const reportDeliver = /^\/api\/reports\/([^/]+)\/deliver$/.exec(pathname);
  if (reportDeliver !== null) {
    const reportId = decodeSegment(reportDeliver[1] ?? "");
    if (reportId === null) return errorJson(400, "invalid_id");
    if (method !== "POST") return errorJson(405, "method_not_allowed", { allow: "POST" });
    const body = await readJsonBody(request);
    if (body instanceof Response) return body;
    const channelId = typeof body.channelId === "string" ? body.channelId.trim() : "";
    if (channelId.length === 0) return errorJson(400, "invalid_channel_id");
    const outcome = await createManualDeliveryAndDispatch(db, reportId, channelId, env, fetchImpl);
    if (!outcome.ok) {
      return errorJson(outcome.code === "delivery_exists" ? 409 : 404, outcome.code);
    }
    return json(200, { ok: true, delivery: outcome });
  }

  const reportAction = /^\/api\/reports\/([^/]+)\/(send|link|unlink|similar)$/.exec(pathname);
  if (reportAction !== null) {
    const ref = decodeSegment(reportAction[1] ?? "");
    const action = reportAction[2];
    const allow = action === "similar" ? "GET" : "POST";
    if (ref === null) return errorJson(400, "invalid_id");
    if (method !== allow) return errorJson(405, "method_not_allowed", { allow });
    const reportId = await resolveReportId(ref, db);
    if (reportId === null) return errorJson(404, "not_found");
    const actor = actorOf(principal);
    if (action === "similar") return listSimilar(reportId, db);
    if (action === "link") return linkReport(reportId, request, actor, env, db, fetchImpl);
    if (action === "unlink") return unlinkReport(reportId, actor, db);
    const summary = await sendReports(db, [reportId], actor, env, fetchImpl, options.waitUntil);
    return summary.queued === 0
      ? errorJson(409, summary.noDestination > 0 ? "no_destination" : "nothing_to_send")
      : json(200, { ok: true, ...summary });
  }

  // Deliveries
  if (pathname === "/api/deliveries") {
    return method === "GET"
      ? listDeliveries(url, db)
      : errorJson(405, "method_not_allowed", { allow: "GET" });
  }
  if (pathname === "/api/deliveries/retry-failed") {
    return method === "POST"
      ? retryFailedDeliveries(env, db, fetchImpl, options.waitUntil)
      : errorJson(405, "method_not_allowed", { allow: "POST" });
  }

  // Products, saved views, and routing rules
  if (pathname === "/api/products") {
    if (method === "GET") return listProducts(db);
    if (method === "POST") return createProduct(request, db);
    return errorJson(405, "method_not_allowed", { allow: "GET, POST" });
  }
  if (pathname === "/api/views") {
    if (method === "GET") return listViews(db);
    if (method === "POST") return createView(request, db);
    return errorJson(405, "method_not_allowed", { allow: "GET, POST" });
  }
  if (pathname === "/api/routing") {
    return method === "GET"
      ? getRouting(url, db)
      : errorJson(405, "method_not_allowed", { allow: "GET" });
  }
  if (pathname === "/api/routing/preview") {
    return method === "POST"
      ? previewRule(request, db)
      : errorJson(405, "method_not_allowed", { allow: "POST" });
  }
  if (pathname === "/api/rules") {
    return method === "POST"
      ? createRule(request, db)
      : errorJson(405, "method_not_allowed", { allow: "POST" });
  }
  if (pathname === "/api/rules/order") {
    return method === "PUT"
      ? reorderRules(request, db)
      : errorJson(405, "method_not_allowed", { allow: "PUT" });
  }
  const named = /^\/api\/(products|views|rules)\/([^/]+)$/.exec(pathname);
  if (named !== null) {
    const id = decodeSegment(named[2] ?? "");
    if (id === null) return errorJson(400, "invalid_id");
    if (method === "DELETE") {
      if (named[1] === "products") return deleteProduct(id, db);
      return named[1] === "views" ? deleteView(id, db) : deleteRule(id, db);
    }
    if (method === "PATCH" && named[1] === "products") return updateProduct(id, request, db);
    if (method === "PATCH" && named[1] === "rules") return updateRule(id, request, db);
    return errorJson(405, "method_not_allowed", {
      allow: named[1] === "views" ? "DELETE" : "PATCH, DELETE",
    });
  }

  const deliveryRetry = /^\/api\/deliveries\/([^/]+)\/retry$/.exec(pathname);
  if (deliveryRetry !== null) {
    const deliveryId = decodeSegment(deliveryRetry[1] ?? "");
    if (deliveryId === null) return errorJson(400, "invalid_id");
    if (method !== "POST") return errorJson(405, "method_not_allowed", { allow: "POST" });
    const outcome = await executeDelivery(db, deliveryId, env, fetchImpl);
    if (outcome.status === "not_found") return errorJson(404, "not_found");
    return json(200, { ok: true, delivery: { deliveryId, ...outcome } });
  }

  const reportById = /^\/api\/reports\/([^/]+)$/.exec(pathname);
  if (reportById !== null) {
    const reportId = decodeSegment(reportById[1] ?? "");
    if (reportId === null) return errorJson(400, "invalid_id");
    if (method === "GET") return getReport(reportId, env, db);
    if (method === "PATCH") return updateReport(reportId, request, principal, db);
    if (method === "DELETE") return deleteReport(reportId, db);
    return errorJson(405, "method_not_allowed", { allow: "GET, PATCH, DELETE" });
  }

  // Apps & per-app Channels
  if (pathname === "/api/apps") {
    if (method === "GET") return listApps(db);
    if (method === "POST") return createApp(request, db);
    return errorJson(405, "method_not_allowed", { allow: "GET, POST" });
  }

  const appChannels = /^\/api\/apps\/([^/]+)\/channels$/.exec(pathname);
  if (appChannels !== null) {
    const appId = decodeSegment(appChannels[1] ?? "");
    if (appId === null) return errorJson(400, "invalid_id");
    if (method === "GET") return listAppChannels(appId, db);
    if (method === "POST") return createAppChannel(appId, request, db);
    return errorJson(405, "method_not_allowed", { allow: "GET, POST" });
  }

  const appById = /^\/api\/apps\/([^/]+)$/.exec(pathname);
  if (appById !== null) {
    const appId = decodeSegment(appById[1] ?? "");
    if (appId === null) return errorJson(400, "invalid_id");
    if (method === "PATCH") return updateApp(appId, request, db);
    if (method === "DELETE") return deleteApp(appId, url, db);
    return errorJson(405, "method_not_allowed", { allow: "PATCH, DELETE" });
  }

  // Connections
  if (pathname === "/api/connections") {
    if (method === "GET") return listConnections(db);
    if (method === "POST") return createConnection(request, env, db);
    return errorJson(405, "method_not_allowed", { allow: "GET, POST" });
  }

  const connTest = /^\/api\/connections\/([^/]+)\/test$/.exec(pathname);
  if (connTest !== null) {
    const connectionId = decodeSegment(connTest[1] ?? "");
    if (connectionId === null) return errorJson(400, "invalid_id");
    if (method !== "POST") return errorJson(405, "method_not_allowed", { allow: "POST" });
    return handleTestConnection(connectionId, env, db, fetchImpl);
  }

  const connById = /^\/api\/connections\/([^/]+)$/.exec(pathname);
  if (connById !== null) {
    const connectionId = decodeSegment(connById[1] ?? "");
    if (connectionId === null) return errorJson(400, "invalid_id");
    if (method === "PATCH") return updateConnection(connectionId, request, env, db);
    if (method === "DELETE") return deleteConnection(connectionId, db);
    return errorJson(405, "method_not_allowed", { allow: "PATCH, DELETE" });
  }

  const channelTest = /^\/api\/channels\/([^/]+)\/test$/.exec(pathname);
  if (channelTest !== null) {
    const channelId = decodeSegment(channelTest[1] ?? "");
    if (channelId === null) return errorJson(400, "invalid_id");
    if (method !== "POST") return errorJson(405, "method_not_allowed", { allow: "POST" });
    return handleTestChannel(channelId, env, db, fetchImpl);
  }

  // Channels by ID
  const channelById = /^\/api\/channels\/([^/]+)$/.exec(pathname);
  if (channelById !== null) {
    const channelId = decodeSegment(channelById[1] ?? "");
    if (channelId === null) return errorJson(400, "invalid_id");
    if (method === "PATCH") return updateChannel(channelId, request, db);
    if (method === "DELETE") return deleteChannel(channelId, db);
    return errorJson(405, "method_not_allowed", { allow: "PATCH, DELETE" });
  }

  return errorJson(404, "not_found");
}

async function handleTestConnection(
  connectionId: string,
  env: Env,
  db: D1Database,
  fetchImpl: typeof fetch,
): Promise<Response> {
  const row = await db
    .prepare(
      "SELECT id, kind, name, config_json, secret_enc, is_env_default FROM connections WHERE id = ?",
    )
    .bind(connectionId)
    .first<{
      id: string;
      kind: string;
      name: string;
      config_json: string;
      secret_enc: string | null;
      is_env_default: number;
    }>();
  if (row === null || !isChannelKind(row.kind)) {
    return errorJson(404, "not_found");
  }
  let secret: string | null = null;
  if (row.secret_enc !== null && row.secret_enc.length > 0) {
    try {
      secret = await decryptSecret(row.secret_enc, env.ENCRYPTION_KEY);
    } catch {
      return errorJson(503, "secret_decrypt_failed");
    }
  }
  const adapter = getChannelAdapter(row.kind);
  const result = await adapter.test({
    connection: {
      id: row.id,
      kind: row.kind,
      name: row.name,
      config: parseJsonSafe<Record<string, unknown>>(row.config_json, {}),
      secret,
      isEnvDefault: row.is_env_default === 1,
    },
    env,
    fetchImpl,
  });
  return json(200, { ok: result.ok, result });
}

async function handleTestChannel(
  channelId: string,
  env: Env,
  db: D1Database,
  fetchImpl: typeof fetch,
): Promise<Response> {
  const row = await db
    .prepare(
      `SELECT
        ac.id AS channel_id, ac.target_json,
        c.id AS conn_id, c.kind AS conn_kind, c.name AS conn_name,
        c.config_json AS conn_config_json, c.secret_enc AS conn_secret_enc,
        c.is_env_default AS conn_is_env_default
       FROM app_channels ac
       JOIN connections c ON c.id = ac.connection_id
       WHERE ac.id = ?`,
    )
    .bind(channelId)
    .first<{
      channel_id: string;
      target_json: string;
      conn_id: string;
      conn_kind: string;
      conn_name: string;
      conn_config_json: string;
      conn_secret_enc: string | null;
      conn_is_env_default: number;
    }>();
  if (row === null || !isChannelKind(row.conn_kind)) {
    return errorJson(404, "not_found");
  }
  let secret: string | null = null;
  if (row.conn_secret_enc !== null && row.conn_secret_enc.length > 0) {
    try {
      secret = await decryptSecret(row.conn_secret_enc, env.ENCRYPTION_KEY);
    } catch {
      return errorJson(503, "secret_decrypt_failed");
    }
  }
  const adapter = getChannelAdapter(row.conn_kind);
  const result = await adapter.test({
    connection: {
      id: row.conn_id,
      kind: row.conn_kind,
      name: row.conn_name,
      config: parseJsonSafe<Record<string, unknown>>(row.conn_config_json, {}),
      secret,
      isEnvDefault: row.conn_is_env_default === 1,
    },
    target: parseJsonSafe<Record<string, unknown>>(row.target_json, {}),
    env,
    fetchImpl,
  });
  return json(200, { ok: result.ok, result });
}
