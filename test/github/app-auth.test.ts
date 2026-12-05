import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  clearTokenCache,
  createAppJwt,
  GitHubAuthError,
  getInstallationToken,
} from "../../src/github/app-auth";
import { GITHUB_ACCEPT, GITHUB_API_VERSION, GITHUB_USER_AGENT } from "../../src/github/client";

const PKCS8_HINT = "private key must be PKCS#8, convert with: openssl pkcs8 -topk8 -nocrypt";
const NOW_MS = Date.UTC(2026, 0, 15, 12, 0, 0);
const OWNER = "acme";
const REPO = "widgets";
const INSTALLATION_ID = 42;

let privateKeyPem: string;
let publicKey: CryptoKey;

function pemBoundary(edge: "BEGIN" | "END", label: string): string {
  return `-----${edge} ${label}-----`;
}

function toPem(label: string, der: ArrayBuffer): string {
  const bytes = new Uint8Array(der);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  const lines = (btoa(binary).match(/.{1,64}/g) ?? []).join("\n");
  return `${pemBoundary("BEGIN", label)}\n${lines}\n${pemBoundary("END", label)}\n`;
}

function base64UrlToBytes(segment: string): Uint8Array {
  const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJsonSegment(segment: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(segment))) as Record<string, unknown>;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

type FetchHandler = (url: string, init: RequestInit | undefined) => Response | Promise<Response>;

function createFetchMock(handler: FetchHandler) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function tokenBody(token: string, expiresAtMs: number): Response {
  return jsonResponse(200, { token, expires_at: new Date(expiresAtMs).toISOString() });
}

