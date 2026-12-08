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

// The Cache API shares work across isolates in one data center. It does
// nothing on workers.dev, in the dashboard editor, and in the playground, so
// every cache call stays optional and every cache error is ignored.
const SHARED_CACHE_NAME = "fd-gh-token";
const SHARED_CACHE_BASE = "https://fd-token.invalid/v1/";
const SHARED_CACHE_MIN_TTL_SEC = 60;
const AES_GCM_IV_BYTES = 12;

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

// The subset of the Cache API that the token cache uses. Tests inject a fake.
export type SharedTokenCache = {
  match(key: string): Promise<Response | undefined>;
  put(key: string, response: Response): Promise<void>;
  delete(key: string): Promise<boolean>;
};

export type SharedTokenCacheStorage = {
  open(name: string): Promise<SharedTokenCache>;
};

export type WaitUntil = (promise: Promise<unknown>) => void;

const tokenCache = new Map<string, CachedToken>();

// Module-scope crypto keys. A new isolate pays for one import of each kind.
// Each entry holds the PEM it came from and is replaced when the PEM changes.
let signingKeyCache: { pem: string; key: Promise<CryptoKey> } | null = null;
let encryptionKeyCache: { pem: string; key: Promise<CryptoKey> } | null = null;

export function clearTokenCache(): void {
  tokenCache.clear();
  signingKeyCache = null;
  encryptionKeyCache = null;
}

export type EvictInstallationTokenOptions = {
  appId: string;
  owner: string;
  repo: string;
  cacheStorage?: SharedTokenCacheStorage | undefined;
};

// Drop one token from memory and from the shared cache, for example after
// GitHub rejects it with 401. The caller awaits this, so the retry reads no
// stale shared entry.
export async function evictInstallationToken(opts: EvictInstallationTokenOptions): Promise<void> {
  tokenCache.delete(memoryKey(opts.owner, opts.repo));

  const entry = await openSharedEntry(opts);
  if (entry === null) {
    return;
  }

  // Let a deferred put from this isolate land first, so the delete removes it.
  const pending = pendingSharedWrites.get(entry.key);
  if (pending !== undefined) {
    await pending.catch(() => undefined);
  }

  // Always await: the 401 retry reads the cache right after this call.
  // A deferred put from another isolate can still land after the delete.
  // The next request then gets one 401 and evicts again (accepted, worker#9).
  await dropSharedEntry(entry);
}

export type GetInstallationTokenOptions = {
  appId: string;
  privateKeyPem: string;
  owner: string;
  repo: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
  waitUntil?: WaitUntil | undefined;
  cacheStorage?: SharedTokenCacheStorage | undefined;
};

function memoryKey(owner: string, repo: string): string {
  return `${owner}/${repo}`;
}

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

function base64ToBytes(value: string): Uint8Array | null {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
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

// One RSA import per PEM. A failed import clears the slot, so a later call retries.
function importSigningKey(privateKeyPem: string): Promise<CryptoKey> {
  if (signingKeyCache !== null && signingKeyCache.pem === privateKeyPem) {
    return signingKeyCache.key;
  }

  const key = (async () => {
    const pkcs8 = pemToPkcs8(privateKeyPem);
    return crypto.subtle.importKey(
      "pkcs8",
      pkcs8,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
  })();

  signingKeyCache = { pem: privateKeyPem, key };
  key.catch(() => {
    if (signingKeyCache !== null && signingKeyCache.key === key) {
      signingKeyCache = null;
    }
  });
  return key;
}

// AES-GCM 256. The key is the SHA-256 of the PEM bytes, so a shared entry only
// decrypts in a Worker that holds the same private key.
function importEncryptionKey(privateKeyPem: string): Promise<CryptoKey> {
  if (encryptionKeyCache !== null && encryptionKeyCache.pem === privateKeyPem) {
    return encryptionKeyCache.key;
  }

  const key = (async () => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(privateKeyPem));
    return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
  })();

  encryptionKeyCache = { pem: privateKeyPem, key };
  key.catch(() => {
    if (encryptionKeyCache !== null && encryptionKeyCache.key === key) {
      encryptionKeyCache = null;
    }
  });
  return key;
}

export async function createAppJwt(
  appId: string,
  privateKeyPem: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): Promise<string> {
  const key = await importSigningKey(privateKeyPem);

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

// A deferred cache write that is still in flight. Evict waits for it, so a
// late put cannot re-insert a token that GitHub just rejected.
const pendingSharedWrites = new Map<string, Promise<unknown>>();

function trackSharedWrite(key: string, write: Promise<unknown>): void {
  pendingSharedWrites.set(key, write);
  write.then(() => {
    if (pendingSharedWrites.get(key) === write) {
      pendingSharedWrites.delete(key);
    }
  });
}

type SharedEntry = {
  cache: SharedTokenCache;
  key: string;
};

type SharedCacheOptions = {
  appId: string;
  owner: string;
  repo: string;
  cacheStorage?: SharedTokenCacheStorage | undefined;
};

function resolveSharedCache(
  override: SharedTokenCacheStorage | undefined,
): SharedTokenCacheStorage | null {
  if (override !== undefined) {
    return override;
  }
  if (typeof caches === "undefined") {
    return null;
  }
  return caches;
}

// The key hides the owner and repo. The hash also binds the AES-GCM data to
// this entry, so a copied body does not decrypt under another key.
async function openSharedEntry(opts: SharedCacheOptions): Promise<SharedEntry | null> {
  const store = resolveSharedCache(opts.cacheStorage);
  if (store === null) {
    return null;
  }

  try {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`${opts.appId}:${opts.owner}/${opts.repo}`),
    );
    const key = `${SHARED_CACHE_BASE}${bytesToHex(new Uint8Array(digest))}`;
    const cache = await store.open(SHARED_CACHE_NAME);
    return { cache, key };
  } catch {
    return null;
  }
}

