// Shared JSON parsing and validation helpers for Dashboard /api/* routes.

import { decodeText, readCappedBody } from "../body";
import { errorJson, isJsonContentType } from "../http";

export const API_BODY_MAX_BYTES = 64 * 1024;

export const REPORT_TYPES = ["bug", "idea", "other"] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export const REPORT_STATUSES = [
  "new",
  "triaged",
  "in_progress",
  "resolved",
  "spam",
  "archived",
] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const OPEN_STATUSES: readonly ReportStatus[] = ["new", "triaged", "in_progress"];
// SQL list of the open statuses. Constant text, never user input.
export const OPEN_STATUS_SQL = "('new', 'triaged', 'in_progress')";

export function isOpenStatus(status: string): boolean {
  return (OPEN_STATUSES as readonly string[]).includes(status);
}

export const CHANNEL_KINDS = ["github", "linear", "jira", "gitlab", "webhook"] as const;
export type ChannelKind = (typeof CHANNEL_KINDS)[number];

const APP_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export function isValidAppId(value: unknown): value is string {
  return typeof value === "string" && APP_ID_PATTERN.test(value);
}

export function isReportType(value: unknown): value is ReportType {
  return typeof value === "string" && (REPORT_TYPES as readonly string[]).includes(value);
}

export function isReportStatus(value: unknown): value is ReportStatus {
  return typeof value === "string" && (REPORT_STATUSES as readonly string[]).includes(value);
}

export function isChannelKind(value: unknown): value is ChannelKind {
  return typeof value === "string" && (CHANNEL_KINDS as readonly string[]).includes(value);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateOrigins(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 50) {
    return null;
  }
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.length === 0 || item.length > 256) {
      return null;
    }
    let parsed: URL;
    try {
      parsed = new URL(item);
    } catch {
      return null;
    }
    if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.origin !== item) {
      return null;
    }
    if (!out.includes(item)) {
      out.push(item);
    }
  }
  return out;
}

export function validateFilterTypes(value: unknown): ReportType[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > REPORT_TYPES.length) {
    return null;
  }
  const out: ReportType[] = [];
  for (const item of value) {
    if (!isReportType(item)) {
      return null;
    }
    if (!out.includes(item)) {
      out.push(item);
    }
  }
  return out;
}

export function parseJsonSafe<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function readJsonBody(request: Request): Promise<Record<string, unknown> | Response> {
  if (!isJsonContentType(request.headers.get("content-type"))) {
    return errorJson(415, "unsupported_media_type");
  }
  const capped = await readCappedBody(request, API_BODY_MAX_BYTES);
  if (capped === "too_large") {
    return errorJson(413, "payload_too_large");
  }
  if (capped === "unreadable") {
    return errorJson(400, "unreadable_body");
  }
  const text = decodeText(capped);
  if (text === null) {
    return errorJson(400, "invalid_utf8");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return errorJson(400, "invalid_json");
  }
  if (!isPlainObject(parsed)) {
    return errorJson(400, "invalid_body");
  }
  return parsed;
}
