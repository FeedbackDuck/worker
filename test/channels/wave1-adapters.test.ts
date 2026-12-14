import { beforeEach, describe, expect, it } from "vitest";
import { handleApiRequest } from "../../src/api/router";
import { gitlabAdapter } from "../../src/channels/gitlab";
import { jiraAdapter } from "../../src/channels/jira";
import { buildJiraAdf } from "../../src/channels/jira-adf";
import { linearAdapter } from "../../src/channels/linear";
import { assertSafeHttpsUrl, SsrfError } from "../../src/channels/ssrf";
import type { StoredReportRecord } from "../../src/channels/types";
import { signWebhookPayload, webhookAdapter } from "../../src/channels/webhook";
import { makeDashboardEnv, resetDatabase } from "../helpers/d1";
import { createFetchMock, jsonResponse } from "../helpers/github";

const SAMPLE_REPORT: StoredReportRecord = {
  id: "rep-wave1-001",
  appId: "folderpush-ios",
  type: "bug",
  title: "Bug: SMB reconnect stalls",
  message: "Progress stops at 64% when Wi-Fi switches bands.\n\nReproducible every time.",
  email: "alex@example.com",
  diagnostics: {
    platform: "ios",
    osVersion: "26.2",
    appVersion: "1.13.2",
    build: "42",
    locale: "en-US",
  },
  media: {
    screenshotUrl: "https://feedback.example.com/v2/s/0123456789abcdef0123456789abcdef.jpg",
    audioUrl: "https://feedback.example.com/v2/a/0123456789abcdef0123456789abcdef.m4a",
    audioSeconds: 18,
    videoUrl: "https://feedback.example.com/v2/v/0123456789abcdef0123456789abcdef.mp4",
    videoSeconds: 14,
  },
  createdAt: "2026-12-14T12:00:00.000Z",
};

