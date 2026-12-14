// Cloudflare Access JWT verification via WebCrypto JWKS (`jose`).
// Never trust raw Cf-Access-Authenticated-User-Email without signature verification.

import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";
import type { Env } from "../env";

export type AccessPrincipal = {
  email: string;
  sub: string;
};

export type AccessJwksResolver = (teamDomain: string) => JWTVerifyGetKey;

const jwksCache = new Map<string, JWTVerifyGetKey>();

function normalizeTeamDomain(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (trimmed.startsWith("https://")) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

function defaultJwksResolver(teamDomain: string): JWTVerifyGetKey {
  const normalized = normalizeTeamDomain(teamDomain);
  let cached = jwksCache.get(normalized);
  if (cached === undefined) {
    cached = createRemoteJWKSet(new URL(`${normalized}/cdn-cgi/access/certs`));
    jwksCache.set(normalized, cached);
  }
  return cached;
}

export function isAccessConfigured(env: Env): boolean {
  return (
    typeof env.CF_ACCESS_TEAM_DOMAIN === "string" &&
    env.CF_ACCESS_TEAM_DOMAIN.trim().length > 0 &&
    typeof env.CF_ACCESS_AUD === "string" &&
    env.CF_ACCESS_AUD.trim().length > 0
  );
}

export async function verifyCloudflareAccess(
  request: Request,
  env: Env,
  resolveJwks: AccessJwksResolver = defaultJwksResolver,
): Promise<AccessPrincipal | null> {
  if (!isAccessConfigured(env)) {
    return null;
  }
  const token = request.headers.get("cf-access-jwt-assertion");
  if (token === null || token.trim().length === 0) {
    return null;
  }
  const issuer = normalizeTeamDomain(env.CF_ACCESS_TEAM_DOMAIN ?? "");
  const audience = (env.CF_ACCESS_AUD ?? "").trim();

  try {
    const jwks = resolveJwks(issuer);
    const { payload } = await jwtVerify(token.trim(), jwks, {
      issuer,
      audience,
    });
    const email =
      typeof payload.email === "string" && payload.email.length > 0 ? payload.email : null;
    const sub = typeof payload.sub === "string" && payload.sub.length > 0 ? payload.sub : email;
    if (sub === null) {
      return null;
    }
    return {
      email: email ?? sub,
      sub,
    };
  } catch {
    return null;
  }
}

export function clearAccessJwksCacheForTests(): void {
  jwksCache.clear();
}