beforeAll(async () => {
  const keyPair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;

  const pkcs8 = await crypto.subtle.exportKey("pkcs8", keyPair.privateKey);
  privateKeyPem = toPem("PRIVATE KEY", pkcs8 as ArrayBuffer);
  const spki = (await crypto.subtle.exportKey("spki", keyPair.publicKey)) as ArrayBuffer;
  publicKey = await crypto.subtle.importKey(
    "spki",
    spki,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
});

beforeEach(() => {
  clearTokenCache();
});

describe("createAppJwt", () => {
  it("signs a verifiable RS256 JWT with the expected header and claims", async () => {
    const nowSec = 1_800_000_000;
    const jwt = await createAppJwt("123456", privateKeyPem, nowSec);
    const parts = jwt.split(".");
    expect(parts).toHaveLength(3);

    const [encodedHeader, encodedPayload, encodedSignature] = parts as [string, string, string];
    expect(decodeJsonSegment(encodedHeader)).toEqual({ alg: "RS256", typ: "JWT" });
    expect(decodeJsonSegment(encodedPayload)).toEqual({
      iat: nowSec - 60,
      exp: nowSec + 540,
      iss: "123456",
    });

    const verified = await crypto.subtle.verify(
      { name: "RSASSA-PKCS1-v1_5" },
      publicKey,
      base64UrlToBytes(encodedSignature),
      new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`),
    );
    expect(verified).toBe(true);
  });

  it("rejects a PKCS#1 PEM with a conversion hint", async () => {
    const pkcs1Pem = toPem(
      "RSA PRIVATE KEY",
      new Uint8Array([0x30, 0x03, 0x02, 0x01, 0x00]).buffer,
    );

    await expect(createAppJwt("123456", pkcs1Pem)).rejects.toThrow(PKCS8_HINT);
  });
});

describe("getInstallationToken", () => {
  it("mints a repo-scoped token and sends the required headers", async () => {
    const { fetchImpl, calls } = createFetchMock((url) => {
      if (url.endsWith(`/repos/${OWNER}/${REPO}/installation`)) {
        return jsonResponse(200, { id: INSTALLATION_ID });
      }
      if (url.endsWith(`/app/installations/${INSTALLATION_ID}/access_tokens`)) {
        return tokenBody("ghs_first_token", NOW_MS + 10 * 60_000);
      }
      return jsonResponse(404, { message: "not found" });
    });

    const token = await getInstallationToken({
      appId: "123456",
      privateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      nowMs: NOW_MS,
    });

    expect(token).toBe("ghs_first_token");
    expect(calls).toHaveLength(2);

    const headers = new Headers(calls[0]?.init?.headers);
    expect(headers.get("accept")).toBe(GITHUB_ACCEPT);
    expect(headers.get("x-github-api-version")).toBe(GITHUB_API_VERSION);
    expect(headers.get("user-agent")).toBe(GITHUB_USER_AGENT);
    expect(headers.get("authorization")).toMatch(/^Bearer [^.]+\.[^.]+\.[^.]+$/);

    const tokenInit = calls[1]?.init;
    expect(tokenInit?.method).toBe("POST");
    expect(new Headers(tokenInit?.headers).get("content-type")).toBe("application/json");
    expect(JSON.parse(String(tokenInit?.body))).toEqual({ repositories: [REPO] });
  });

  it("uses the cached token while it is more than five minutes from expiry", async () => {
    const { fetchImpl, calls } = createFetchMock((url) => {
      if (url.endsWith(`/repos/${OWNER}/${REPO}/installation`)) {
        return jsonResponse(200, { id: INSTALLATION_ID });
      }
      return tokenBody("ghs_cached_token", NOW_MS + 10 * 60_000);
    });

    const opts = { appId: "123456", privateKeyPem, owner: OWNER, repo: REPO, fetchImpl };
    expect(await getInstallationToken({ ...opts, nowMs: NOW_MS })).toBe("ghs_cached_token");
    expect(await getInstallationToken({ ...opts, nowMs: NOW_MS + 4 * 60_000 })).toBe(
      "ghs_cached_token",
    );
    expect(calls).toHaveLength(2);
  });

  it("refreshes the token inside the five minute expiry window", async () => {
    let issued = 0;
    const { fetchImpl, calls } = createFetchMock((url) => {
      if (url.endsWith(`/repos/${OWNER}/${REPO}/installation`)) {
        return jsonResponse(200, { id: INSTALLATION_ID });
      }
      issued += 1;
      return issued === 1
        ? tokenBody("ghs_first_token", NOW_MS + 10 * 60_000)
        : tokenBody("ghs_second_token", NOW_MS + 20 * 60_000);
    });

    const opts = { appId: "123456", privateKeyPem, owner: OWNER, repo: REPO, fetchImpl };
    expect(await getInstallationToken({ ...opts, nowMs: NOW_MS })).toBe("ghs_first_token");
    expect(await getInstallationToken({ ...opts, nowMs: NOW_MS + 6 * 60_000 })).toBe(
      "ghs_second_token",
    );
    expect(calls).toHaveLength(4);
  });

  it("throws not_installed on a 404 installation lookup", async () => {
    const { fetchImpl } = createFetchMock(() => jsonResponse(404, { message: "Not Found" }));

    const error = await getInstallationToken({
      appId: "123456",
      privateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      nowMs: NOW_MS,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GitHubAuthError);
    const authError = error as GitHubAuthError;
    expect(authError.code).toBe("not_installed");
    expect(authError.status).toBe(404);
    expect(authError.message).not.toContain("PRIVATE KEY");
    expect(authError.message).not.toContain("Bearer");
  });

  it("throws github_error with the status on a 500 installation lookup", async () => {
    const { fetchImpl } = createFetchMock(() => jsonResponse(500, { message: "boom" }));

    const error = await getInstallationToken({
      appId: "123456",
      privateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      nowMs: NOW_MS,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GitHubAuthError);
    const authError = error as GitHubAuthError;
    expect(authError.code).toBe("github_error");
    expect(authError.status).toBe(500);
    expect(authError.message).not.toContain("PRIVATE KEY");
    expect(authError.message).not.toContain("ghs_");
  });

  it("throws github_error when the token endpoint fails", async () => {
    const { fetchImpl } = createFetchMock((url) => {
      if (url.endsWith(`/repos/${OWNER}/${REPO}/installation`)) {
        return jsonResponse(200, { id: INSTALLATION_ID });
      }
      return jsonResponse(403, { message: "Forbidden" });
    });

    const error = await getInstallationToken({
      appId: "123456",
      privateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      nowMs: NOW_MS,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GitHubAuthError);
    expect((error as GitHubAuthError).code).toBe("github_error");
    expect((error as GitHubAuthError).status).toBe(403);
  });
});
