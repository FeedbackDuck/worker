// Dual-mode Dashboard auth guard and /api/auth/* + /api/setup/* handlers.
// Priority: (1) Cloudflare Access JWT, (2) DASHBOARD_PASSWORD secret,
// (3) D1 PBKDF2 password hash, (4) one-time fallback /api/setup.

import { decodeText, readCappedBody } from "../body";
import type { Env } from "../env";
import { allows, RETRY_AFTER_SECONDS } from "../guard/rate-limit";
import { errorJson, isJsonContentType, json } from "../http";
import { type AccessJwksResolver, isAccessConfigured, verifyCloudflareAccess } from "./access";
import { hashPasswordPbkdf2, timingSafeStringEqual, verifyPasswordPbkdf2 } from "./password";
import {
  buildClearSessionCookie,
  buildSessionCookie,
  readCookie,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  signSessionToken,
  verifySessionToken,
} from "./session";

export const ADMIN_PASSWORD_HASH_KEY = "admin_password_hash";
export const SETUP_COMPLETED_AT_KEY = "setup_completed_at";

const AUTH_BODY_MAX_BYTES = 4096;
const MIN_PASSWORD_LEN = 12;
const MAX_PASSWORD_LEN = 256;

export type AuthMode = "access" | "password_env" | "password_d1" | "setup_required";

export type AuthPrincipal = {
  sub: string;
  email: string | null;
  mode: "access" | "password_env" | "password_d1";
};

export type AuthOptions = {
  resolveJwks?: AccessJwksResolver;
};

async function readStoredPasswordHash(db: D1Database): Promise<string | null> {
  const row = await db
    .prepare("SELECT value FROM settings WHERE key = ?")
    .bind(ADMIN_PASSWORD_HASH_KEY)
    .first<{ value: string }>();
  return row !== null && row.value.length > 0 ? row.value : null;
}

export async function detectAuthMode(env: Env, db: D1Database): Promise<AuthMode> {
  if (isAccessConfigured(env)) {
    return "access";
  }
  if (typeof env.DASHBOARD_PASSWORD === "string" && env.DASHBOARD_PASSWORD.length > 0) {
    return "password_env";
  }
  const stored = await readStoredPasswordHash(db);
  if (stored !== null) {
    return "password_d1";
  }
  return "setup_required";
}

export async function authenticateRequest(
  request: Request,
  env: Env,
  db: D1Database,
  options: AuthOptions = {},
): Promise<{ mode: AuthMode; principal: AuthPrincipal | null }> {
  const mode = await detectAuthMode(env, db);
  if (mode === "setup_required") {
    return { mode, principal: null };
  }
  if (mode === "access") {
    const accessUser = await verifyCloudflareAccess(request, env, options.resolveJwks);
    if (accessUser === null) {
      return { mode, principal: null };
    }
    return {
      mode,
      principal: { sub: accessUser.sub, email: accessUser.email, mode: "access" },
    };
  }
  const cookieToken = readCookie(request, SESSION_COOKIE_NAME);
  if (cookieToken === null) {
    return { mode, principal: null };
  }
  const session = await verifySessionToken(cookieToken, env, db);
  if (session === null || session.mode !== mode) {
    return { mode, principal: null };
  }
  return {
    mode,
    principal: { sub: session.sub, email: null, mode },
  };
}

function clientIpKey(request: Request): string {
  return request.headers.get("cf-connecting-ip")?.trim() || "unknown";
}

async function checkAuthRateLimit(request: Request, env: Env, scope: string): Promise<boolean> {
  if (env.RL_AUTH === undefined) {
    return true;
  }
  return allows(env.RL_AUTH, `${scope}:${clientIpKey(request)}`);
}

async function parseJsonObject(request: Request): Promise<Record<string, unknown> | Response> {
  if (!isJsonContentType(request.headers.get("content-type"))) {
    return errorJson(415, "unsupported_media_type");
  }
  const raw = await readCappedBody(request, AUTH_BODY_MAX_BYTES);
  if (raw === "too_large") {
    return errorJson(413, "payload_too_large");
  }
  if (raw === "unreadable") {
    return errorJson(400, "unreadable_body");
  }
  const text = decodeText(raw);
  if (text === null) {
    return errorJson(400, "invalid_utf8");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return errorJson(400, "invalid_json");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return errorJson(400, "invalid_body");
  }
  return parsed as Record<string, unknown>;
}

