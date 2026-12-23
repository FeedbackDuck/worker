import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runDueRetries } from "../../src/delivery/cron";
import { executeDelivery } from "../../src/delivery/dispatch";
import type { Env } from "../../src/env";
import { handleGitHubWebhook } from "../../src/github/webhook";
import { handleFeedback } from "../../src/index";
import { base } from "../fixtures";
import { type ApiCall, signIn } from "../helpers/api";
import { makeDashboardEnv, resetDatabase, testDb } from "../helpers/d1";
import { createFetchMock, jsonResponse } from "../helpers/github";
import { createR2Mock } from "../helpers/r2";
import {
  clearTokenCacheForTests,
  INSTALLATION_PATH,
  ISSUES_PATH,
  loadTestPrivateKey,
  REPO_PATH,
  TOKEN_PATH,
} from "../helpers/worker";

const NOW = "2026-12-14T00:00:00.000Z";
const WEBHOOK_SECRET = "hook-secret";
let privateKeyPem = "";
let env: Env;
let api: ApiCall;
let github: ReturnType<typeof createFetchMock>;
let githubDown = false;
let nextIssue = 40;

beforeAll(async () => {
  privateKeyPem = await loadTestPrivateKey();
});

beforeEach(async () => {
  const db = await resetDatabase();
  await clearTokenCacheForTests();
  githubDown = false;
  nextIssue = 40;
  github = createFetchMock((url, init) => {
    const method = init.method ?? "GET";
    if (method === "GET" && INSTALLATION_PATH.test(url.pathname)) {
      return jsonResponse(200, { id: 99 });
    }
    if (method === "POST" && TOKEN_PATH.test(url.pathname)) {
      return jsonResponse(201, { token: "ghs_x", expires_at: "2099-01-01T00:00:00Z" });
    }
    if (method === "GET" && REPO_PATH.test(url.pathname)) {
      return jsonResponse(200, { private: true });
    }
    if (method === "POST" && url.pathname.endsWith("/comments")) {
      return jsonResponse(201, { id: 1 });
    }
    if (method === "POST" && ISSUES_PATH.test(url.pathname)) {
      if (githubDown) return jsonResponse(502, {});
      nextIssue += 1;
      return jsonResponse(201, {
        number: nextIssue,
        html_url: `https://github.com/owner/repo/issues/${nextIssue}`,
        labels: [],
      });
    }
    return jsonResponse(404, {});
  });
  env = makeDashboardEnv({
    SHOTS: createR2Mock().bucket,
    GITHUB_APP_ID: "42",
    GITHUB_APP_PRIVATE_KEY: privateKeyPem,
    GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET,
  });
  await db.batch([
    db
      .prepare(
        "INSERT INTO connections (id, kind, name, config_json, is_env_default, created_at, updated_at) VALUES ('gh', 'github', 'GitHub', '{}', 1, ?, ?)",
      )
      .bind(NOW, NOW),
    ...["my-app-ios", "my-app-android", "other-app"].map((id) =>
      db
        .prepare("INSERT INTO apps (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)")
        .bind(id, id, NOW, NOW),
    ),
    ...["my-app-ios", "my-app-android"].map((id) =>
      db
        .prepare(
          "INSERT INTO app_channels (id, app_id, connection_id, name, target_json, created_at, updated_at) VALUES (?, ?, 'gh', 'Issues', '{\"repo\":\"owner/repo\"}', ?, ?)",
        )
        .bind(`ch-${id}`, id, NOW, NOW),
    ),
  ]);
  api = await signIn(env, github.fetchImpl);
});

let sequence = 0;
async function report(overrides: Record<string, unknown> = {}): Promise<string> {
  sequence += 1;
  const reportId = `00000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`;
  const response = await handleFeedback(
    new Request("https://feedback.example.com/v2/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...base(), appId: "my-app-ios", reportId, ...overrides }),
    }),
    env,
    undefined,
    github.fetchImpl,
  );
  expect(response.status).toBe(201);
  return reportId;
}

const issueCalls = () =>
  github.calls.filter((c) => c.method === "POST" && ISSUES_PATH.test(new URL(c.url).pathname));
const commentCalls = () => github.calls.filter((c) => c.url.endsWith("/comments"));

