import { vi } from "vitest";
import type {
  AppRecord,
  ChannelRecord,
  ConnectionRecord,
  DeliveryItem,
  ProductRecord,
  ReportDetail,
  ReportItem,
  StatsData,
} from "@/domain/types";

export const app: AppRecord = {
  id: "demo-ios",
  name: "Demo iOS",
  enabled: true,
  origins: [],
  productId: "demo",
  defaultAction: "hold",
  reportCount: 3,
  newCount: 1,
  openCount: 2,
  latestVersion: "1.2.0",
  channelCount: 1,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-02T10:00:00.000Z",
};

export const appAndroid: AppRecord = {
  id: "demo-android",
  name: "Demo Android",
  enabled: true,
  origins: [],
  productId: "demo",
  defaultAction: "send",
  reportCount: 1,
  newCount: 0,
  openCount: 1,
  latestVersion: "2.0.1",
  channelCount: 1,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-02T10:00:00.000Z",
};

export const product: ProductRecord = {
  id: "demo",
  name: "Demo",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
};

export const stats: StatsData = {
  total: 3,
  last7d: 2,
  last30d: 3,
  newCount: 1,
  resolvedCount: 1,
  openCount: 2,
  heldReports: 1,
  failedDeliveries: 1,
  byStatus: { new: 1, resolved: 1, triaged: 1 },
  byType: { bug: 2, idea: 1 },
  byApp30d: [{ appId: "demo-ios", count: 3 }],
};

export const report: ReportItem = {
  id: "rpt-1",
  number: 1,
  duplicateOf: null,
  duplicateCount: 0,
  appId: "demo-ios",
  type: "bug",
  title: "Login button does nothing",
  message: "I tap login and nothing happens.",
  email: "user@example.com",
  status: "new",
  diagnostics: {
    platform: "ios",
    osVersion: "18.2",
    appVersion: "1.2.0",
    build: "120",
    locale: "en-US",
  },
  media: { screenshot: null, audio: null, video: null },
  deliverySummary: {
    state: "held",
    total: 1,
    delivered: 0,
    failed: 0,
    held: 1,
    externalId: null,
    externalUrl: null,
    channelName: "iOS issues",
  },
  createdAt: "2026-12-20T10:00:00.000Z",
  updatedAt: "2026-12-20T10:00:00.000Z",
};

export const reportDetail: ReportDetail = {
  report,
  notes: [
    {
      id: "note-1",
      reportId: "rpt-1",
      author: "owner",
      body: "Check the button handler.",
      createdAt: "2026-12-20T11:00:00.000Z",
    },
  ],
  deliveries: [
    {
      id: "del-1",
      reportId: "rpt-1",
      channelId: "chan-1",
      channelKind: "github",
      channelName: "iOS issues",
      status: "held",
      attemptCount: 0,
      nextRetryAt: null,
      externalId: null,
      externalUrl: null,
      lastHttpStatus: null,
      lastError: null,
      createdAt: "2026-12-20T10:00:00.000Z",
      updatedAt: "2026-12-20T10:00:00.000Z",
    },
  ],
  events: [
    {
      id: "evt-1",
      kind: "routed",
      actor: "owner",
      data: { ruleName: "Bugs wait", action: "hold" },
      createdAt: "2026-12-20T10:00:01.000Z",
    },
  ],
  original: null,
  duplicates: [],
};

export const delivery: DeliveryItem = {
  id: "del-2",
  reportId: "rpt-2",
  channelId: "chan-1",
  channelKind: "github",
  channelName: "iOS issues",
  status: "failed",
  attemptCount: 2,
  nextRetryAt: null,
  externalId: null,
  externalUrl: null,
  lastHttpStatus: 502,
  lastError: "adapter_failed",
  createdAt: "2026-12-20T09:00:00.000Z",
  updatedAt: "2026-12-20T09:30:00.000Z",
  reportNumber: 2,
  reportTitle: "Upload fails on Wi-Fi",
  appId: "demo-ios",
  appName: "Demo iOS",
};

export const connection: ConnectionRecord = {
  id: "conn-1",
  kind: "github",
  name: "GitHub App",
  config: { appId: "123456" },
  secretHint: "••••4f2a",
  hasSecret: true,
  isEnvDefault: false,
  channelCount: 1,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
};

export const channel: ChannelRecord = {
  id: "chan-1",
  appId: "demo-ios",
  connectionId: "conn-1",
  connectionKind: "github",
  connectionName: "GitHub App",
  name: "iOS issues",
  enabled: true,
  target: { repo: "acme/demo-ios" },
  filterTypes: ["bug", "idea", "other"],
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
};

type MockResult = { status?: number; body?: unknown };
export type MockHandler = (url: URL, init: RequestInit) => MockResult | undefined;

export function defaultHandler(): MockHandler {
  return (url) => {
    const path = url.pathname;
    if (path === "/api/auth/me") {
      return {
        status: 200,
        body: {
          ok: true,
          authMode: "password_env",
          principal: { sub: "owner", email: "owner@example.com", mode: "password_env" },
        },
      };
    }
    if (path === "/api/apps") return { body: { ok: true, apps: [app, appAndroid] } };
    if (path === "/api/products") return { body: { ok: true, products: [product] } };
    if (path === "/api/views") {
      return {
        body: {
          ok: true,
          views: [{ id: "view-1", name: "Needs approval", query: "is:open sent:held" }],
        },
      };
    }
    if (path === "/api/stats") return { body: { ok: true, stats } };
    if (path === "/api/reports") {
      return {
        body: { ok: true, reports: [report], counts: { open: 1, closed: 0 }, nextCursor: null },
      };
    }
    if (path === "/api/reports/rpt-1" || path === "/api/reports/1") {
      return { body: { ok: true, ...reportDetail } };
    }
    if (path === "/api/reports/rpt-1/similar") return { body: { ok: true, similar: [] } };
    if (path === "/api/deliveries") {
      return { body: { ok: true, deliveries: [delivery], nextCursor: null } };
    }
    if (path === "/api/connections") return { body: { ok: true, connections: [connection] } };
    if (path === "/api/settings") {
      return {
        body: {
          ok: true,
          settings: {
            authMode: "password_env",
            retentionDays: 0,
            vaultConfigured: true,
            githubWebhookConfigured: true,
            r2MediaRetentionDays: 90,
          },
        },
      };
    }
    if (path === "/api/routing") {
      return {
        body: {
          ok: true,
          rules: [
            {
              id: "rule-1",
              scope: "app",
              name: "Bugs wait",
              enabled: true,
              conditions: [{ field: "type", op: "is", value: "bug" }],
              action: "hold",
              channelIds: null,
            },
            {
              id: "rule-2",
              scope: "app",
              name: "Ideas wait",
              enabled: true,
              conditions: [{ field: "type", op: "is", value: "idea" }],
              action: "hold",
              channelIds: null,
            },
          ],
          defaultAction: "hold",
          preview: { sampleSize: 2, byRule: { "rule-1": 1, "rule-2": 1 }, unmatched: 1 },
        },
      };
    }
    if (path === "/api/apps/demo-ios/channels") {
      return { body: { ok: true, channels: [channel] } };
    }
    return undefined;
  };
}

export function mockFetch(handler: MockHandler = defaultHandler()) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.toString();
    const url = new URL(raw, "https://feedback.example.com");
    const result = handler(url, init ?? {}) ?? {
      status: 404,
      body: { ok: false, error: "not_found" },
    };
    return new Response(JSON.stringify(result.body ?? {}), {
      status: result.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}
