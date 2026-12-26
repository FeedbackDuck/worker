import type { TranslateFn } from "@/i18n";
import type {
  AppRecord,
  ChannelKind,
  ProductRecord,
  ReportDelivery,
  ReportItem,
  ReportStatus,
  ReportType,
  RuleAction,
} from "./types";

export type CountKeyOneMany = {
  one:
    | "common.reportCountOne"
    | "common.destinationCountOne"
    | "common.appCountOne"
    | "common.sendCountOne";
  many:
    | "common.reportCountMany"
    | "common.destinationCountMany"
    | "common.appCountMany"
    | "common.sendCountMany";
};

export function countText(
  t: TranslateFn,
  count: number,
  keys: { one: Parameters<TranslateFn>[0]; many: Parameters<TranslateFn>[0] },
): string {
  return t(count === 1 ? keys.one : keys.many, { count });
}

export const STATUS_KEYS: Record<ReportStatus, Parameters<TranslateFn>[0]> = {
  new: "status.new",
  triaged: "status.triaged",
  in_progress: "status.in_progress",
  resolved: "status.resolved",
  spam: "status.spam",
  archived: "status.archived",
};

export const TYPE_KEYS: Record<ReportType, Parameters<TranslateFn>[0]> = {
  bug: "type.bug",
  idea: "type.idea",
  other: "type.other",
};

export const ACTION_KEYS: Record<RuleAction, Parameters<TranslateFn>[0]> = {
  send: "action.send",
  hold: "action.hold",
  inbox: "action.inbox",
  spam: "action.spam",
};

export const KIND_KEYS: Record<ChannelKind, Parameters<TranslateFn>[0]> = {
  github: "kind.github",
  linear: "kind.linear",
  jira: "kind.jira",
  gitlab: "kind.gitlab",
  webhook: "kind.webhook",
};

const PLATFORM_KEYS: Record<string, Parameters<TranslateFn>[0]> = {
  ios: "platform.ios",
  android: "platform.android",
  web: "platform.web",
  macos: "platform.macos",
  windows: "platform.windows",
  linux: "platform.linux",
  cli: "platform.cli",
};

export function platformLabel(t: TranslateFn, platform: string): string {
  const key = PLATFORM_KEYS[platform];
  return key === undefined ? platform : t(key);
}

export function kindLabel(t: TranslateFn, kind: string): string {
  const key = KIND_KEYS[kind as ChannelKind];
  return key === undefined ? kind : t(key);
}

export function typeLabel(t: TranslateFn, type: ReportType | string): string {
  const key = TYPE_KEYS[type as ReportType];
  return key === undefined ? type : t(key);
}

export function statusLabel(t: TranslateFn, status: ReportStatus): string {
  return t(STATUS_KEYS[status]);
}

const UNKNOWN_RESULT = "delivering";

export function failureText(
  delivery: Pick<ReportDelivery, "channelKind" | "lastHttpStatus" | "lastError" | "status">,
  t: TranslateFn,
): string {
  if (delivery.status === "delivering") return t("failure.delivering");
  if (delivery.status === "pending") return t("failure.pending");
  const known = delivery.lastError;
  if (known !== null) {
    const key = `failure.${known}`;
    const candidate = t(key as Parameters<TranslateFn>[0]);
    if (candidate !== key) return candidate;
  }
  if (delivery.lastHttpStatus !== null && delivery.lastHttpStatus >= 400) {
    return t("common.serviceAnswered", {
      service: kindLabel(t, delivery.channelKind) || t("common.serviceFallback"),
      status: delivery.lastHttpStatus,
    });
  }
  if (delivery.lastError !== null) return delivery.lastError.replaceAll("_", " ");
  return t("failure.failed");
}

export { UNKNOWN_RESULT };

type SendState = Pick<ReportDelivery, "status" | "attemptCount" | "updatedAt">;

export function isFailed({ status, attemptCount, updatedAt }: SendState): boolean {
  const stale = Date.now() - Date.parse(updatedAt) > 10 * 60 * 1000;
  return (
    status === "failed" ||
    (status === "retry_pending" && attemptCount > 0) ||
    ((status === "pending" || status === "delivering" || status === "retry_pending") && stale)
  );
}

export function timeAgo(t: TranslateFn, iso: string, now = Date.now(), locale = "en"): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(iso)) / 1000));
  if (seconds < 60) return t("time.justNow");
  if (seconds < 3600) return t("time.minutesAgo", { count: Math.floor(seconds / 60) });
  if (seconds < 86400) return t("time.hoursAgo", { count: Math.floor(seconds / 3600) });
  if (seconds < 86400 * 30) return t("time.daysAgo", { count: Math.floor(seconds / 86400) });
  return new Date(iso).toLocaleDateString(locale, { dateStyle: "medium" });
}

export function duration(seconds: number | null): string {
  if (seconds === null || seconds <= 0) return "";
  return `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
}

export function shortAppName(app: AppRecord, product: ProductRecord | undefined): string {
  if (product === undefined) return app.name;
  const prefix = `${product.name.toLowerCase()} `;
  return app.name.toLowerCase().startsWith(prefix) ? app.name.slice(prefix.length) : app.name;
}

export function versionText(report: ReportItem, t: TranslateFn): string {
  const { appVersion, build } = report.diagnostics;
  if (!appVersion) return build ? t("text.build", { build }) : "";
  return build ? `${appVersion} (${build})` : appVersion;
}

export function reportTitle(title: string, t: TranslateFn): string {
  return title.trim() === "" ? t("text.noTitle") : title;
}

export function targetText(target: Record<string, unknown>): string {
  for (const key of ["repo", "teamId", "projectKey", "projectId", "url"]) {
    const value = target[key];
    if (typeof value === "string" && value !== "") return value;
  }
  return "";
}
