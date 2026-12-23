// Typed JSON API client for Feedback Duck Dashboard (/api/*).

export type ReportType = "bug" | "idea" | "other";
export type ReportStatus = "new" | "triaged" | "in_progress" | "resolved" | "spam" | "archived";
export type ChannelKind = "github" | "linear" | "jira" | "gitlab" | "webhook";
export type AuthMode = "access" | "password_env" | "password_d1" | "setup_required";

export type Principal = {
  sub: string;
  email: string | null;
  mode: "access" | "password_env" | "password_d1";
};

export type AuthMeResponse =
  | { ok: true; authMode: AuthMode; principal: Principal }
  | { ok: false; error: string; authMode: AuthMode; setupRequired: boolean };

export type DeliveryState = "failed" | "held" | "sending" | "sent" | "inbox";
export type DefaultAction = "send" | "hold" | "inbox";
export type RuleAction = DefaultAction | "spam";

export type ReportItem = {
  id: string;
  number: number;
  duplicateOf: string | null;
  duplicateCount: number;
  appId: string;
  type: ReportType;
  title: string;
  message: string;
  email: string | null;
  status: ReportStatus;
  diagnostics: {
    platform: string;
    osVersion: string | null;
    appVersion: string | null;
    build: string | null;
    locale: string | null;
  };
  media: {
    screenshot: { key: string; url: string | null } | null;
    audio: { key: string; url: string | null; seconds: number | null } | null;
    video: { key: string; url: string | null; seconds: number | null } | null;
  };
  deliverySummary: {
    state: DeliveryState;
    total: number;
    delivered: number;
    failed: number;
    held: number;
    externalId: string | null;
    externalUrl: string | null;
    channelName: string | null;
  };
  createdAt: string;
  updatedAt: string;
};

export type ReportLink = {
  id: string;
  number: number;
  title: string;
  appId: string;
  status: ReportStatus;
};

export type ReportEvent = {
  id: string;
  kind: "routed" | "status" | "approved" | "linked" | "unlinked";
  actor: string;
  data: Record<string, unknown>;
  createdAt: string;
};

export type ReportDetail = {
  report: ReportItem;
  notes: ReportNote[];
  deliveries: ReportDelivery[];
  events: ReportEvent[];
  original: ReportLink | null;
  duplicates: ReportLink[];
};

export type ReportNote = {
  id: string;
  reportId: string;
  author: string;
  body: string;
  createdAt: string;
};

