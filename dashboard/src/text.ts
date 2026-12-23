// Names, times, and plain-language texts that more than one view uses.

import {
  ApiError,
  type AppRecord,
  type ProductRecord,
  type ReportDelivery,
  type ReportItem,
  type ReportStatus,
  type RuleAction,
  type RuleCondition,
} from "./api";

export const STATUS_TEXT: Record<ReportStatus, string> = {
  new: "New",
  triaged: "Triaged",
  in_progress: "In progress",
  resolved: "Resolved",
  spam: "Spam",
  archived: "Archived",
};

export const KIND_TEXT: Record<string, string> = {
  github: "GitHub",
  linear: "Linear",
  jira: "Jira",
  gitlab: "GitLab",
  webhook: "Webhook",
};

export const PLATFORM_TEXT: Record<string, string> = {
  ios: "iOS",
  android: "Android",
  web: "Web",
  macos: "macOS",
  windows: "Windows",
  linux: "Linux",
  cli: "CLI",
};

export const TYPE_TEXT = { bug: "Bug", idea: "Idea", other: "Other" } as const;

export const ACTION_TEXT: Record<RuleAction, string> = {
  send: "Send to destinations",
  hold: "Hold for approval",
  inbox: "Keep in the inbox",
  spam: "Mark as spam",
};

const ERROR_TEXT: Record<string, string> = {
  confirm_required: "This app has reports now. Type the app ID to confirm.",
  connection_in_use: "A destination uses this connection. Delete that destination first.",
  cannot_delete_env_default: "The Worker settings own this connection. You cannot delete it here.",
  app_already_exists: "This app ID already exists.",
  invalid_app_id: "Use lowercase letters, numbers, and hyphens for the app ID.",
  invalid_origins: "Each origin must look like https://example.com.",
  invalid_channel_ids: "A selected destination does not exist now. Select the destinations again.",
  invalid_conditions: "Complete each condition.",
  no_destination: "This app has no active destination for this report. Add one in Routing.",
  nothing_to_send:
    "This report has nothing to send. It is already sent, linked, or marked as spam.",
  delivery_exists: "This report already has a send to this destination.",
  different_product: "Both reports must come from the same product.",
  same_report: "A report cannot repeat itself.",
  rules_changed: "The rules changed in another window. Reload and try again.",
  rule_limit_reached: "This list has the maximum of 30 rules.",
  channel_limit_reached: "This app has the maximum of 10 destinations.",
  vault_not_configured: "Set ENCRYPTION_KEY before you save a secret.",
  not_found: "This item does not exist now.",
  unauthorized: "Your session ended. Reload the page and sign in.",
};

export function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    return (
      ERROR_TEXT[error.code] ??
      `The request failed: ${error.code.replaceAll("_", " ")} (${error.status}).`
    );
  }
  return "The server did not answer. Check your connection and try again.";
}

const UNKNOWN_RESULT = "The send stopped without an answer. Look in the other tool, then retry";

const FAILURE_TEXT: Record<string, string> = {
  channel_deleted: "The destination does not exist now",
  secret_decrypt_failed: "ENCRYPTION_KEY does not match the saved secret",
  github_auth_not_configured: "GitHub access is not set up",
  invalid_github_repo: "The repository name is not valid",
  public_repo_empty_message: "Empty reports do not go to a public repository",
  adapter_crashed: UNKNOWN_RESULT,
  linked_duplicate: "The original report covers this problem",
};

export function failureText(
  delivery: Pick<ReportDelivery, "channelKind" | "lastHttpStatus" | "lastError" | "status">,
): string {
  if (delivery.status === "delivering") return UNKNOWN_RESULT;
  if (delivery.status === "pending") return "The send did not start";
  const known = FAILURE_TEXT[delivery.lastError ?? ""];
  if (known !== undefined) return known;
  if (delivery.lastHttpStatus !== null && delivery.lastHttpStatus >= 400) {
    return `${KIND_TEXT[delivery.channelKind] ?? "The service"} answered ${delivery.lastHttpStatus}`;
  }
  if (delivery.lastError !== null) return delivery.lastError.replaceAll("_", " ");
  return "The send failed";
}