export async function handleAuthMe(
  request: Request,
  env: Env,
  db: D1Database,
  options: AuthOptions = {},
): Promise<Response> {
  const { mode, principal } = await authenticateRequest(request, env, db, options);
  if (principal === null) {
    return json(401, {
      ok: false,
      error: "unauthorized",
      authMode: mode,
      setupRequired: mode === "setup_required",
    });
  }
  return json(200, {
    ok: true,
    authMode: mode,
    principal,
  });
}

export async function handleAuthLogin(
  request: Request,
  env: Env,
  db: D1Database,
): Promise<Response> {
  if (!(await checkAuthRateLimit(request, env, "login"))) {
    return errorJson(429, "rate_limited", { "retry-after": RETRY_AFTER_SECONDS });
  }
  const mode = await detectAuthMode(env, db);
  if (mode === "access") {
    return errorJson(400, "access_auth_active");
  }
  if (mode === "setup_required") {
    return errorJson(409, "setup_required");
  }

  const body = await parseJsonObject(request);
  if (body instanceof Response) {
    return body;
  }
  const password = body.password;
  if (typeof password !== "string" || password.length === 0 || password.length > MAX_PASSWORD_LEN) {
    return errorJson(400, "invalid_password");
  }

  let valid = false;
  if (mode === "password_env") {
    valid = await timingSafeStringEqual(password, env.DASHBOARD_PASSWORD ?? "");
  } else {
    const hash = await readStoredPasswordHash(db);
    if (hash !== null) {
      valid = await verifyPasswordPbkdf2(password, hash);
    }
  }

  if (!valid) {
    return errorJson(401, "invalid_credentials");
  }

  const now = Math.floor(Date.now() / 1000);
  const token = await signSessionToken(
    { sub: "owner", mode, iat: now, exp: now + SESSION_TTL_SECONDS },
    env,
    db,
  );
  return json(
    200,
    { ok: true, authMode: mode, principal: { sub: "owner", email: null, mode } },
    { "set-cookie": buildSessionCookie(token, request.url) },
  );
}

export function handleAuthLogout(request: Request): Response {
  return json(200, { ok: true }, { "set-cookie": buildClearSessionCookie(request.url) });
}

export async function handleSetupStatus(env: Env, db: D1Database): Promise<Response> {
  const mode = await detectAuthMode(env, db);
  if (mode !== "setup_required") {
    return errorJson(404, "not_found");
  }
  return json(200, {
    ok: true,
    setupRequired: true,
    tokenRequired: typeof env.SETUP_TOKEN === "string" && env.SETUP_TOKEN.length > 0,
  });
}

export async function handleSetupComplete(
  request: Request,
  env: Env,
  db: D1Database,
): Promise<Response> {
  if (!(await checkAuthRateLimit(request, env, "setup"))) {
    return errorJson(429, "rate_limited", { "retry-after": RETRY_AFTER_SECONDS });
  }
  const mode = await detectAuthMode(env, db);
  if (mode !== "setup_required") {
    return errorJson(404, "not_found");
  }

  const body = await parseJsonObject(request);
  if (body instanceof Response) {
    return body;
  }

  if (typeof env.SETUP_TOKEN === "string" && env.SETUP_TOKEN.length > 0) {
    const suppliedToken = body.setupToken;
    if (
      typeof suppliedToken !== "string" ||
      !(await timingSafeStringEqual(suppliedToken, env.SETUP_TOKEN))
    ) {
      return errorJson(403, "invalid_setup_token");
    }
  }

  const password = body.password;
  if (
    typeof password !== "string" ||
    password.length < MIN_PASSWORD_LEN ||
    password.length > MAX_PASSWORD_LEN
  ) {
    return errorJson(400, "weak_password");
  }

  const hash = await hashPasswordPbkdf2(password);
  const nowIso = new Date().toISOString();

  // Atomic conditional insert: if another concurrent setup request won, reject with 404.
  const insertResult = await db
    .prepare("INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)")
    .bind(ADMIN_PASSWORD_HASH_KEY, hash, nowIso)
    .run();

  if ((insertResult.meta.changes ?? 0) === 0) {
    return errorJson(404, "not_found");
  }

  await db
    .prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)")
    .bind(SETUP_COMPLETED_AT_KEY, nowIso, nowIso)
    .run();

  const nowSec = Math.floor(Date.now() / 1000);
  const token = await signSessionToken(
    { sub: "owner", mode: "password_d1", iat: nowSec, exp: nowSec + SESSION_TTL_SECONDS },
    env,
    db,
  );

  return json(
    201,
    {
      ok: true,
      authMode: "password_d1",
      principal: { sub: "owner", email: null, mode: "password_d1" },
    },
    { "set-cookie": buildSessionCookie(token, request.url) },
  );
}