type Detail = {
  report: {
    number: number;
    status: string;
    duplicateOf: string | null;
    duplicateCount: number;
    deliverySummary: { state: string; externalId: string | null };
  };
  deliveries: { id: string; status: string; lastError: string | null }[];
  events: { kind: string; actor: string; data: Record<string, unknown> }[];
  duplicates: { number: number }[];
  original: { number: number } | null;
};
const detail = async (id: string) => (await api<Detail>(`/api/reports/${id}`)).data;

describe("routing on ingest", () => {
  it("sends as before when no rule exists", async () => {
    const id = await report();
    expect((await detail(id)).report.deliverySummary).toMatchObject({
      state: "sent",
      externalId: "#41",
    });
  });

  it("runs product rules before app rules, and holds until approval", async () => {
    const product = await api<{ product: { id: string } }>("/api/products", "POST", {
      name: "My App",
      appIds: ["my-app-ios", "my-app-android"],
    });
    expect(product.data.product.id).toBe("my-app");
    await api("/api/rules", "POST", {
      appId: "my-app-ios",
      name: "Everything goes out",
      conditions: [],
      action: "send",
    });
    await api("/api/rules", "POST", {
      productId: "my-app",
      name: "Ideas wait",
      conditions: [{ field: "type", op: "is", value: "idea" }],
      action: "hold",
    });

    const id = await report({ type: "idea" });
    let current = await detail(id);
    expect(current.report.deliverySummary.state).toBe("held");
    expect(current.events[0]).toMatchObject({ kind: "routed", data: { ruleName: "Ideas wait" } });
    expect(issueCalls()).toHaveLength(0);

    expect((await api(`/api/reports/${id}/send`, "POST")).status).toBe(200);
    current = await detail(id);
    expect(current.report).toMatchObject({
      status: "triaged",
      deliverySummary: { state: "sent", externalId: "#41" },
    });
    expect((await api(`/api/reports/${id}/send`, "POST")).status).toBe(409);
    expect(issueCalls()).toHaveLength(1);
  });

  it("marks spam without a send and keeps unmatched reports in the inbox", async () => {
    await api("/api/apps/my-app-ios", "PATCH", { defaultAction: "inbox" });
    await api("/api/rules", "POST", {
      appId: "my-app-ios",
      name: "Robots",
      conditions: [{ field: "message", op: "contains", value: "robot" }],
      action: "spam",
    });
    const spam = await report({ message: "I am a robot" });
    const plain = await report({ message: "Real problem" });
    expect((await detail(spam)).report.status).toBe("spam");
    expect((await detail(plain)).report).toMatchObject({
      status: "new",
      deliverySummary: { state: "inbox" },
    });
    expect(issueCalls()).toHaveLength(0);

    // The owner can still send an inbox report.
    expect((await api(`/api/reports/${plain}/send`, "POST")).status).toBe(200);
    expect((await detail(plain)).report.deliverySummary.state).toBe("sent");
  });

  it("validates destinations and shows matches of past reports", async () => {
    await report({ type: "bug" });
    await report({ type: "idea" });
    const foreign = await api("/api/rules", "POST", {
      appId: "my-app-ios",
      name: "Wrong app",
      conditions: [],
      action: "send",
      channelIds: ["ch-my-app-android"],
    });
    expect(foreign.status).toBe(400);

    const created = await api<{ rule: { id: string } }>("/api/rules", "POST", {
      appId: "my-app-ios",
      name: "Bugs",
      conditions: [{ field: "type", op: "is", value: "bug" }],
      action: "send",
      channelIds: ["ch-my-app-ios"],
    });
    const routing = await api<{
      preview: { sampleSize: number; byRule: Record<string, number>; unmatched: number };
    }>("/api/routing?appId=my-app-ios");
    expect(routing.data.preview).toEqual({
      sampleSize: 2,
      byRule: { [created.data.rule.id]: 1 },
      unmatched: 1,
    });
    const preview = await api("/api/routing/preview", "POST", {
      appId: "my-app-ios",
      conditions: [{ field: "type", op: "is", value: "idea" }],
    });
    expect(preview.data).toMatchObject({ matched: 1, sampleSize: 2 });
  });

  it("reorders, switches, and deletes rules", async () => {
    const make = async (name: string) =>
      (
        await api<{ rule: { id: string } }>("/api/rules", "POST", {
          appId: "my-app-ios",
          name,
          conditions: [],
          action: "inbox",
        })
      ).data.rule.id;
    const [a, b] = [await make("A"), await make("B")];
    const order = async () =>
      (
        await api<{ rules: { id: string; enabled: boolean }[] }>("/api/routing?appId=my-app-ios")
      ).data.rules.map((r) => r.id);
    expect(await order()).toEqual([a, b]);
    expect(
      (await api("/api/rules/order", "PUT", { appId: "my-app-ios", ids: [b, a] })).status,
    ).toBe(200);
    expect(await order()).toEqual([b, a]);
    expect((await api("/api/rules/order", "PUT", { appId: "my-app-ios", ids: [b] })).status).toBe(
      409,
    );
    expect((await api(`/api/rules/${a}`, "PATCH", { enabled: false })).data).toMatchObject({
      rule: { enabled: false },
    });
    expect((await api(`/api/rules/${b}`, "DELETE")).status).toBe(200);
    expect(await order()).toEqual([a]);
  });
});

