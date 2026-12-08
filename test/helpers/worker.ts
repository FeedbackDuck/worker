// Shared worker test rig: env, app lookup, GitHub mock, and JSON helpers.

import type { AppEntry, AppLookup } from "../../src/apps";
import type { Env } from "../../src/env";
import { clearTokenCache, evictInstallationToken } from "../../src/github/app-auth";
import { createFetchMock, type FetchCall, generateTestPrivateKeyPem, jsonResponse } from "./github";
import { createR2Mock } from "./r2";

export const URL_BASE = "https://feedback.example.com";
export const FEEDBACK_PATH = "/v2/feedback";
export const UPLOADS_PATH = "/v2/uploads";
export const APP_ID = "my-app";
export const ALLOWED_ORIGIN = "https://app.example.com";
export const INSTALL_KEY = `${APP_ID}:AbCdEfGh0123456789_-`;
export const ISSUE_HTML_URL = "https://github.com/example-org/my-app/issues/7";
export const HEX = "0123456789abcdef0123456789abcdef";

export type LimiterSpy = {
  limit: (options: { key: string }) => Promise<{ success: boolean }>;
  keys: string[];
};

export function createLimiter(result: boolean): LimiterSpy {
  const keys: string[] = [];
  return {
    keys,
    limit: async (options) => {
      keys.push(options.key);
      return { success: result };
    },
  };
}

// The shared token cache lives in the Cache API, which outlives one test.
// Drop memory and the default test target's shared entry before each test, so
// every test starts like a new isolate. The app id and repo match fakeEnv()
// and entry().
export async function clearTokenCacheForTests(): Promise<void> {
  clearTokenCache();
  await evictInstallationToken({
    appId: "123456",
    owner: "example-org",
    repo: "my-app",
  });
}

let privateKeyPem = "";

// One throwaway key per test process. Call it from beforeAll.
export async function loadTestPrivateKey(): Promise<string> {
  if (privateKeyPem === "") {
    privateKeyPem = await generateTestPrivateKeyPem();
  }
  return privateKeyPem;
}

export type FakeEnvOptions = {
  installOk?: boolean;
  appOk?: boolean;
  uploadOk?: boolean;
  shots?: R2Bucket;
};

// A complete worker env. Every value is a test value, never a live one.
// The positional form keeps older tests short.
export function fakeEnv(
  installOk = true,
  appOk = true,
  shots: R2Bucket = createR2Mock().bucket,
  overrides: Partial<Env> = {},
): Env {
  return {
    RL_INSTALL: createLimiter(installOk),
    RL_APP: createLimiter(appOk),
    RL_UPLOAD: createLimiter(true),
    SHOTS: shots,
    MEDIA_BASE_URL: "https://feedback.example.com",
    GITHUB_APP_ID: "123456",
    GITHUB_APP_PRIVATE_KEY: privateKeyPem,
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    R2_BUCKET_NAME: "feedback-duck-screenshots",
    R2_ACCESS_KEY_ID: "test-access-key-id",
    R2_SECRET_ACCESS_KEY: "test-secret-access-key",
    ...overrides,
  };
}

export function entry(overrides: Partial<AppEntry> = {}): AppEntry {
  return { repo: "example-org/my-app", enabled: true, origins: [], ...overrides };
}

export function lookupFor(app: AppEntry | undefined): AppLookup {
  return () => app;
}

export type GithubMockOptions = {
  isPrivate?: boolean;
  installationStatus?: number;
  visibilityStatus?: number;
  issueStatus?: number;
};

export const INSTALLATION_PATH = /^\/repos\/[^/]+\/[^/]+\/installation$/;
export const TOKEN_PATH = /^\/app\/installations\/\d+\/access_tokens$/;
export const REPO_PATH = /^\/repos\/[^/]+\/[^/]+$/;
export const ISSUES_PATH = /^\/repos\/[^/]+\/[^/]+\/issues$/;
export const LABELS_PATH = /^\/repos\/[^/]+\/[^/]+\/issues\/\d+\/labels$/;

export function githubMock(options: GithubMockOptions = {}) {
  return createFetchMock((url, init) => {
    const method = init.method ?? "GET";
    const path = url.pathname;

    if (INSTALLATION_PATH.test(path)) {
      const status = options.installationStatus ?? 200;
      return status === 200
        ? jsonResponse(200, { id: 42 })
        : jsonResponse(status, { message: "not installed" });
    }
    if (TOKEN_PATH.test(path)) {
      return jsonResponse(200, {
        token: "ghs_test",
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      });
    }
    if (LABELS_PATH.test(path)) {
      return jsonResponse(200, []);
    }
    if (method === "POST" && ISSUES_PATH.test(path)) {
      const status = options.issueStatus ?? 201;
      if (status !== 201) {
        return jsonResponse(status, { message: "upstream boom" });
      }
      const parsed = JSON.parse(String(init.body ?? "{}")) as { labels?: string[] };
      return jsonResponse(201, {
        number: 7,
        html_url: ISSUE_HTML_URL,
        labels: parsed.labels ?? [],
      });
    }
    if (method === "GET" && REPO_PATH.test(path)) {
      const status = options.visibilityStatus ?? 200;
      if (status !== 200) {
        return jsonResponse(status, { message: "upstream boom" });
      }
      return jsonResponse(200, { private: options.isPrivate ?? true });
    }
    return jsonResponse(404, { message: "unexpected" });
  });
}

export function defaultGithub() {
  return githubMock().fetchImpl;
}

export async function readJson(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

export function findCall(
  calls: FetchCall[],
  predicate: (call: FetchCall) => boolean,
): FetchCall | undefined {
  return calls.find(predicate);
}

export function issueRequest(mock: ReturnType<typeof createFetchMock>): {
  title?: string;
  body?: string;
  labels?: string[];
} {
  const create = findCall(
    mock.calls,
    (call) => call.method === "POST" && ISSUES_PATH.test(new URL(call.url).pathname),
  );
  return JSON.parse(create?.body ?? "{}") as { title?: string; body?: string; labels?: string[] };
}

export function issueBody(mock: ReturnType<typeof createFetchMock>): string {
  return issueRequest(mock).body ?? "";
}

export function issueTitle(mock: ReturnType<typeof createFetchMock>): string {
  return issueRequest(mock).title ?? "";
}

// TextDecoder limits in tests: build a JSON request body as bytes.
export function jsonRequest(url: string, payload: unknown, init: RequestInit = {}): Request {
  return new Request(url, {
    ...init,
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(init.headers as Record<string, string> | undefined),
    },
    body: JSON.stringify(payload),
  });
}