describe("Phase 3: SSRF guard and Wave 1 channel adapters", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("blocks non-HTTPS, localhost, private/link-local/metadata IPs, and IPv6 loopback", () => {
    const blocked = [
      "http://example.com/hook",
      "https://localhost/hook",
      "https://sub.localhost/hook",
      "https://printer.local/hook",
      "https://metadata.google.internal/computeMetadata",
      "https://127.0.0.1/hook",
      "https://10.0.0.1/hook",
      "https://172.16.5.1/hook",
      "https://192.168.1.1/hook",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/hook",
      "https://[fe80::1]/hook",
      "https://[fc00::1]/hook",
      "https://2130706433/hook",
      "https://user:pass@hooks.example.com/hook",
    ];
    for (const bad of blocked) {
      expect(() => assertSafeHttpsUrl(bad), bad).toThrow(SsrfError);
    }
    expect(assertSafeHttpsUrl("https://hooks.example.com/v1/feedback").hostname).toBe(
      "hooks.example.com",
    );
  });

  it("delivers to Linear GraphQL and handles 429 retryable responses", async () => {
    const env = makeDashboardEnv();
    const { fetchImpl, calls } = createFetchMock((url) => {
      expect(url.toString()).toBe("https://api.linear.app/graphql");
      return jsonResponse(200, {
        data: {
          issueCreate: {
            success: true,
            issue: {
              id: "lin-1",
              identifier: "ENG-318",
              url: "https://linear.app/eng/issue/ENG-318",
            },
          },
        },
      });
    });

    const res = await linearAdapter.deliver({
      report: SAMPLE_REPORT,
      connection: {
        id: "c-lin",
        kind: "linear",
        name: "Linear",
        config: {},
        secret: "lin_api_key_secret",
        isEnvDefault: false,
      },
      channel: {
        id: "ch-lin",
        appId: "folderpush-ios",
        name: "ENG Bugs",
        target: { teamId: "team-abc", labelIds: ["lbl-1"], priority: 2 },
      },
      env,
      fetchImpl,
    });

    expect(res).toEqual({
      ok: true,
      externalId: "ENG-318",
      externalUrl: "https://linear.app/eng/issue/ENG-318",
      httpStatus: 200,
    });
    expect(calls[0]?.headers.get("authorization")).toBe("lin_api_key_secret");

    const rateLimited = await linearAdapter.deliver({
      report: SAMPLE_REPORT,
      connection: {
        id: "c-lin",
        kind: "linear",
        name: "Linear",
        config: {},
        secret: "lin_api_key_secret",
        isEnvDefault: false,
      },
      channel: {
        id: "ch-lin",
        appId: "folderpush-ios",
        name: "ENG",
        target: { teamId: "team-abc" },
      },
      env,
      fetchImpl: createFetchMock(() => jsonResponse(429, {})).fetchImpl,
    });
    expect(rateLimited).toMatchObject({ ok: false, retryable: true, httpStatus: 429 });
  });

  it("delivers to Jira Cloud REST API v3 with valid Atlassian Document Format (ADF)", async () => {
    const adf = buildJiraAdf(SAMPLE_REPORT);
    expect(adf.type).toBe("doc");
    expect(adf.version).toBe(1);
    expect(adf.content.some((n) => n.type === "table")).toBe(true);

    const env = makeDashboardEnv();
    const { fetchImpl, calls } = createFetchMock((url, init) => {
      expect(url.toString()).toBe("https://acme.atlassian.net/rest/api/3/issue");
      const body = JSON.parse(String(init.body)) as {
        fields: { project: { key: string }; description: { type: string; version: number } };
      };
      expect(body.fields.project.key).toBe("PROJ");
      expect(body.fields.description.type).toBe("doc");
      expect(body.fields.description.version).toBe(1);
      return jsonResponse(201, { id: "10042", key: "PROJ-42" });
    });

    const res = await jiraAdapter.deliver({
      report: SAMPLE_REPORT,
      connection: {
        id: "c-jira",
        kind: "jira",
        name: "Acme Jira",
        config: { siteUrl: "https://acme.atlassian.net", email: "bot@acme.com" },
        secret: "ATATT-token",
        isEnvDefault: false,
      },
      channel: {
        id: "ch-jira",
        appId: "folderpush-ios",
        name: "Jira Bugs",
        target: { projectKey: "PROJ", issueType: "Bug" },
      },
      env,
      fetchImpl,
    });

    expect(res).toEqual({
      ok: true,
      externalId: "PROJ-42",
      externalUrl: "https://acme.atlassian.net/browse/PROJ-42",
      httpStatus: 201,
    });
    expect(calls[0]?.headers.get("authorization")).toBe(
      `Basic ${btoa("bot@acme.com:ATATT-token")}`,
    );
  });

  it("delivers to self-hosted GitLab REST API v4 with PRIVATE-TOKEN header", async () => {
    const env = makeDashboardEnv();
    const { fetchImpl, calls } = createFetchMock((url) => {
      expect(url.toString()).toBe("https://git.acme.dev/api/v4/projects/team%2Fmobile/issues");
      return jsonResponse(201, {
        iid: 19,
        web_url: "https://git.acme.dev/team/mobile/-/issues/19",
      });
    });

    const res = await gitlabAdapter.deliver({
      report: SAMPLE_REPORT,
      connection: {
        id: "c-gl",
        kind: "gitlab",
        name: "Acme GitLab",
        config: { baseUrl: "https://git.acme.dev" },
        secret: "glpat-secret",
        isEnvDefault: false,
      },
      channel: {
        id: "ch-gl",
        appId: "folderpush-ios",
        name: "GitLab Issues",
        target: { projectId: "team/mobile" },
      },
      env,
      fetchImpl,
    });

    expect(res).toEqual({
      ok: true,
      externalId: "#19",
      externalUrl: "https://git.acme.dev/team/mobile/-/issues/19",
      httpStatus: 201,
    });
    expect(calls[0]?.headers.get("private-token")).toBe("glpat-secret");
  });

  it("signs Generic Webhook payloads with HMAC-SHA256 and blocks redirects", async () => {
    const env = makeDashboardEnv();
    const secret = "whsec_test_signing_key";
    const { fetchImpl, calls } = createFetchMock(() => jsonResponse(200, { ok: true }));

    const res = await webhookAdapter.deliver({
      report: SAMPLE_REPORT,
      connection: {
        id: "c-wh",
        kind: "webhook",
        name: "Alerts",
        config: {},
        secret,
        isEnvDefault: false,
      },
      channel: {
        id: "ch-wh",
        appId: "folderpush-ios",
        name: "Ops Hook",
        target: { url: "https://hooks.example.com/feedback" },
      },
      env,
      fetchImpl,
    });
    expect(res).toEqual({ ok: true, externalId: "http-200", httpStatus: 200 });

    const sent = calls[0];
    const ts = sent?.headers.get("x-feedback-duck-timestamp") ?? "";
    const sig = sent?.headers.get("x-feedback-duck-signature-256") ?? "";
    const expectedSig = await signWebhookPayload(secret, ts, sent?.body ?? "");
    expect(sig).toBe(expectedSig);

    // 302 redirect is blocked non-retryably.
    const redirectRes = await webhookAdapter.deliver({
      report: SAMPLE_REPORT,
      connection: {
        id: "c-wh",
        kind: "webhook",
        name: "Alerts",
        config: {},
        secret,
        isEnvDefault: false,
      },
      channel: {
        id: "ch-wh",
        appId: "folderpush-ios",
        name: "Ops Hook",
        target: { url: "https://hooks.example.com/redirect" },
      },
      env,
      fetchImpl: createFetchMock(
        () =>
          new Response(null, { status: 302, headers: { location: "https://169.254.169.254/" } }),
      ).fetchImpl,
    });
    expect(redirectRes).toMatchObject({ ok: false, error: "redirect_blocked", retryable: false });
  });

  it("validates SSRF on save and supports /api/connections/:id/test and /api/channels/:id/test", async () => {
    const env = makeDashboardEnv();
    const login = await handleApiRequest(
      new Request("https://feedback.example.com/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: env.DASHBOARD_PASSWORD }),
      }),
      env,
    );
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

    // Reject SSRF webhook URL on save (H-21).
    const badConn = await handleApiRequest(
      new Request("https://feedback.example.com/api/connections", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          kind: "webhook",
          name: "Bad Hook",
          config: { url: "https://169.254.169.254/latest" },
          secret: "whsec_123",
        }),
      }),
      env,
    );
    expect(badConn.status).toBe(400);

    // Create valid webhook connection + app + channel, then test both endpoints.
    const goodConnRes = await handleApiRequest(
      new Request("https://feedback.example.com/api/connections", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          kind: "webhook",
          name: "Good Hook",
          config: { url: "https://hooks.example.com/default" },
          secret: "whsec_123456789",
        }),
      }),
      env,
    );
    expect(goodConnRes.status).toBe(201);
    const { connection } = (await goodConnRes.json()) as { connection: { id: string } };

    const { fetchImpl } = createFetchMock(() => jsonResponse(202, { received: true }));
    const testConn = await handleApiRequest(
      new Request(`https://feedback.example.com/api/connections/${connection.id}/test`, {
        method: "POST",
        headers: { cookie },
      }),
      env,
      { fetchImpl },
    );
    expect(testConn.status).toBe(200);
    expect(await testConn.json()).toMatchObject({
      ok: true,
      result: { ok: true, httpStatus: 202 },
    });

    await handleApiRequest(
      new Request("https://feedback.example.com/api/apps", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ id: "demo-app", name: "Demo App" }),
      }),
      env,
    );
    const chRes = await handleApiRequest(
      new Request("https://feedback.example.com/api/apps/demo-app/channels", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          connectionId: connection.id,
          name: "Alert Channel",
          target: { url: "https://hooks.example.com/demo" },
        }),
      }),
      env,
    );
    const { channel } = (await chRes.json()) as { channel: { id: string } };

    const testCh = await handleApiRequest(
      new Request(`https://feedback.example.com/api/channels/${channel.id}/test`, {
        method: "POST",
        headers: { cookie },
      }),
      env,
      { fetchImpl },
    );
    expect(testCh.status).toBe(200);
    expect(await testCh.json()).toMatchObject({ ok: true, result: { ok: true, httpStatus: 202 } });
  });
});
