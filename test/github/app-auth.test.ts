import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  clearTokenCache,
  createAppJwt,
  evictInstallationToken,
  GitHubAuthError,
  getInstallationToken,
  type SharedTokenCache,
  type SharedTokenCacheStorage,
} from "../../src/github/app-auth";
import { GITHUB_ACCEPT, GITHUB_API_VERSION, GITHUB_USER_AGENT } from "../../src/github/client";

const PKCS8_HINT = "private key must be PKCS#8, convert with: openssl pkcs8 -topk8 -nocrypt";
const NOW_MS = Date.UTC(2026, 0, 15, 12, 0, 0);
const OWNER = "acme";
const REPO = "widgets";
const INSTALLATION_ID = 42;

let privateKeyPem: string;
let otherPrivateKeyPem: string;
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

  const otherKeyPair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  otherPrivateKeyPem = toPem(
    "PRIVATE KEY",
    (await crypto.subtle.exportKey("pkcs8", otherKeyPair.privateKey)) as ArrayBuffer,
  );
});

beforeEach(async () => {
  clearTokenCache();
  // The shared cache outlives one test. Drop this file's target entry, so
  // each test starts like a new isolate.
  await evictInstallationToken({ appId: "123456", owner: OWNER, repo: REPO });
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

type FakeCache = {
  storage: SharedTokenCacheStorage;
  entries: Map<string, Response>;
  matches: { count: number };
};

// The in-memory fake mirrors the Cache API: a GET key, a Response value, and
// no error on a missing entry.
function fakeCache(): FakeCache {
  const entries = new Map<string, Response>();
  const matches = { count: 0 };
  const cache: SharedTokenCache = {
    match: async (key) => {
      matches.count += 1;
      return entries.get(key)?.clone();
    },
    put: async (key, response) => {
      entries.set(key, response.clone());
    },
    delete: async (key) => entries.delete(key),
  };
  return { storage: { open: async () => cache }, entries, matches };
}

function throwingCache(): SharedTokenCacheStorage {
  const fail = async (): Promise<never> => {
    throw new Error("cache is down");
  };
  return {
    open: async () => ({ match: fail, put: fail, delete: fail }),
  };
}

// A fake whose put waits for release(). It simulates a deferred cache write.
function deferredCache(): Omit<FakeCache, "matches"> & { release: () => void } {
  const entries = new Map<string, Response>();
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const cache: SharedTokenCache = {
    match: async (key) => entries.get(key)?.clone(),
    put: async (key, response) => {
      await gate;
      entries.set(key, response.clone());
    },
    delete: async (key) => entries.delete(key),
  };
  return { storage: { open: async () => cache }, entries, release };
}

function storedResponse(entries: Map<string, Response>): Response {
  const response = [...entries.values()][0];
  if (response === undefined) {
    throw new Error("the cache is empty");
  }
  return response;
}

function storedMaxAge(entries: Map<string, Response>): number | null {
  const header = storedResponse(entries).headers.get("cache-control") ?? "";
  const match = /max-age=(\d+)/.exec(header);
  return match === null ? null : Number(match[1]);
}

function tokenMock(tokens: string[], ttlMs: (index: number) => number) {
  let issued = 0;
  return createFetchMock((url) => {
    if (url.endsWith(`/repos/${OWNER}/${REPO}/installation`)) {
      return jsonResponse(200, { id: INSTALLATION_ID });
    }
    const index = issued;
    issued += 1;
    const token = tokens[index] ?? tokens[tokens.length - 1] ?? "ghs_token";
    return tokenBody(token, NOW_MS + ttlMs(index));
  });
}

describe("shared token cache", () => {
  it("reuses a token that another isolate put in the shared cache", async () => {
    const cache = fakeCache();
    const { fetchImpl, calls } = tokenMock(["ghs_shared_token"], () => 10 * 60_000);

    const opts = {
      appId: "123456",
      privateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      cacheStorage: cache.storage,
    };

    expect(await getInstallationToken({ ...opts, nowMs: NOW_MS })).toBe("ghs_shared_token");
    expect(calls).toHaveLength(2);

    // A new isolate starts with an empty memory map and reads the shared entry.
    clearTokenCache();

    expect(await getInstallationToken({ ...opts, nowMs: NOW_MS + 60_000 })).toBe(
      "ghs_shared_token",
    );
    expect(calls).toHaveLength(2);
    expect(cache.entries.size).toBe(1);
  });

  it("stores an encrypted body under a key that hides the owner and repo", async () => {
    const cache = fakeCache();
    const { fetchImpl } = tokenMock(["ghs_shared_token"], () => 10 * 60_000);

    await getInstallationToken({
      appId: "123456",
      privateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      nowMs: NOW_MS,
      cacheStorage: cache.storage,
    });

    const keys = [...cache.entries.keys()];
    expect(keys).toHaveLength(1);
    const key = keys[0] as string;
    expect(key.startsWith("https://fd-token.invalid/v1/")).toBe(true);
    expect(key.slice("https://fd-token.invalid/v1/".length)).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toContain(OWNER);
    expect(key).not.toContain(REPO);
    expect(key).not.toContain("123456");

    const text = await storedResponse(cache.entries).clone().text();
    expect(text).not.toContain("ghs_");
    const body = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["ct", "iv"]);
    expect(typeof body.iv).toBe("string");
    expect(typeof body.ct).toBe("string");
  });

  it("sets max-age to the seconds above the refresh margin", async () => {
    const cache = fakeCache();
    const { fetchImpl } = tokenMock(["ghs_ttl_token"], () => 10 * 60_000);

    await getInstallationToken({
      appId: "123456",
      privateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      nowMs: NOW_MS,
      cacheStorage: cache.storage,
    });

    // 10 minutes of lifetime minus the 5 minute margin.
    expect(storedMaxAge(cache.entries)).toBe(300);
  });

  it("does not write a token with under 60 seconds after the margin", async () => {
    const cache = fakeCache();
    const { fetchImpl } = tokenMock(["ghs_short_token"], () => 5 * 60_000 + 30_000);

    const token = await getInstallationToken({
      appId: "123456",
      privateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      nowMs: NOW_MS,
      cacheStorage: cache.storage,
    });

    expect(token).toBe("ghs_short_token");
    expect(cache.entries.size).toBe(0);
  });

  it("treats a shared entry inside the refresh margin as a miss", async () => {
    const cache = fakeCache();
    const { fetchImpl, calls } = tokenMock(["ghs_first_token", "ghs_second_token"], (index) =>
      index === 0 ? 10 * 60_000 : 20 * 60_000,
    );

    const opts = {
      appId: "123456",
      privateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      cacheStorage: cache.storage,
    };

    expect(await getInstallationToken({ ...opts, nowMs: NOW_MS })).toBe("ghs_first_token");
    clearTokenCache();

    // One second inside the margin.
    expect(await getInstallationToken({ ...opts, nowMs: NOW_MS + 5 * 60_000 + 1_000 })).toBe(
      "ghs_second_token",
    );
    expect(calls).toHaveLength(4);
    expect(cache.entries.size).toBe(1);
  });

  it("mints again when the stored ciphertext is tampered with", async () => {
    const cache = fakeCache();
    const { fetchImpl, calls } = tokenMock(
      ["ghs_first_token", "ghs_second_token"],
      () => 10 * 60_000,
    );

    const opts = {
      appId: "123456",
      privateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      cacheStorage: cache.storage,
    };

    await getInstallationToken({ ...opts, nowMs: NOW_MS });

    const entry = [...cache.entries.entries()][0] as [string, Response];
    const body = (await entry[1].clone().json()) as { iv: string; ct: string };
    body.ct = `${body.ct[0] === "A" ? "B" : "A"}${body.ct.slice(1)}`;
    cache.entries.set(
      entry[0],
      new Response(JSON.stringify(body), { headers: { "cache-control": "max-age=300" } }),
    );

    clearTokenCache();

    expect(await getInstallationToken({ ...opts, nowMs: NOW_MS + 1_000 })).toBe("ghs_second_token");
    expect(calls).toHaveLength(4);
  });

  it("mints again when another private key wrote the entry", async () => {
    const cache = fakeCache();
    const { fetchImpl, calls } = tokenMock(
      ["ghs_first_token", "ghs_second_token"],
      () => 10 * 60_000,
    );

    await getInstallationToken({
      appId: "123456",
      privateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      nowMs: NOW_MS,
      cacheStorage: cache.storage,
    });

    clearTokenCache();

    const token = await getInstallationToken({
      appId: "123456",
      privateKeyPem: otherPrivateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      nowMs: NOW_MS + 1_000,
      cacheStorage: cache.storage,
    });

    expect(token).toBe("ghs_second_token");
    expect(calls).toHaveLength(4);
  });

  it("mints and returns a token when every cache method throws", async () => {
    const { fetchImpl, calls } = tokenMock(["ghs_first_token"], () => 10 * 60_000);

    const token = await getInstallationToken({
      appId: "123456",
      privateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      nowMs: NOW_MS,
      cacheStorage: throwingCache(),
    });

    expect(token).toBe("ghs_first_token");
    expect(calls).toHaveLength(2);
  });

  it("mints and returns a token when the cache refuses to open", async () => {
    const storage: SharedTokenCacheStorage = {
      open: async () => {
        throw new Error("no cache here");
      },
    };
    const { fetchImpl, calls } = tokenMock(["ghs_first_token"], () => 10 * 60_000);

    const token = await getInstallationToken({
      appId: "123456",
      privateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      nowMs: NOW_MS,
      cacheStorage: storage,
    });

    expect(token).toBe("ghs_first_token");
    expect(calls).toHaveLength(2);
  });

  it("works when the caches global is undefined", async () => {
    const holder = globalThis as { caches?: unknown };
    const saved = holder.caches;
    holder.caches = undefined;
    try {
      const { fetchImpl, calls } = tokenMock(
        ["ghs_first_token", "ghs_second_token"],
        () => 10 * 60_000,
      );
      const opts = { appId: "123456", privateKeyPem, owner: OWNER, repo: REPO, fetchImpl };

      expect(await getInstallationToken({ ...opts, nowMs: NOW_MS })).toBe("ghs_first_token");
      clearTokenCache();
      // No shared cache: a new isolate mints again.
      expect(await getInstallationToken({ ...opts, nowMs: NOW_MS + 1_000 })).toBe(
        "ghs_second_token",
      );
      expect(calls).toHaveLength(4);
    } finally {
      holder.caches = saved;
    }
  });

  it("evicts the memory and the shared entry", async () => {
    const cache = fakeCache();
    const { fetchImpl, calls } = tokenMock(
      ["ghs_first_token", "ghs_second_token"],
      () => 10 * 60_000,
    );

    const opts = {
      appId: "123456",
      privateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      cacheStorage: cache.storage,
    };

    await getInstallationToken({ ...opts, nowMs: NOW_MS });
    await getInstallationToken({ ...opts, nowMs: NOW_MS + 1_000 });
    expect(calls).toHaveLength(2);

    await evictInstallationToken({
      appId: "123456",
      owner: OWNER,
      repo: REPO,
      cacheStorage: cache.storage,
    });
    expect(cache.entries.size).toBe(0);

    expect(await getInstallationToken({ ...opts, nowMs: NOW_MS + 2_000 })).toBe("ghs_second_token");
    expect(calls).toHaveLength(4);
  });

  it("waits for a deferred write before it evicts", async () => {
    const cache = deferredCache();
    const { fetchImpl } = tokenMock(["ghs_first_token"], () => 10 * 60_000);

    await getInstallationToken({
      appId: "123456",
      privateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      nowMs: NOW_MS,
      cacheStorage: cache.storage,
      waitUntil: () => undefined,
    });
    // The deferred put has not landed yet.
    expect(cache.entries.size).toBe(0);

    const evicting = evictInstallationToken({
      appId: "123456",
      owner: OWNER,
      repo: REPO,
      cacheStorage: cache.storage,
    });
    // Let the evict reach the pending write, then let the write land.
    await new Promise((resolve) => setTimeout(resolve, 0));
    cache.release();
    await evicting;

    expect(cache.entries.size).toBe(0);
  });

  it("keeps a shared hit in memory, so the next call skips the cache", async () => {
    const cache = fakeCache();
    const { fetchImpl, calls } = tokenMock(["ghs_shared_token"], () => 10 * 60_000);
    const opts = {
      appId: "123456",
      privateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      cacheStorage: cache.storage,
    };

    await getInstallationToken({ ...opts, nowMs: NOW_MS });
    clearTokenCache();
    expect(await getInstallationToken({ ...opts, nowMs: NOW_MS + 1_000 })).toBe("ghs_shared_token");
    const matchesAfterHit = cache.matches.count;
    expect(await getInstallationToken({ ...opts, nowMs: NOW_MS + 2_000 })).toBe("ghs_shared_token");
    expect(cache.matches.count).toBe(matchesAfterHit);
    expect(calls).toHaveLength(2);
  });

  it("does not decrypt a body copied to the key of another repo", async () => {
    const cache = fakeCache();
    const { fetchImpl } = tokenMock(["ghs_repo_a_token"], () => 10 * 60_000);
    await getInstallationToken({
      appId: "123456",
      privateKeyPem,
      owner: OWNER,
      repo: REPO,
      fetchImpl,
      nowMs: NOW_MS,
      cacheStorage: cache.storage,
    });
    const bodyA = storedResponse(cache.entries);

    const otherRepo = `${REPO}-b`;
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`123456:${OWNER}/${otherRepo}`),
    );
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    cache.entries.set(`https://fd-token.invalid/v1/${hex}`, bodyA.clone());
    clearTokenCache();

    const minted = createFetchMock((url) => {
      if (url.endsWith(`/repos/${OWNER}/${otherRepo}/installation`)) {
        return jsonResponse(200, { id: INSTALLATION_ID });
      }
      return tokenBody("ghs_repo_b_token", NOW_MS + 10 * 60_000);
    });
    expect(
      await getInstallationToken({
        appId: "123456",
        privateKeyPem,
        owner: OWNER,
        repo: otherRepo,
        fetchImpl: minted.fetchImpl,
        nowMs: NOW_MS + 1_000,
        cacheStorage: cache.storage,
      }),
    ).toBe("ghs_repo_b_token");
    expect(minted.calls).toHaveLength(2);
  });

  it("does not fail when the cache throws on evict", async () => {
    await expect(
      evictInstallationToken({
        appId: "123456",
        owner: OWNER,
        repo: REPO,
        cacheStorage: throwingCache(),
      }),
    ).resolves.toBeUndefined();
  });
});
