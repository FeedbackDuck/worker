import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { handleApiRequest } from "../../src/api/router";
import { runScheduledTasks } from "../../src/delivery/cron";
import { handleFeedback, handleUploads } from "../../src/index";
import { base, validReportId } from "../fixtures";
import { makeDashboardEnv, resetDatabase, testDb } from "../helpers/d1";
import { createFetchMock, jsonResponse } from "../helpers/github";
import { createR2Mock } from "../helpers/r2";
import {
  clearTokenCacheForTests,
  INSTALLATION_PATH,
  ISSUE_HTML_URL,
  ISSUES_PATH,
  loadTestPrivateKey,
  REPO_PATH,
  TOKEN_PATH,
} from "../helpers/worker";

let privateKeyPem = "";

beforeAll(async () => {
  privateKeyPem = await loadTestPrivateKey();
});

beforeEach(async () => {
  await resetDatabase();
  await clearTokenCacheForTests();
});

async function seedAppWithGithubChannel(
  db: D1Database,
  options: { repo: string; filterTypes?: string[] } = { repo: "owner/repo" },
) {
  const now = "2026-12-14T00:00:00.000Z";
  await db.batch([
    db
      .prepare(
        "INSERT INTO apps (id, name, enabled, origins_json, created_at, updated_at) VALUES ('my-app-ios', 'My App iOS', 1, '[\"https://app.example.com\"]', ?, ?)",
      )
      .bind(now, now),
    db
      .prepare(
        "INSERT INTO connections (id, kind, name, config_json, is_env_default, created_at, updated_at) VALUES ('env-default-github', 'github', 'GitHub Default', '{}', 1, ?, ?)",
      )
      .bind(now, now),
    db
      .prepare(
        "INSERT INTO app_channels (id, app_id, connection_id, name, enabled, target_json, filter_types_json, created_at, updated_at) VALUES ('ch-gh-1', 'my-app-ios', 'env-default-github', 'GitHub Main', 1, ?, ?, ?, ?)",
      )
      .bind(
        JSON.stringify({ repo: options.repo }),
        JSON.stringify(options.filterTypes ?? ["bug", "idea", "other"]),
        now,
        now,
      ),
  ]);
}

