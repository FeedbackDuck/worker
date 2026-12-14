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

export type ReportItem = {
  id: string;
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
    total: number;
    delivered: number;
    failed: number;
  };
  createdAt: string;
  updatedAt: string;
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
  status: "pending" | "delivering" | "delivered" | "retry_pending" | "failed" | "skipped";
  attemptCount: number;
  nextRetryAt: string | null;
  externalId: string | null;
  externalUrl: string | null;
  lastHttpStatus: number | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AppRecord = {
  id: string;
  name: string;
  enabled: boolean;
  origins: string[];
  reportCount: number;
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
  failedDeliveries: number;
  byStatus: Record<string, number>;
  byType: Record<string, number>;
  byApp30d: { appId: string; count: number }[];
};

export type SettingsData = {
  authMode: AuthMode;
  retentionDays: number;
  vaultConfigured: boolean;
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

async function req<T>(path: string, init: RequestInit = {}): Promise<T> {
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

export const api = {
  async authMe(): Promise<AuthMeResponse> {
    const response = await fetch("/api/auth/me", { credentials: "same-origin" });
    return (await response.json()) as AuthMeResponse;
  },
  setupStatus: () =>
    req<{ ok: true; setupRequired: boolean; tokenRequired: boolean }>("/api/setup/status"),
  completeSetup: (password: string, setupToken?: string) =>
    req<{ ok: true; authMode: AuthMode; principal: Principal }>("/api/setup", {
      method: "POST",
      body: JSON.stringify(setupToken ? { password, setupToken } : { password }),
    }),
  login: (password: string) =>
    req<{ ok: true; authMode: AuthMode; principal: Principal }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  logout: () => req<{ ok: true }>("/api/auth/logout", { method: "POST" }),

  getStats: () => req<{ ok: true; stats: StatsData }>("/api/stats"),
  getSettings: () => req<{ ok: true; settings: SettingsData }>("/api/settings"),
  updateSettings: (retentionDays: number) =>
    req<{ ok: true; settings: SettingsData }>("/api/settings", {
      method: "PATCH",
      body: JSON.stringify({ retentionDays }),
    }),

  listReports: (params: URLSearchParams) =>
    req<{ ok: true; reports: ReportItem[]; nextCursor: string | null }>(
      `/api/reports?${params.toString()}`,
    ),
  getReport: (id: string) =>
    req<{ ok: true; report: ReportItem; notes: ReportNote[]; deliveries: ReportDelivery[] }>(
      `/api/reports/${encodeURIComponent(id)}`,
    ),
  updateReportStatus: (id: string, status: ReportStatus) =>
    req<{ ok: true }>(`/api/reports/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),
  deleteReport: (id: string) =>
    req<{ ok: true }>(`/api/reports/${encodeURIComponent(id)}`, { method: "DELETE" }),
  bulkReports: (ids: string[], action: "status" | "delete", status?: ReportStatus) =>
    req<{ ok: true; affected: number }>("/api/reports/bulk", {
      method: "POST",
      body: JSON.stringify(status ? { ids, action, status } : { ids, action }),
    }),
  addNote: (reportId: string, body: string) =>
    req<{ ok: true; note: ReportNote }>(`/api/reports/${encodeURIComponent(reportId)}/notes`, {
      method: "POST",
      body: JSON.stringify({ body }),
    }),
  deleteNote: (reportId: string, noteId: string) =>
    req<{ ok: true }>(
      `/api/reports/${encodeURIComponent(reportId)}/notes/${encodeURIComponent(noteId)}`,
      { method: "DELETE" },
    ),
  retryDelivery: (deliveryId: string) =>
    req<{ ok: true; delivery: { status: string; externalUrl?: string; error?: string } }>(
      `/api/deliveries/${encodeURIComponent(deliveryId)}/retry`,
      { method: "POST" },
    ),
  pushReportToChannel: (reportId: string, channelId: string) =>
    req<{ ok: true; delivery: { status: string; externalUrl?: string; error?: string } }>(
      `/api/reports/${encodeURIComponent(reportId)}/deliver`,
      { method: "POST", body: JSON.stringify({ channelId }) },
    ),

  listApps: () => req<{ ok: true; apps: AppRecord[] }>("/api/apps"),
  createApp: (payload: { id: string; name: string; origins: string[] }) =>
    req<{ ok: true; app: AppRecord }>("/api/apps", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateApp: (id: string, payload: { name?: string; enabled?: boolean; origins?: string[] }) =>
    req<{ ok: true; app: AppRecord }>(`/api/apps/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteApp: (id: string) =>
    req<{ ok: true }>(`/api/apps/${encodeURIComponent(id)}`, { method: "DELETE" }),

  listConnections: () => req<{ ok: true; connections: ConnectionRecord[] }>("/api/connections"),
  createConnection: (payload: {
    kind: ChannelKind;
    name: string;
    config: Record<string, unknown>;
    secret?: string;
  }) =>
    req<{ ok: true; connection: ConnectionRecord }>("/api/connections", {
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
    req<{ ok: true; channels: ChannelRecord[] }>(`/api/apps/${encodeURIComponent(appId)}/channels`),
  createAppChannel: (
    appId: string,
    payload: {
      connectionId: string;
      name: string;
      target: Record<string, unknown>;
      filterTypes: ReportType[];
    },
  ) =>
    req<{ ok: true; channel: ChannelRecord }>(`/api/apps/${encodeURIComponent(appId)}/channels`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateChannel: (id: string, payload: { enabled?: boolean; name?: string }) =>
    req<{ ok: true; channel: ChannelRecord }>(`/api/channels/${encodeURIComponent(id)}`, {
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