async function dropSharedEntry(entry: SharedEntry): Promise<void> {
  try {
    await entry.cache.delete(entry.key);
  } catch {
    // Ignore: a stale entry expires on its own.
  }
}

type ReadSharedTokenOptions = SharedCacheOptions & {
  privateKeyPem: string;
  nowMs: number;
};

// A hit returns the token and its real expiry. Any problem is a miss.
async function readSharedToken(opts: ReadSharedTokenOptions): Promise<CachedToken | null> {
  const entry = await openSharedEntry(opts);
  if (entry === null) {
    return null;
  }

  const miss = async (): Promise<null> => {
    await dropSharedEntry(entry);
    return null;
  };

  try {
    const response = await entry.cache.match(entry.key);
    if (response === undefined) {
      return null;
    }

    const body = await readJson(response);
    if (typeof body !== "object" || body === null) {
      return await miss();
    }

    const record = body as Record<string, unknown>;
    const ivText = record.iv;
    const ciphertextText = record.ct;
    if (typeof ivText !== "string" || typeof ciphertextText !== "string") {
      return await miss();
    }

    const iv = base64ToBytes(ivText);
    const ciphertext = base64ToBytes(ciphertextText);
    if (iv === null || ciphertext === null) {
      return await miss();
    }

    const key = await importEncryptionKey(opts.privateKeyPem);
    let plaintext: ArrayBuffer;
    try {
      plaintext = await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv,
          additionalData: new TextEncoder().encode(entry.key),
        },
        key,
        ciphertext,
      );
    } catch {
      return await miss();
    }

    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder().decode(plaintext));
    } catch {
      return await miss();
    }
    if (typeof payload !== "object" || payload === null) {
      return await miss();
    }

    const decoded = payload as Record<string, unknown>;
    const token = decoded.token;
    const expiresAtMs = decoded.expiresAtMs;
    if (typeof token !== "string" || token.length === 0) {
      return await miss();
    }
    if (typeof expiresAtMs !== "number" || !Number.isFinite(expiresAtMs)) {
      return await miss();
    }
    if (opts.nowMs >= expiresAtMs - TOKEN_REFRESH_MARGIN_MS) {
      return await miss();
    }

    return { token, expiresAtMs };
  } catch {
    return null;
  }
}

type WriteSharedTokenOptions = SharedCacheOptions & {
  privateKeyPem: string;
  nowMs: number;
  waitUntil?: WaitUntil | undefined;
};

async function writeSharedToken(opts: WriteSharedTokenOptions, token: CachedToken): Promise<void> {
  const ttlSec = Math.floor((token.expiresAtMs - TOKEN_REFRESH_MARGIN_MS - opts.nowMs) / 1000);
  if (ttlSec < SHARED_CACHE_MIN_TTL_SEC) {
    return;
  }

  const entry = await openSharedEntry(opts);
  if (entry === null) {
    return;
  }

  try {
    const key = await importEncryptionKey(opts.privateKeyPem);
    const iv = crypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
    const plaintext = new TextEncoder().encode(
      JSON.stringify({ token: token.token, expiresAtMs: token.expiresAtMs }),
    );
    const ciphertext = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: new TextEncoder().encode(entry.key),
      },
      key,
      plaintext,
    );

    const response = new Response(
      JSON.stringify({
        iv: bytesToBase64(iv),
        ct: bytesToBase64(new Uint8Array(ciphertext)),
      }),
      {
        headers: {
          "cache-control": `max-age=${ttlSec}`,
          "content-type": "application/json",
        },
      },
    );

    const write = entry.cache.put(entry.key, response).catch(() => undefined);
    trackSharedWrite(entry.key, write);
    if (opts.waitUntil !== undefined) {
      opts.waitUntil(write);
      return;
    }
    await write;
  } catch {
    // The cache is an optimization. A cache error never fails a report.
  }
}

export async function getInstallationToken(opts: GetInstallationTokenOptions): Promise<string> {
  const { appId, privateKeyPem, owner, repo, fetchImpl = fetch, nowMs = Date.now() } = opts;
  const key = memoryKey(owner, repo);

  const cached = tokenCache.get(key);
  if (cached !== undefined && nowMs < cached.expiresAtMs - TOKEN_REFRESH_MARGIN_MS) {
    return cached.token;
  }

  // A token that another isolate minted in this data center. Put it in memory
  // too, so this isolate reads it without a cache call next time.
  const shared = await readSharedToken({
    appId,
    privateKeyPem,
    owner,
    repo,
    nowMs,
    cacheStorage: opts.cacheStorage,
  });
  if (shared !== null) {
    tokenCache.set(key, shared);
    return shared.token;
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

  tokenCache.set(key, token);
  await writeSharedToken(
    {
      appId,
      privateKeyPem,
      owner,
      repo,
      nowMs,
      waitUntil: opts.waitUntil,
      cacheStorage: opts.cacheStorage,
    },
    token,
  );
  return token.token;
}