describe("deliveries", () => {
  it("lists failures and retries them all without a cron", async () => {
    githubDown = true;
    const id = await report();
    expect((await detail(id)).report.deliverySummary.state).toBe("failed");
    const failed = await api<{ deliveries: { reportNumber: number }[] }>(
      "/api/deliveries?state=failed",
    );
    expect(failed.data.deliveries).toHaveLength(1);

    githubDown = false;
    expect((await api("/api/deliveries/retry-failed", "POST")).data).toMatchObject({ queued: 1 });
    expect((await detail(id)).report.deliverySummary.state).toBe("sent");
  });

  it("creates one issue when two requests plan the same send", async () => {
    // The SDK repeats a report before the first answer arrives.
    const reportId = "00000000-0000-4000-9000-000000000001";
    await Promise.all([report({ reportId }), report({ reportId })]);
    expect((await detail(reportId)).deliveries).toHaveLength(1);
    expect(issueCalls()).toHaveLength(1);

    // Two tabs approve one inbox report.
    await api("/api/apps/my-app-ios", "PATCH", { defaultAction: "inbox" });
    const id = await report();
    await Promise.all([
      api(`/api/reports/${id}/send`, "POST"),
      api(`/api/reports/${id}/send`, "POST"),
    ]);
    expect((await detail(id)).deliveries).toHaveLength(1);
    expect((await detail(id)).events.filter((e) => e.kind === "approved")).toHaveLength(1);
    expect(issueCalls()).toHaveLength(2);

    // Two tabs pick the same destination by hand.
    const manual = await report();
    const picks = await Promise.all(
      [1, 2].map(() =>
        api(`/api/reports/${manual}/deliver`, "POST", { channelId: "ch-my-app-ios" }),
      ),
    );
    expect(picks.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(issueCalls()).toHaveLength(3);
  });

  it("shows a queued send as sending, not as failed", async () => {
    githubDown = true;
    const id = await report();
    const set = (attempts: number, updatedAt: string) =>
      testDb()
        .prepare(
          "UPDATE report_deliveries SET status = 'retry_pending', attempt_count = ?, updated_at = ?",
        )
        .bind(attempts, updatedAt)
        .run();
    const now = new Date().toISOString();
    const state = async () => ({
      list: (await detail(id)).report.deliverySummary.state,
      failed: (await api<{ deliveries: unknown[] }>("/api/deliveries?state=failed")).data.deliveries
        .length,
    });
    await set(0, now);
    expect(await state()).toEqual({ list: "sending", failed: 0 });
    await set(1, now);
    expect(await state()).toEqual({ list: "failed", failed: 1 });
    await set(0, "2026-12-01T00:00:00.000Z");
    expect(await state()).toEqual({ list: "failed", failed: 1 });
  });

  it("does not send spam or linked duplicates", async () => {
    await api("/api/apps/my-app-ios", "PATCH", { defaultAction: "inbox" });
    const [original, spam, repeat] = [await report(), await report(), await report()];
    await api(`/api/reports/${spam}`, "PATCH", { status: "spam" });
    await api(`/api/reports/${repeat}/link`, "POST", { target: original });
    const bulk = (ids: string[]) => api("/api/reports/bulk", "POST", { ids, action: "send" });
    expect((await bulk([spam, repeat])).data).toMatchObject({ queued: 0, skipped: 2 });
    expect(issueCalls()).toHaveLength(0);
    // A report that is already sent does not go out again, and the answer says so.
    expect((await bulk([original])).data).toMatchObject({ queued: 1, unchanged: 0 });
    expect((await bulk([original, spam])).data).toMatchObject({
      queued: 0,
      skipped: 1,
      unchanged: 1,
    });
    expect(issueCalls()).toHaveLength(1);
  });

  it("leaves a send without an answer to the owner", async () => {
    const id = await report();
    const deliveryId = (await detail(id)).deliveries[0]?.id ?? "";
    const before = issueCalls().length;
    const old = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    for (const [status, error] of [
      ["delivering", null],
      ["failed", "adapter_crashed"],
    ]) {
      await testDb()
        .prepare(
          "UPDATE report_deliveries SET status = ?, last_error = ?, updated_at = ? WHERE id = ?",
        )
        .bind(status, error, old, deliveryId)
        .run();
      expect((await detail(id)).report.deliverySummary.state).toBe("failed");
      expect(await runDueRetries(env, github.fetchImpl)).toEqual({ retried: 0, succeeded: 0 });
      expect((await api("/api/deliveries/retry-failed", "POST")).data).toMatchObject({
        queued: 0,
        needsCheck: 1,
      });
      expect(issueCalls().length).toBe(before);
    }
    // A link and an unlink keep the unknown result.
    const original = await report();
    await api(`/api/reports/${id}/link`, "POST", { target: original });
    await api(`/api/reports/${id}/unlink`, "POST");
    expect((await api(`/api/reports/${id}/send`, "POST")).status).toBe(409);
    expect(issueCalls().length).toBe(before + 1);

    expect((await api(`/api/deliveries/${deliveryId}/retry`, "POST")).status).toBe(200);
    expect((await detail(id)).report.deliverySummary.state).toBe("sent");
    expect(issueCalls().length).toBe(before + 2);
  });

  it("retries due rows and never creates two issues from two callers", async () => {
    githubDown = true;
    const id = await report();
    githubDown = false;
    const before = issueCalls().length;
    const deliveryId = (await detail(id)).deliveries[0]?.id ?? "";
    const results = await Promise.all([
      executeDelivery(testDb(), deliveryId, env, github.fetchImpl),
      executeDelivery(testDb(), deliveryId, env, github.fetchImpl),
    ]);
    expect(results.filter((r) => r.ok && r.externalUrl !== undefined)).toHaveLength(1);
    expect(issueCalls().length - before).toBe(1);

    githubDown = true;
    await report();
    githubDown = false;
    expect(await runDueRetries(env, github.fetchImpl, Date.now() + 120_000)).toEqual({
      retried: 1,
      succeeded: 1,
    });
  });

  it("shows a clear failure when the GitHub App is not set up", async () => {
    delete env.GITHUB_APP_ID;
    delete env.GITHUB_APP_PRIVATE_KEY;
    const id = await report();
    expect((await detail(id)).deliveries[0]).toMatchObject({
      status: "failed",
      lastError: "github_auth_not_configured",
    });
    const test = await api("/api/channels/ch-my-app-ios/test", "POST");
    expect(test).toMatchObject({ status: 200, data: { ok: false } });
  });

  it("sends many held reports with one bulk action", async () => {
    await api("/api/apps/my-app-ios", "PATCH", { defaultAction: "hold" });
    const ids = [await report(), await report(), await report()];
    const bulk = await api("/api/reports/bulk", "POST", { ids, action: "send" });
    expect(bulk.data).toMatchObject({ queued: 3, noDestination: 0 });
    expect(issueCalls()).toHaveLength(3);
  });
});

describe("report list, numbers, and safe delete", () => {
  it("filters by state, product, media, and delivery, and counts both tabs", async () => {
    await api("/api/products", "POST", { name: "My App", appIds: ["my-app-ios"] });
    const first = await report();
    await report({ appId: "other-app" });
    await api(`/api/reports/${first}`, "PATCH", { status: "resolved" });
    const list = async (query: string) =>
      (
        await api<{ reports: { number: number }[]; counts: { open: number; closed: number } }>(
          `/api/reports?${query}`,
        )
      ).data;
    expect((await list("is=open")).counts).toEqual({ open: 1, closed: 1 });
    expect((await list("is=closed&productId=my-app")).reports.map((r) => r.number)).toEqual([1]);
    expect((await list("sent=inbox")).reports.map((r) => r.number)).toEqual([2]);
    expect((await list("sent=sent")).reports.map((r) => r.number)).toEqual([1]);
    expect((await list("has=video")).reports).toEqual([]);
    expect((await api("/api/reports?has=__proto__")).status).toBe(400);
  });

  it("opens a report by number and never reuses a number", async () => {
    const first = await report();
    expect((await api<Detail>("/api/reports/1")).data.report.number).toBe(1);
    await api(`/api/reports/${first}`, "DELETE");
    const second = await report();
    expect((await detail(second)).report.number).toBe(2);
  });

  it("asks for the app ID before it deletes an app with reports", async () => {
    await report();
    const refused = await api("/api/apps/my-app-ios", "DELETE");
    expect(refused).toMatchObject({
      status: 409,
      data: { error: "confirm_required", reportCount: 1 },
    });
    expect((await api("/api/apps/my-app-ios?confirm=other-app", "DELETE")).status).toBe(409);
    expect((await api("/api/apps/my-app-ios?confirm=my-app-ios", "DELETE")).status).toBe(200);
    expect((await api("/api/apps/other-app", "DELETE")).status).toBe(200);
  });

  it("keeps v5 reports, deliveries, and routing after the migration", async () => {
    const db = await resetDatabase(testDb(), {
      beforeConsole: async (old) => {
        await old.batch([
          old
            .prepare("INSERT INTO apps (id, name, created_at, updated_at) VALUES ('a', 'A', ?, ?)")
            .bind(NOW, NOW),
          ...["r2", "r1"].map((id, index) =>
            old
              .prepare(
                "INSERT INTO reports (id, app_id, type, title, message, platform, created_at, updated_at) VALUES (?, 'a', 'bug', ?, 'm', 'ios', ?, ?)",
              )
              .bind(id, id, `2026-12-1${index}T00:00:00.000Z`, NOW),
          ),
          old
            .prepare(
              "INSERT INTO report_deliveries (id, report_id, channel_kind, channel_name, status, external_id, created_at, updated_at) VALUES ('d1', 'r1', 'github', 'GH', 'delivered', '#7', ?, ?)",
            )
            .bind(NOW, NOW),
        ]);
      },
    });
    const rows = await db.prepare("SELECT id, number FROM reports ORDER BY number").all();
    expect(rows.results).toEqual([
      { id: "r2", number: 1 },
      { id: "r1", number: 2 },
    ]);
    expect(await db.prepare("SELECT id, external_id FROM report_deliveries").first()).toEqual({
      id: "d1",
      external_id: "#7",
    });
    expect(await db.prepare("SELECT default_action FROM apps").first()).toEqual({
      default_action: "send",
    });
  });
});

describe("linked duplicates", () => {
  it("finds similar reports, links one, and comments without private data", async () => {
    await api("/api/products", "POST", {
      name: "My App",
      appIds: ["my-app-ios", "my-app-android"],
    });
    const original = await report({ title: "Upload stalls at 99% on large folders" });
    await api("/api/apps/my-app-android", "PATCH", { defaultAction: "hold" });
    const repeat = await report({
      appId: "my-app-android",
      title: "Progress stays at 99 percent",
      message: "The upload never ends. My secret folder is large.",
    });
    const similar = await api<{ similar: { number: number }[] }>(
      `/api/reports/${original}/similar`,
    );
    expect(similar.data.similar.map((r) => r.number)).toEqual([2]);

    const linked = await api(`/api/reports/${repeat}/link`, "POST", { target: 1 });
    expect(linked.data).toMatchObject({ originalNumber: 1, commented: true });
    const comment = commentCalls()[0]?.body ?? "";
    expect(comment).toContain("**2**");
    expect(comment).not.toContain("secret");
    expect(comment).not.toContain("user@example.com");

    const after = await detail(repeat);
    expect(after.report.status).toBe("archived");
    expect(after.original?.number).toBe(1);
    expect(after.deliveries[0]).toMatchObject({ status: "skipped", lastError: "linked_duplicate" });
    expect((await detail(original)).duplicates.map((r) => r.number)).toEqual([2]);

    expect((await api(`/api/reports/${original}/link`, "POST", { target: 2 })).status).toBe(409);
    expect((await api(`/api/reports/${repeat}/unlink`, "POST")).status).toBe(200);
    expect((await detail(repeat)).report).toMatchObject({ status: "triaged", duplicateOf: null });
    expect((await api(`/api/reports/${repeat}/send`, "POST")).status).toBe(200);
  });

  it("refuses a link between two products", async () => {
    const a = await report();
    const b = await report({ appId: "other-app" });
    expect((await api(`/api/reports/${a}/link`, "POST", { target: b })).data).toMatchObject({
      error: "different_product",
    });
  });
});

describe("GitHub webhook", () => {
  async function send(payload: unknown, options: { secret?: string; event?: string } = {}) {
    const body = JSON.stringify(payload);
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(options.secret ?? WEBHOOK_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const mac = new Uint8Array(
      await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)),
    );
    const hex = [...mac].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    return handleGitHubWebhook(
      new Request("https://feedback.example.com/v2/github/webhook", {
        method: "POST",
        headers: {
          "x-github-event": options.event ?? "issues",
          "x-hub-signature-256": `sha256=${hex}`,
        },
        body,
      }),
      env,
    );
  }
  const issue = (action: string, reason: string | null = null) => ({
    action,
    issue: { html_url: "https://github.com/owner/repo/issues/41", state_reason: reason },
  });

  it("closes and reopens the report of an issue", async () => {
    const id = await report();
    expect(await (await send(issue("closed", "completed"))).json()).toEqual({
      ok: true,
      updated: 1,
    });
    let current = await detail(id);
    expect(current.report.status).toBe("resolved");
    expect(current.events.at(-1)).toMatchObject({ kind: "status", actor: "GitHub" });
    // GitHub can deliver the same event again.
    expect(await (await send(issue("closed", "completed"))).json()).toMatchObject({ updated: 0 });
    await send(issue("reopened", "reopened"));
    current = await detail(id);
    expect(current.report.status).toBe("triaged");
    await send(issue("closed", "not_planned"));
    expect((await detail(id)).report.status).toBe("archived");
  });

  it("ignores an event that is older than the last status change", async () => {
    const id = await report();
    const at = (action: string, minutesAgo: number) => {
      const time = new Date(Date.now() - minutesAgo * 60_000).toISOString();
      const payload = issue(action, null);
      return { ...payload, issue: { ...payload.issue, updated_at: `${time.slice(0, 19)}Z` } };
    };
    await send(at("closed", 30));
    await send(at("reopened", 20));
    expect((await detail(id)).report.status).toBe("triaged");
    // GitHub sends the first event again.
    expect(await (await send(at("closed", 30))).json()).toMatchObject({ updated: 0 });
    // The owner changes the status after the issue event.
    await api(`/api/reports/${id}`, "PATCH", { status: "in_progress" });
    expect(await (await send(at("closed", 5))).json()).toMatchObject({ updated: 0 });
    expect((await detail(id)).report.status).toBe("in_progress");

    // An unlink also opens the report again.
    const other = await report({ appId: "my-app-ios" });
    await api(`/api/reports/${id}/link`, "POST", { target: other });
    await api(`/api/reports/${id}/unlink`, "POST");
    await testDb().prepare("DELETE FROM report_events WHERE kind = 'status'").run();
    await send(at("closed", 5));
    expect((await detail(id)).report.status).toBe("triaged");
  });

  it("rejects a wrong signature and stays off without a secret", async () => {
    const id = await report();
    expect((await send(issue("closed"), { secret: "wrong" })).status).toBe(401);
    expect((await detail(id)).report.status).toBe("new");
    expect(await (await send({ zen: "hi" }, { event: "ping" })).json()).toEqual({
      ok: true,
      updated: 0,
    });
    delete env.GITHUB_WEBHOOK_SECRET;
    expect((await send(issue("closed"))).status).toBe(503);
  });
});
