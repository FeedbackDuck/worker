// HMAC-SHA256 signed HttpOnly session cookies for built-in password auth.

import { bytesToBase64 } from "../crypto/vault";
import type { Env } from "../env";

export const SESSION_COOKIE_NAME = "fd_session";
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

const SESSION_SECRET_KEY = "session_secret";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export type SessionPayload = {
  sub: string;
  mode: "password_env" | "password_d1";
  iat: number;
  exp: number;
};

function toBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(input: string): Uint8Array | null {
  if (input.length === 0 || !/^[A-Za-z0-9_-]+$/.test(input)) {
    return null;
  }
  const padded = input
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(input.length / 4) * 4, "=");
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function resolveSigningKey(
  env: Env,
  db: D1Database,
  allowCreate: boolean,
): Promise<CryptoKey | null> {
  let material: string | null = null;
  if (typeof env.ENCRYPTION_KEY === "string" && env.ENCRYPTION_KEY.trim().length > 0) {
    material = `enc:${env.ENCRYPTION_KEY.trim()}`;
  } else if (typeof env.DASHBOARD_PASSWORD === "string" && env.DASHBOARD_PASSWORD.length > 0) {
    material = `pwd:${env.DASHBOARD_PASSWORD}`;
  } else {
    const row = await db
      .prepare("SELECT value FROM settings WHERE key = ?")
      .bind(SESSION_SECRET_KEY)
      .first<{ value: string }>();
    if (row !== null) {
      material = `d1:${row.value}`;
    } else if (allowCreate) {
      const random = bytesToBase64(crypto.getRandomValues(new Uint8Array(32)));
      const now = new Date().toISOString();
      await db
        .prepare("INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)")
        .bind(SESSION_SECRET_KEY, random, now)
        .run();
      const stored = await db
        .prepare("SELECT value FROM settings WHERE key = ?")
        .bind(SESSION_SECRET_KEY)
        .first<{ value: string }>();
      material = stored !== null ? `d1:${stored.value}` : `d1:${random}`;
    }
  }

  if (material === null) {
    return null;
  }
  const keyBytes = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(`fd-session-v1:${material}`),
  );
  return crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

export async function signSessionToken(
  payload: SessionPayload,
  env: Env,
  db: D1Database,
): Promise<string> {
  const key = await resolveSigningKey(env, db, true);
  if (key === null) {
    throw new Error("Unable to initialize session signing key.");
  }
  const encodedPayload = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(encodedPayload));
  return `${encodedPayload}.${toBase64Url(new Uint8Array(sig))}`;
}

export async function verifySessionToken(
  token: string,
  env: Env,
  db: D1Database,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<SessionPayload | null> {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) {
    return null;
  }
  const encodedPayload = token.slice(0, dot);
  const encodedSig = token.slice(dot + 1);
  const sigBytes = fromBase64Url(encodedSig);
  const payloadBytes = fromBase64Url(encodedPayload);
  if (sigBytes === null || payloadBytes === null) {
    return null;
  }
  const key = await resolveSigningKey(env, db, false);
  if (key === null) {
    return null;
  }
  const valid = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(encodedPayload));
  if (!valid) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoder.decode(payloadBytes));
  } catch {
    return null;
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    typeof (parsed as SessionPayload).sub !== "string" ||
    ((parsed as SessionPayload).mode !== "password_env" &&
      (parsed as SessionPayload).mode !== "password_d1") ||
    typeof (parsed as SessionPayload).iat !== "number" ||
    typeof (parsed as SessionPayload).exp !== "number"
  ) {
    return null;
  }
  const session = parsed as SessionPayload;
  if (session.exp <= nowSec) {
    return null;
  }
  return session;
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (header === null || header.length === 0) {
    return null;
  }
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) {
      continue;
    }
    if (part.slice(0, eq).trim() === name) {
      return part.slice(eq + 1).trim();
    }
  }
  return null;
}

export function buildSessionCookie(token: string, requestUrl: string): string {
  const secure = new URL(requestUrl).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE_NAME}=${token}; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_SECONDS}`;
}

export function buildClearSessionCookie(requestUrl: string): string {
  const secure = new URL(requestUrl).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE_NAME}=; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=0`;
}