export type ReportDelivery = {
  id: string;
  reportId: string;
  channelId: string | null;
  channelKind: string;
  channelName: string;
  status: "held" | "pending" | "delivering" | "delivered" | "retry_pending" | "failed" | "skipped";
  attemptCount: number;
  nextRetryAt: string | null;
  externalId: string | null;
  externalUrl: string | null;
  lastHttpStatus: number | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

export type DeliveryItem = ReportDelivery & {
  reportNumber: number;
  reportTitle: string;
  appId: string;
  appName: string;
};

export type ProductRecord = { id: string; name: string; createdAt: string; updatedAt: string };
export type SavedView = { id: string; name: string; query: string };

export type RuleCondition = { field: string; op: string; value?: string | number };
export type RuleRecord = {
  id: string;
  scope: "app" | "product";
  name: string;
  enabled: boolean;
  conditions: RuleCondition[];
  action: RuleAction;
  channelIds: string[] | null;
};
export type RoutingData = {
  rules: RuleRecord[];
  defaultAction: DefaultAction;
  preview: { sampleSize: number; byRule: Record<string, number>; unmatched: number };
};
export type RuleInput = {
  name: string;
  enabled: boolean;
  conditions: RuleCondition[];
  action: RuleAction;
  channelIds: string[] | null;
};
export type RuleScope = { appId: string } | { productId: string };

export type AppRecord = {
  id: string;
  name: string;
  enabled: boolean;
  origins: string[];
  productId: string | null;
  defaultAction: DefaultAction;
  reportCount: number;
  newCount: number;
  openCount: number;
  latestVersion: string | null;
  channelCount: number;
  createdAt: string;
  updatedAt: string;
};

export type ConnectionRecord = {
  id: string;
  kind: ChannelKind;
  name: string;
  config: Record<string, unknown>;
  secretHint: string | null;
  hasSecret: boolean;
  isEnvDefault: boolean;
  channelCount: number;
  createdAt: string;
  updatedAt: string;
};

export type ChannelRecord = {
  id: string;
  appId: string;
  connectionId: string;
  connectionKind: ChannelKind;
  connectionName: string;
  name: string;
  enabled: boolean;
  target: Record<string, unknown>;
  filterTypes: ReportType[];
  createdAt: string;
  updatedAt: string;
};

export type StatsData = {
  total: number;
  last7d: number;
  last30d: number;
  newCount: number;
  resolvedCount: number;
  openCount: number;
  heldReports: number;
  failedDeliveries: number;
  byStatus: Record<string, number>;
  byType: Record<string, number>;
  byApp30d: { appId: string; count: number }[];
};

export type SettingsData = {
  authMode: AuthMode;
  retentionDays: number;
  vaultConfigured: boolean;
  githubWebhookConfigured: boolean;
  r2MediaRetentionDays: number;
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

// Statuses that count as open. Every other status is closed.
export const OPEN_STATUSES: ReportStatus[] = ["new", "triaged", "in_progress"];

const send = (method: string, body?: unknown): RequestInit =>
  body === undefined ? { method } : { method, body: JSON.stringify(body) };
const seg = encodeURIComponent;

async function req<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const response = await fetch(path, {
    ...init,
    headers,
    credentials: "same-origin",
  });
  const data = (await response
    .json()
    .catch(() => ({ ok: false, error: "invalid_response" }))) as Record<string, unknown>;
  if (!response.ok) {
    throw new ApiError(
      response.status,
      typeof data.error === "string" ? data.error : `http_${response.status}`,
    );
  }
  return data as T;
}

type BulkSend = { noDestination: number; skipped: number; unchanged: number };

export const api = {
  async authMe(): Promise<AuthMeResponse> {
    const response = await fetch("/api/auth/me", { credentials: "same-origin" });
    return (await response.json()) as AuthMeResponse;
  },
  setupStatus: () => req<{ setupRequired: boolean; tokenRequired: boolean }>("/api/setup/status"),
  completeSetup: (password: string, setupToken?: string) =>
    req<{ authMode: AuthMode; principal: Principal }>("/api/setup", {
      method: "POST",
      body: JSON.stringify(setupToken ? { password, setupToken } : { password }),
    }),
  login: (password: string) =>
    req<{ authMode: AuthMode; principal: Principal }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  logout: () => req<{ ok: true }>("/api/auth/logout", { method: "POST" }),

  getStats: () => req<{ stats: StatsData }>("/api/stats"),
  getSettings: () => req<{ settings: SettingsData }>("/api/settings"),
  updateSettings: (retentionDays: number) =>
    req<{ settings: SettingsData }>("/api/settings", {
      method: "PATCH",
      body: JSON.stringify({ retentionDays }),
    }),

  listReports: (params: URLSearchParams) =>
    req<{
      reports: ReportItem[];
      counts: { open: number; closed: number } | null;
      nextCursor: string | null;
    }>(`/api/reports?${params.toString()}`),
  getReport: (ref: string) => req<ReportDetail>(`/api/reports/${seg(ref)}`),
  listSimilar: (id: string) => req<{ similar: ReportLink[] }>(`/api/reports/${seg(id)}/similar`),
  sendReport: (id: string) => req(`/api/reports/${seg(id)}/send`, send("POST")),
  linkReport: (id: string, target: number) =>
    req<{ originalNumber: number; commented: boolean }>(
      `/api/reports/${seg(id)}/link`,
      send("POST", { target }),
    ),
  unlinkReport: (id: string) => req(`/api/reports/${seg(id)}/unlink`, send("POST")),
  listDeliveries: (state: "all" | "failed", cursor: string | null) =>
    req<{ deliveries: DeliveryItem[]; nextCursor: string | null }>(
      `/api/deliveries?state=${state}${cursor === null ? "" : `&cursor=${seg(cursor)}`}`,
    ),
  retryFailed: () =>
    req<{ queued: number; needsCheck: number }>("/api/deliveries/retry-failed", send("POST")),

  listProducts: () => req<{ products: ProductRecord[] }>("/api/products"),
  createProduct: (name: string, appIds: string[]) =>
    req<{ product: ProductRecord }>("/api/products", send("POST", { name, appIds })),
  updateProduct: (id: string, name: string) =>
    req(`/api/products/${seg(id)}`, send("PATCH", { name })),
  deleteProduct: (id: string) => req(`/api/products/${seg(id)}`, send("DELETE")),
  listViews: () => req<{ views: SavedView[] }>("/api/views"),
  createView: (name: string, query: string) =>
    req<{ view: SavedView }>("/api/views", send("POST", { name, query })),
  deleteView: (id: string) => req(`/api/views/${seg(id)}`, send("DELETE")),

  getRouting: (scope: RuleScope) =>
    req<RoutingData>(`/api/routing?${new URLSearchParams(scope).toString()}`),
  previewRule: (scope: RuleScope, conditions: RuleCondition[]) =>
    req<{
      sampleSize: number;
      matched: number;
      examples: { number: number; title: string; appId: string }[];
    }>("/api/routing/preview", send("POST", { ...scope, conditions })),
  createRule: (scope: RuleScope, rule: RuleInput) =>
    req("/api/rules", send("POST", { ...scope, ...rule })),
  updateRule: (id: string, rule: Partial<RuleInput>) =>
    req(`/api/rules/${seg(id)}`, send("PATCH", rule)),
  deleteRule: (id: string) => req(`/api/rules/${seg(id)}`, send("DELETE")),
  reorderRules: (scope: RuleScope, ids: string[]) =>
    req("/api/rules/order", send("PUT", { ...scope, ids })),

  updateReportStatus: (id: string, status: ReportStatus) =>
    req<{ ok: true }>(`/api/reports/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),
  deleteReport: (id: string) =>
    req<{ ok: true }>(`/api/reports/${encodeURIComponent(id)}`, { method: "DELETE" }),
  // The API takes 100 reports in one call.
  bulkReports: async (
    ids: string[],
    action: "status" | "delete" | "send",
    status?: ReportStatus,
  ) => {
    let noDestination = 0;
    let skipped = 0;
    let unchanged = 0;
    for (let start = 0; start < ids.length; start += 100) {
      const part = ids.slice(start, start + 100);
      const result = await req<Partial<BulkSend>>("/api/reports/bulk", {
        method: "POST",
        body: JSON.stringify(status ? { ids: part, action, status } : { ids: part, action }),
      });
      noDestination += result.noDestination ?? 0;
      skipped += result.skipped ?? 0;
      unchanged += result.unchanged ?? 0;
    }
    return { noDestination, skipped, unchanged };
  },
  addNote: (reportId: string, body: string) =>
    req<{ note: ReportNote }>(`/api/reports/${encodeURIComponent(reportId)}/notes`, {
      method: "POST",
      body: JSON.stringify({ body }),
    }),
  deleteNote: (reportId: string, noteId: string) =>
    req<{ ok: true }>(
      `/api/reports/${encodeURIComponent(reportId)}/notes/${encodeURIComponent(noteId)}`,
      { method: "DELETE" },
    ),
  retryDelivery: (deliveryId: string) =>
    req<{ delivery: { status: string; externalUrl?: string; error?: string } }>(
      `/api/deliveries/${encodeURIComponent(deliveryId)}/retry`,
      { method: "POST" },
    ),
  pushReportToChannel: (reportId: string, channelId: string) =>
    req<{ delivery: { status: string; externalUrl?: string; error?: string } }>(
      `/api/reports/${encodeURIComponent(reportId)}/deliver`,
      { method: "POST", body: JSON.stringify({ channelId }) },
    ),

  listApps: () => req<{ apps: AppRecord[] }>("/api/apps"),
  createApp: (payload: { id: string; name: string; origins: string[]; productId: string | null }) =>
    req<{ app: AppRecord }>("/api/apps", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateApp: (
    id: string,
    payload: {
      name?: string;
      enabled?: boolean;
      origins?: string[];
      productId?: string | null;
      defaultAction?: DefaultAction;
    },
  ) =>
    req<{ app: AppRecord }>(`/api/apps/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteApp: (id: string) => req(`/api/apps/${seg(id)}?confirm=${seg(id)}`, send("DELETE")),

  listConnections: () => req<{ connections: ConnectionRecord[] }>("/api/connections"),
  createConnection: (payload: {
    kind: ChannelKind;
    name: string;
    config: Record<string, unknown>;
    secret?: string;
  }) =>
    req<{ connection: ConnectionRecord }>("/api/connections", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteConnection: (id: string) =>
    req<{ ok: true }>(`/api/connections/${encodeURIComponent(id)}`, { method: "DELETE" }),
  testConnection: (id: string) =>
    req<{ ok: boolean; result: { ok: boolean; detail: string; httpStatus?: number } }>(
      `/api/connections/${encodeURIComponent(id)}/test`,
      { method: "POST" },
    ),

  listAppChannels: (appId: string) =>
    req<{ channels: ChannelRecord[] }>(`/api/apps/${encodeURIComponent(appId)}/channels`),
  createAppChannel: (
    appId: string,
    payload: {
      connectionId: string;
      name: string;
      target: Record<string, unknown>;
      filterTypes: ReportType[];
    },
  ) =>
    req<{ channel: ChannelRecord }>(`/api/apps/${encodeURIComponent(appId)}/channels`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateChannel: (id: string, payload: { enabled?: boolean; name?: string }) =>
    req<{ channel: ChannelRecord }>(`/api/channels/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteChannel: (id: string) =>
    req<{ ok: true }>(`/api/channels/${encodeURIComponent(id)}`, { method: "DELETE" }),
  testChannel: (id: string) =>
    req<{ ok: boolean; result: { ok: boolean; detail: string; httpStatus?: number } }>(
      `/api/channels/${encodeURIComponent(id)}/test`,
      { method: "POST" },
    ),
};