describe("Phase 2: D1 ingest, channel outbox, GitHub adapter, Cron retry, and manual push", () => {
  it("stores reports in D1 with 0 channels (Dashboard-only mode) and is idempotent on retry", async () => {
    const db = testDb();
    const now = "2026-12-14T00:00:00.000Z";
    await db
      .prepare(
        "INSERT INTO apps (id, name, enabled, origins_json, created_at, updated_at) VALUES ('my-app-ios', 'My App', 1, '[]', ?, ?)",
      )
      .bind(now, now)
      .run();

    const env = makeDashboardEnv({
      SHOTS: createR2Mock().bucket,
      GITHUB_APP_PRIVATE_KEY: privateKeyPem,
    });

    const req = () =>
      new Request("https://feedback.example.com/v2/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(base()),
      });

    const res1 = await handleFeedback(req(), env);
    expect(res1.status).toBe(201);
    const res2 = await handleFeedback(req(), env);
    expect(res2.status).toBe(201);

    const [reportsCount, deliveriesCount] = await db.batch([
      db.prepare("SELECT COUNT(*) AS count FROM reports"),
      db.prepare("SELECT COUNT(*) AS count FROM report_deliveries"),
    ]);
    expect((reportsCount?.results[0] as { count: number } | undefined)?.count).toBe(1);
    expect((deliveriesCount?.results[0] as { count: number } | undefined)?.count).toBe(0);
  });

  it("delivers to public GitHub repo with PII stripped while keeping D1 inbox private", async () => {
    const db = testDb();
    await seedAppWithGithubChannel(db, { repo: "owner/repo" });

    const { fetchImpl, calls } = createFetchMock((url, init) => {
      const method = init.method ?? "GET";
      if (method === "GET" && INSTALLATION_PATH.test(url.pathname)) {
        return jsonResponse(200, { id: 99 });
      }
      if (method === "POST" && TOKEN_PATH.test(url.pathname)) {
        return jsonResponse(201, { token: "ghs_pub", expires_at: "2099-01-01T00:00:00Z" });
      }
      if (method === "GET" && REPO_PATH.test(url.pathname)) {
        return jsonResponse(200, { private: false });
      }
      if (method === "POST" && ISSUES_PATH.test(url.pathname)) {
        return jsonResponse(201, { number: 42, html_url: ISSUE_HTML_URL });
      }
      return jsonResponse(404, { message: "unexpected" });
    });

    const env = makeDashboardEnv({
      SHOTS: createR2Mock().bucket,
      GITHUB_APP_ID: "42",
      GITHUB_APP_PRIVATE_KEY: privateKeyPem,
    });

    const res = await handleFeedback(
      new Request("https://feedback.example.com/v2/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(base()),
      }),
      env,
      undefined,
      fetchImpl,
    );
    expect(res.status).toBe(201);

    const issueCall = calls.find(
      (c) => c.method === "POST" && ISSUES_PATH.test(new URL(c.url).pathname),
    );
    expect(issueCall).toBeDefined();
    const issuePayload = JSON.parse(issueCall?.body ?? "{}") as { body: string };
    expect(issuePayload.body).not.toContain("user@example.com");

    const stored = await db
      .prepare("SELECT email FROM reports WHERE id = ?")
      .bind(validReportId)
      .first<{ email: string | null }>();
    expect(stored?.email).toBe("user@example.com");

    const deliv = await db
      .prepare(
        "SELECT status, external_id, external_url FROM report_deliveries WHERE report_id = ?",
      )
      .bind(validReportId)
      .first<{ status: string; external_id: string; external_url: string }>();
    expect(deliv).toEqual({
      status: "delivered",
      external_id: "#42",
      external_url: ISSUE_HTML_URL,
    });
  });

  it("queues retry_pending on 503 failure, recovers via Cron, and supports manual push + retention purge", async () => {
    const db = testDb();
    await seedAppWithGithubChannel(db, { repo: "owner/repo" });

    let shouldFail = true;
    const { fetchImpl } = createFetchMock((url, init) => {
      const method = init.method ?? "GET";
      if (method === "GET" && INSTALLATION_PATH.test(url.pathname)) {
        return jsonResponse(200, { id: 99 });
      }
      if (method === "POST" && TOKEN_PATH.test(url.pathname)) {
        return jsonResponse(201, { token: "ghs_retry", expires_at: "2099-01-01T00:00:00Z" });
      }
      if (method === "GET" && REPO_PATH.test(url.pathname)) {
        return jsonResponse(200, { private: true });
      }
      if (method === "POST" && ISSUES_PATH.test(url.pathname)) {
        return shouldFail
          ? jsonResponse(503, { message: "service unavailable" })
          : jsonResponse(201, { number: 77, html_url: ISSUE_HTML_URL });
      }
      return jsonResponse(404, { message: "unexpected" });
    });

    const env = makeDashboardEnv({
      SHOTS: createR2Mock().bucket,
      GITHUB_APP_ID: "42",
      GITHUB_APP_PRIVATE_KEY: privateKeyPem,
    });

    const res = await handleFeedback(
      new Request("https://feedback.example.com/v2/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(base()),
      }),
      env,
      undefined,
      fetchImpl,
    );
    expect(res.status).toBe(201);

    const pending = await db
      .prepare(
        "SELECT id, status, attempt_count, next_retry_at FROM report_deliveries WHERE report_id = ?",
      )
      .bind(validReportId)
      .first<{ id: string; status: string; attempt_count: number; next_retry_at: string | null }>();
    expect(pending?.status).toBe("retry_pending");
    expect(pending?.attempt_count).toBe(1);
    expect(pending?.next_retry_at).not.toBeNull();

    shouldFail = false;
    const cronRes = await runScheduledTasks(env, fetchImpl, Date.now() + 120_000);
    expect(cronRes.retried).toBe(1);
    expect(cronRes.succeeded).toBe(1);

    const recovered = await db
      .prepare("SELECT status, external_id FROM report_deliveries WHERE id = ?")
      .bind(pending?.id ?? "")
      .first<{ status: string; external_id: string }>();
    expect(recovered).toEqual({ status: "delivered", external_id: "#77" });

    const login = await handleApiRequest(
      new Request("https://feedback.example.com/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: env.DASHBOARD_PASSWORD }),
      }),
      env,
    );
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const push = (channelId: string) =>
      handleApiRequest(
        new Request(`https://feedback.example.com/api/reports/${validReportId}/deliver`, {
          method: "POST",
          headers: { cookie, "content-type": "application/json" },
          body: JSON.stringify({ channelId }),
        }),
        env,
        { fetchImpl },
      );
    // The report already has an issue there.
    expect((await push("ch-gh-1")).status).toBe(409);
    // A channel that the owner adds after the report arrived.
    await db
      .prepare(
        `INSERT INTO app_channels (id, app_id, connection_id, name, target_json, created_at, updated_at)
         SELECT 'ch-gh-2', app_id, connection_id, 'Second', target_json, created_at, updated_at
         FROM app_channels WHERE id = 'ch-gh-1'`,
      )
      .run();
    const pushRes = await push("ch-gh-2");
    expect(pushRes.status).toBe(200);
    expect(await pushRes.json()).toMatchObject({
      ok: true,
      delivery: { status: "delivered", externalUrl: ISSUE_HTML_URL },
    });

    await db
      .prepare(
        "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('retention_days', '30', ?)",
      )
      .bind("2026-12-14T00:00:00.000Z")
      .run();
    const purgeRes = await runScheduledTasks(env, fetchImpl, Date.now() + 40 * 86_400_000);
    expect(purgeRes.purgedReports).toBe(1);
  });

  it("issues presigned uploads for D1-registered apps via POST /v2/uploads", async () => {
    const db = testDb();
    await seedAppWithGithubChannel(db, { repo: "owner/repo" });

    const env = makeDashboardEnv({
      SHOTS: createR2Mock().bucket,
      R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      R2_ACCESS_KEY_ID: "key123",
      R2_SECRET_ACCESS_KEY: "sec456",
    });

    const res = await handleUploads(
      new Request("https://feedback.example.com/v2/uploads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          v: 2,
          appId: "my-app-ios",
          reportId: validReportId,
          installId: "AbCdEfGh0123456789_-",
          files: [{ kind: "screenshot", size: 1024, type: "image/jpeg" }],
        }),
      }),
      env,
    );
    expect(res.status).toBe(201);
    const data = (await res.json()) as { uploads: { kind: string; method: string }[] };
    expect(data.uploads).toHaveLength(1);
    expect(data.uploads[0]?.kind).toBe("screenshot");
  });
});
