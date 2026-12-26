import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeEach, describe, expect, it } from "vitest";
import { handleApiRequest } from "../../src/api/router";
import { clearAccessJwksCacheForTests } from "../../src/auth/access";
import { makeDashboardEnv, resetDatabase } from "../helpers/d1";

async function jsonOf(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

describe("Dashboard dual-mode authentication and fallback /setup", () => {
  beforeEach(async () => {
    await resetDatabase();
    clearAccessJwksCacheForTests();
  });

  it("rejects unauthenticated requests and authenticates via DASHBOARD_PASSWORD cookie", async () => {
    const env = makeDashboardEnv();

    const unauth = await handleApiRequest(
      new Request("https://feedback.example.com/api/reports"),
      env,
    );
    expect(unauth.status).toBe(401);

    // /api/setup/status is 404 when DASHBOARD_PASSWORD is configured.
    const setupStatus = await handleApiRequest(
      new Request("https://feedback.example.com/api/setup/status"),
      env,
    );
    expect(setupStatus.status).toBe(404);

    // Wrong password returns 401.
    const badLogin = await handleApiRequest(
      new Request("https://feedback.example.com/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "wrong-password" }),
      }),
      env,
    );
    expect(badLogin.status).toBe(401);

    // Correct password issues HttpOnly Secure SameSite=Lax cookie.
    const goodLogin = await handleApiRequest(
      new Request("https://feedback.example.com/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "super-secret-admin-pass" }),
      }),
      env,
    );
    expect(goodLogin.status).toBe(200);
    const setCookie = goodLogin.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("fd_session=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("SameSite=Lax");

    const cookiePair = setCookie.split(";")[0] ?? "";
    const me = await handleApiRequest(
      new Request("https://feedback.example.com/api/auth/me", {
        headers: { cookie: cookiePair },
      }),
      env,
    );
    expect(me.status).toBe(200);
    expect(await jsonOf(me)).toMatchObject({ ok: true, authMode: "password_env" });
  });

  it("enforces RL_AUTH rate limit on login", async () => {
    const env = makeDashboardEnv({
      RL_AUTH: {
        limit: async () => ({ success: false }),
      } as unknown as RateLimit,
    });
    const res = await handleApiRequest(
      new Request("https://feedback.example.com/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "super-secret-admin-pass" }),
      }),
      env,
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
  });

  it("verifies Cloudflare Access RS256 JWT and rejects spoofed email headers", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "test-kid-1";
    jwk.alg = "RS256";
    const localJwks = createLocalJWKSet({ keys: [jwk] });

    const env = makeDashboardEnv({
      DASHBOARD_PASSWORD: undefined,
      CF_ACCESS_TEAM_DOMAIN: "https://myteam.cloudflareaccess.com",
      CF_ACCESS_AUD: "aud-tag-12345",
    });

    // Spoofed email header without JWT must be rejected.
    const spoofed = await handleApiRequest(
      new Request("https://feedback.example.com/api/auth/me", {
        headers: { "cf-access-authenticated-user-email": "admin@example.com" },
      }),
      env,
      { resolveJwks: () => localJwks },
    );
    expect(spoofed.status).toBe(401);

    // Valid signed JWT succeeds.
    const validJwt = await new SignJWT({ email: "eslam@example.com" })
      .setProtectedHeader({ alg: "RS256", kid: "test-kid-1" })
      .setSubject("user-1")
      .setIssuer("https://myteam.cloudflareaccess.com")
      .setAudience("aud-tag-12345")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    const okRes = await handleApiRequest(
      new Request("https://feedback.example.com/api/auth/me", {
        headers: { "cf-access-jwt-assertion": validJwt },
      }),
      env,
      { resolveJwks: () => localJwks },
    );
    expect(okRes.status).toBe(200);
    expect(await jsonOf(okRes)).toMatchObject({
      ok: true,
      authMode: "access",
      principal: { email: "eslam@example.com", mode: "access" },
    });

    // Wrong audience fails closed.
    const wrongAudJwt = await new SignJWT({ email: "eslam@example.com" })
      .setProtectedHeader({ alg: "RS256", kid: "test-kid-1" })
      .setSubject("user-1")
      .setIssuer("https://myteam.cloudflareaccess.com")
      .setAudience("wrong-aud")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    const badAudRes = await handleApiRequest(
      new Request("https://feedback.example.com/api/auth/me", {
        headers: { "cf-access-jwt-assertion": wrongAudJwt },
      }),
      env,
      { resolveJwks: () => localJwks },
    );
    expect(badAudRes.status).toBe(401);
  });

  it("allows one-time fallback /api/setup with optional SETUP_TOKEN and locks to 404 forever after", async () => {
    const env = makeDashboardEnv({
      DASHBOARD_PASSWORD: undefined,
      ENCRYPTION_KEY: undefined,
      SETUP_TOKEN: "one-time-boot-token",
    });

    const statusBefore = await handleApiRequest(
      new Request("https://feedback.example.com/api/setup/status"),
      env,
    );
    expect(statusBefore.status).toBe(200);
    expect(await jsonOf(statusBefore)).toMatchObject({
      ok: true,
      setupRequired: true,
      tokenRequired: true,
    });

    // Missing setup token rejected with 403.
    const wrongToken = await handleApiRequest(
      new Request("https://feedback.example.com/api/setup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "a-very-strong-password-123" }),
      }),
      env,
    );
    expect(wrongToken.status).toBe(403);

    // Valid setup succeeds and issues signed session cookie.
    const setupOk = await handleApiRequest(
      new Request("https://feedback.example.com/api/setup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          setupToken: "one-time-boot-token",
          password: "a-very-strong-password-123",
        }),
      }),
      env,
    );
    expect(setupOk.status).toBe(201);
    const cookie = (setupOk.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

    // Second setup call permanently returns 404.
    const secondSetup = await handleApiRequest(
      new Request("https://feedback.example.com/api/setup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          setupToken: "one-time-boot-token",
          password: "another-password-12345",
        }),
      }),
      env,
    );
    expect(secondSetup.status).toBe(404);

    // Session works AND subsequent login with new password works.
    const me = await handleApiRequest(
      new Request("https://feedback.example.com/api/auth/me", {
        headers: { cookie },
      }),
      env,
    );
    expect(me.status).toBe(200);
    expect(await jsonOf(me)).toMatchObject({ ok: true, authMode: "password_d1" });

    const loginRes = await handleApiRequest(
      new Request("https://feedback.example.com/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "a-very-strong-password-123" }),
      }),
      env,
    );
    expect(loginRes.status).toBe(200);
  });
});

describe("Dashboard API cross-origin guard", () => {
  it("rejects a cross-origin mutation and allows a same-origin mutation", async () => {
    await resetDatabase();
    const env = makeDashboardEnv();

    const cross = await handleApiRequest(
      new Request("https://feedback.example.com/api/auth/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example.com",
        },
        body: JSON.stringify({ password: "super-secret-admin-pass" }),
      }),
      env,
    );
    expect(cross.status).toBe(403);
    expect(await jsonOf(cross)).toMatchObject({ ok: false, error: "cross_origin_forbidden" });

    const same = await handleApiRequest(
      new Request("https://feedback.example.com/api/auth/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://feedback.example.com",
        },
        body: JSON.stringify({ password: "super-secret-admin-pass" }),
      }),
      env,
    );
    expect(same.status).toBe(200);
  });
});