type SendState = Pick<ReportDelivery, "status" | "attemptCount" | "updatedAt">;

// The same rule as FAILED_DELIVERY_SQL in the Worker. A queued send has no attempt yet.
export function isFailed({ status, attemptCount, updatedAt }: SendState): boolean {
  const stale = Date.now() - Date.parse(updatedAt) > 10 * 60 * 1000;
  return (
    status === "failed" ||
    (status === "retry_pending" && attemptCount > 0) ||
    ((status === "pending" || status === "delivering" || status === "retry_pending") && stale)
  );
}

export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(iso)) / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 86400 * 30) return `${Math.floor(seconds / 86400)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });
}

export function duration(seconds: number | null): string {
  if (seconds === null || seconds <= 0) return "";
  return `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
}

// "FolderPush iOS" shows as "iOS" below the product "FolderPush".
export function shortAppName(app: AppRecord, product: ProductRecord | undefined): string {
  if (product === undefined) return app.name;
  const prefix = `${product.name.toLowerCase()} `;
  return app.name.toLowerCase().startsWith(prefix) ? app.name.slice(prefix.length) : app.name;
}

export function versionText(report: ReportItem): string {
  const { appVersion, build } = report.diagnostics;
  if (!appVersion) return build ? `build ${build}` : "";
  return build ? `${appVersion} (${build})` : appVersion;
}

export function reportTitle(title: string): string {
  return title.trim() === "" ? "(no title)" : title;
}

export function targetText(target: Record<string, unknown>): string {
  for (const key of ["repo", "teamId", "projectKey", "projectId", "url"]) {
    const value = target[key];
    if (typeof value === "string" && value !== "") return value;
  }
  return "";
}

const plural = (count: number, one: string, many = `${one}s`) => (count === 1 ? one : many);
export const countText = (count: number, one: string, many?: string) =>
  `${count} ${plural(count, one, many)}`;

// Rule editor fields. The operators and values match the Worker validation.
export type FieldSpec = {
  label: string;
  ops: Record<string, string>;
  values?: Record<string, string>;
  input?: { type: "text" | "number"; placeholder: string };
};

export const RULE_FIELDS: Record<string, FieldSpec> = {
  type: { label: "Type", ops: { is: "is", is_not: "is not" }, values: TYPE_TEXT },
  platform: { label: "Platform", ops: { is: "is", is_not: "is not" }, values: PLATFORM_TEXT },
  message: {
    label: "Message",
    ops: {
      contains: "contains",
      not_contains: "does not contain",
      is_empty: "is empty",
      is_not_empty: "is not empty",
    },
    input: { type: "text", placeholder: "Text in the title or message" },
  },
  email: { label: "Email", ops: { is_empty: "is missing", is_not_empty: "is present" } },
  media: {
    label: "Report",
    ops: { has: "has a", has_not: "has no" },
    values: { screenshot: "screenshot", voice: "voice note", video: "screen video" },
  },
  videoSeconds: {
    label: "Video length",
    ops: { below: "is shorter than", at_least: "is at least" },
    input: { type: "number", placeholder: "Seconds" },
  },
  appVersion: {
    label: "App version",
    ops: { is: "is", below: "is older than", at_least: "is at least" },
    input: { type: "text", placeholder: "1.18.2" },
  },
};

export const needsValue = (op: string) => op !== "is_empty" && op !== "is_not_empty";

export function conditionText(condition: RuleCondition): string {
  const spec = RULE_FIELDS[condition.field];
  if (spec === undefined) return condition.field;
  const parts = [spec.label.toLowerCase(), spec.ops[condition.op] ?? condition.op];
  if (needsValue(condition.op)) {
    const value = String(condition.value ?? "");
    parts.push((spec.values?.[value] ?? value) + (condition.field === "videoSeconds" ? "s" : ""));
  }
  return parts.join(" ");
}
