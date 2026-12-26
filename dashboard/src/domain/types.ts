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

export type ReportsPage = {
  reports: ReportItem[];
  counts: { open: number; closed: number } | null;
  nextCursor: string | null;
};

export type DeliveriesPage = {
  deliveries: DeliveryItem[];
  nextCursor: string | null;
};
