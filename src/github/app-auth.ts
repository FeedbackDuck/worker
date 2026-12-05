// GitHub App authentication: RS256 app JWT, repo installation, installation token.
// Secrets never appear in thrown error messages.

import { githubFetch } from "./client";

function pemBoundary(edge: "BEGIN" | "END", label: string): string {
  return `-----${edge} ${label}-----`;
}

const PKCS8_MARKER = pemBoundary("BEGIN", "PRIVATE KEY");
const PKCS8_END_MARKER = pemBoundary("END", "PRIVATE KEY");
const PKCS1_MARKER = pemBoundary("BEGIN", "RSA PRIVATE KEY");
const PKCS8_CONVERT_HINT =
  "private key must be PKCS#8, convert with: openssl pkcs8 -topk8 -nocrypt";

const JWT_IAT_SKEW_SEC = 60;
const JWT_LIFETIME_SEC = 540;
const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;

export type GitHubAuthErrorCode = "not_installed" | "github_error";

export class GitHubAuthError extends Error {
  readonly code: GitHubAuthErrorCode;
  readonly status: number | undefined;

  constructor(code: GitHubAuthErrorCode, message: string, status?: number) {
    super(message);
    this.name = "GitHubAuthError";
    this.code = code;
    this.status = status;
  }
}

type CachedToken = {
  token: string;
  expiresAtMs: number;
};

const tokenCache = new Map<string, CachedToken>();

export function clearTokenCache(): void {
  tokenCache.clear();
}

// Drop one cached token, for example after GitHub rejects it with 401.
export function evictInstallationToken(owner: string, repo: string): void {
  tokenCache.delete(`${owner}/${repo}`);
}

export type GetInstallationTokenOptions = {
  appId: string;
  privateKeyPem: string;
  owner: string;
  repo: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
};

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlEncodeJson(value: unknown): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(JSON.stringify(value)));
}

function pemToPkcs8(pem: string): Uint8Array {
  const trimmed = pem.trim();

  if (trimmed.includes(PKCS1_MARKER)) {
    throw new Error(PKCS8_CONVERT_HINT);
  }

  const start = trimmed.indexOf(PKCS8_MARKER);
  const end = trimmed.indexOf(PKCS8_END_MARKER);
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("private key must be a PKCS#8 PEM block");
  }

  const base64 = trimmed.slice(start + PKCS8_MARKER.length, end).replace(/\s+/g, "");
  if (base64.length === 0) {
    throw new Error("private key PEM is empty");
  }

  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    throw new Error("private key PEM is not valid base64");
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function createAppJwt(
  appId: string,
  privateKeyPem: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): Promise<string> {
  const pkcs8 = pemToPkcs8(privateKeyPem);
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pkcs8,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const iat = nowSec - JWT_IAT_SKEW_SEC;
  const exp = nowSec + JWT_LIFETIME_SEC;

  const encodedHeader = base64UrlEncodeJson({ alg: "RS256", typ: "JWT" });
  const encodedPayload = base64UrlEncodeJson({ iat, exp, iss: appId });
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(signingInput),
  );

  return `${signingInput}.${base64UrlEncodeBytes(new Uint8Array(signature))}`;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function readInstallationId(body: unknown): number | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }
  const id = (body as Record<string, unknown>).id;
  if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) {
    return null;
  }
  return id;
}

function readToken(body: unknown): CachedToken | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }
  const record = body as Record<string, unknown>;
  const token = record.token;
  const expiresAt = record.expires_at;
  if (typeof token !== "string" || token.length === 0) {
    return null;
  }
  if (typeof expiresAt !== "string") {
    return null;
  }
  const expiresAtMs = Date.parse(expiresAt);
  if (!Number.isFinite(expiresAtMs)) {
    return null;
  }
  return { token, expiresAtMs };
}

export async function getInstallationToken(opts: GetInstallationTokenOptions): Promise<string> {
  const { appId, privateKeyPem, owner, repo, fetchImpl = fetch, nowMs = Date.now() } = opts;
  const cacheKey = `${owner}/${repo}`;

  const cached = tokenCache.get(cacheKey);
  if (cached !== undefined && nowMs < cached.expiresAtMs - TOKEN_REFRESH_MARGIN_MS) {
    return cached.token;
  }

  const jwt = await createAppJwt(appId, privateKeyPem, Math.floor(nowMs / 1000));

  const installationResponse = await githubFetch(
    `/repos/${owner}/${repo}/installation`,
    { method: "GET" },
    jwt,
    "Bearer",
    fetchImpl,
  );

  if (installationResponse.status === 404) {
    throw new GitHubAuthError(
      "not_installed",
      `GitHub App is not installed on ${owner}/${repo}`,
      404,
    );
  }
  if (!installationResponse.ok) {
    throw new GitHubAuthError(
      "github_error",
      `GitHub installation lookup failed with status ${installationResponse.status}`,
      installationResponse.status,
    );
  }

  const installationId = readInstallationId(await readJson(installationResponse));
  if (installationId === null) {
    throw new GitHubAuthError(
      "github_error",
      "GitHub installation lookup returned an invalid body",
      installationResponse.status,
    );
  }

  const tokenResponse = await githubFetch(
    `/app/installations/${installationId}/access_tokens`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repositories: [repo] }),
    },
    jwt,
    "Bearer",
    fetchImpl,
  );

  if (!tokenResponse.ok) {
    throw new GitHubAuthError(
      "github_error",
      `GitHub token request failed with status ${tokenResponse.status}`,
      tokenResponse.status,
    );
  }

  const token = readToken(await readJson(tokenResponse));
  if (token === null) {
    throw new GitHubAuthError(
      "github_error",
      "GitHub token request returned an invalid body",
      tokenResponse.status,
    );
  }

  tokenCache.set(cacheKey, token);
  return token.token;
}
