import { ApiError } from "@/domain/errors";
import type {
  AppRecord,
  AuthMeResponse,
  AuthMode,
  ChannelKind,
  ChannelRecord,
  ConnectionRecord,
  DefaultAction,
  DeliveriesPage,
  DeliveryItem,
  Principal,
  ProductRecord,
  ReportDetail,
  ReportLink,
  ReportNote,
  ReportStatus,
  ReportsPage,
  ReportType,
  RoutingData,
  RuleCondition,
  RuleInput,
  RuleRecord,
  RuleScope,
  SavedView,
  SettingsData,
  StatsData,
} from "@/domain/types";

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

const isAuthPath = (path: string) =>
  path.startsWith("/api/auth/") || path === "/api/setup" || path === "/api/setup/status";

async function req<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const response = await fetch(path, {
    ...init,
    headers,
    credentials: "include",
  });
  const data = (await response
    .json()
    .catch(() => ({ ok: false, error: "invalid_response" }))) as Record<string, unknown>;
  if (!response.ok) {
    if (response.status === 401 && !isAuthPath(path)) unauthorizedHandler?.();
    throw new ApiError(
      response.status,
      typeof data.error === "string" ? data.error : `http_${response.status}`,
    );
  }
  return data as T;
}

const send = (method: string, body?: unknown): RequestInit =>
  body === undefined ? { method } : { method, body: JSON.stringify(body) };
const seg = encodeURIComponent;

type BulkSend = { noDestination: number; skipped: number; unchanged: number };

export const api = {
  async authMe(): Promise<AuthMeResponse> {
    const response = await fetch("/api/auth/me", { credentials: "include" });
    const data = (await response.json().catch(() => ({ error: "invalid_response" }))) as Record<
      string,
      unknown
    >;
    if (!response.ok && response.status !== 401) {
      throw new ApiError(
        response.status,
        typeof data.error === "string" ? data.error : `http_${response.status}`,
      );
    }
    if (typeof data.authMode !== "string") {
      throw new ApiError(500, "invalid_response");
    }
    return data as unknown as AuthMeResponse;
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

  listReports: (params: URLSearchParams) => req<ReportsPage>(`/api/reports?${params.toString()}`),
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
    req<DeliveriesPage>(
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
    req<{ rule?: RuleRecord }>("/api/rules", send("POST", { ...scope, ...rule })),
  updateRule: (id: string, rule: Partial<RuleInput>) =>
    req(`/api/rules/${seg(id)}`, send("PATCH", rule)),
  deleteRule: (id: string) => req(`/api/rules/${seg(id)}`, send("DELETE")),
  reorderRules: (scope: RuleScope, ids: string[]) =>
    req("/api/rules/order", send("PUT", { ...scope, ids })),

  updateReportStatus: (id: string, status: ReportStatus) =>
    req<{ ok: true }>(`/api/reports/${seg(id)}`, send("PATCH", { status })),
  deleteReport: (id: string) => req<{ ok: true }>(`/api/reports/${seg(id)}`, send("DELETE")),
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
    req<{ note: ReportNote }>(`/api/reports/${seg(reportId)}/notes`, {
      method: "POST",
      body: JSON.stringify({ body }),
    }),
  deleteNote: (reportId: string, noteId: string) =>
    req<{ ok: true }>(`/api/reports/${seg(reportId)}/notes/${seg(noteId)}`, {
      method: "DELETE",
    }),
  retryDelivery: (deliveryId: string) =>
    req<{ delivery: { status: string; externalUrl?: string; error?: string } }>(
      `/api/deliveries/${seg(deliveryId)}/retry`,
      { method: "POST" },
    ),
  pushReportToChannel: (reportId: string, channelId: string) =>
    req<{ delivery: { status: string; externalUrl?: string; error?: string } }>(
      `/api/reports/${seg(reportId)}/deliver`,
      { method: "POST", body: JSON.stringify({ channelId }) },
    ),

  listApps: () => req<{ apps: AppRecord[] }>("/api/apps"),
  createApp: (payload: { id: string; name: string; origins: string[]; productId: string | null }) =>
    req<{ app: AppRecord }>("/api/apps", { method: "POST", body: JSON.stringify(payload) }),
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
    req<{ app: AppRecord }>(`/api/apps/${seg(id)}`, {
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
    req<{ ok: true }>(`/api/connections/${seg(id)}`, { method: "DELETE" }),
  testConnection: (id: string) =>
    req<{ ok: boolean; result: { ok: boolean; detail: string; httpStatus?: number } }>(
      `/api/connections/${seg(id)}/test`,
      { method: "POST" },
    ),

  listAppChannels: (appId: string) =>
    req<{ channels: ChannelRecord[] }>(`/api/apps/${seg(appId)}/channels`),
  createAppChannel: (
    appId: string,
    payload: {
      connectionId: string;
      name: string;
      target: Record<string, unknown>;
      filterTypes: ReportType[];
    },
  ) =>
    req<{ channel: ChannelRecord }>(`/api/apps/${seg(appId)}/channels`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateChannel: (id: string, payload: { enabled?: boolean; name?: string }) =>
    req<{ channel: ChannelRecord }>(`/api/channels/${seg(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteChannel: (id: string) =>
    req<{ ok: true }>(`/api/channels/${seg(id)}`, { method: "DELETE" }),
  testChannel: (id: string) =>
    req<{ ok: boolean; result: { ok: boolean; detail: string; httpStatus?: number } }>(
      `/api/channels/${seg(id)}/test`,
      { method: "POST" },
    ),
};

export type { DeliveryItem };
