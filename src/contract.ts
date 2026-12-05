import { parseJpegDimensions } from "./screenshot/jpeg";

// Hand-written validation for the v1 feedback request body.
// No runtime dependencies. Unknown keys are rejected on purpose.

export type FeedbackType = "bug" | "idea" | "other";

export type Platform = "ios" | "android" | "web" | "macos" | "windows" | "linux" | "cli";

export type Diagnostics = {
  platform: Platform;
  osVersion: string;
  appVersion: string;
  build: string;
  locale: string;
};

export type FeedbackV1 = {
  v: 1;
  appId: string;
  reportId: string;
  installId: string;
  type: FeedbackType;
  title?: string;
  message: string;
  email?: string;
  screenshot?: Uint8Array;
  diagnostics: Diagnostics;
};

export type ParseResult = { ok: true; value: FeedbackV1 } | { ok: false; error: string };

const APP_ID_MAX = 64;
const TITLE_MAX = 120;
const MESSAGE_MAX = 5000;
const EMAIL_MAX = 254;
const PLATFORM_FIELD_MAX = 32;
const LOCALE_MAX = 35;
export const SCREENSHOT_MAX_BYTES = 460800;
const SCREENSHOT_MAX_BASE64_CHARS = (SCREENSHOT_MAX_BYTES / 3) * 4;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

export const APP_ID_PATTERN = /^[a-z0-9-]+$/;
export const REPORT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const INSTALL_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
// Conservative on purpose: no markdown or mention characters can pass.
export const EMAIL_PATTERN = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

// Count code points, not UTF-16 units, so limits match JSON Schema.
export function charCount(value: string): number {
  return [...value].length;
}

const TYPES: readonly string[] = ["bug", "idea", "other"];
const PLATFORMS: readonly string[] = ["ios", "android", "web", "macos", "windows", "linux", "cli"];

const BODY_KEYS = [
  "v",
  "appId",
  "reportId",
  "installId",
  "type",
  "title",
  "message",
  "email",
  "screenshot",
  "diagnostics",
] as const;

const DIAGNOSTIC_KEYS = ["platform", "osVersion", "appVersion", "build", "locale"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function hasUnknownKey(value: Record<string, unknown>, allowed: readonly string[]): string | null {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      return key;
    }
  }
  return null;
}

// A required, non-empty string with a character cap.
function isRequiredString(value: unknown, max: number): value is string {
  return isString(value) && value.length > 0 && charCount(value) <= max;
}

function parseScreenshot(value: unknown): Uint8Array | null {
  if (!isString(value)) {
    return null;
  }
  if (
    value.length === 0 ||
    value.length > SCREENSHOT_MAX_BASE64_CHARS ||
    value.length % 4 !== 0 ||
    !BASE64_PATTERN.test(value)
  ) {
    return null;
  }

  let binary: string;
  try {
    binary = atob(value);
  } catch {
    return null;
  }

  if (binary.length < 1 || binary.length > SCREENSHOT_MAX_BYTES) {
    return null;
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  if (parseJpegDimensions(bytes) === null) {
    return null;
  }
  return bytes;
}

function parseDiagnostics(
  value: unknown,
): { ok: true; value: Diagnostics } | { ok: false; error: string } {
  if (!isRecord(value)) {
    return { ok: false, error: "invalid:diagnostics" };
  }

  const unknown = hasUnknownKey(value, DIAGNOSTIC_KEYS);
  if (unknown !== null) {
    return { ok: false, error: `unknown_key:diagnostics.${unknown}` };
  }

  const { platform, osVersion, appVersion, build, locale } = value;

  if (!isString(platform) || !PLATFORMS.includes(platform)) {
    return { ok: false, error: "invalid:diagnostics.platform" };
  }
  if (!isRequiredString(osVersion, PLATFORM_FIELD_MAX)) {
    return { ok: false, error: "invalid:diagnostics.osVersion" };
  }
  if (!isRequiredString(appVersion, PLATFORM_FIELD_MAX)) {
    return { ok: false, error: "invalid:diagnostics.appVersion" };
  }
  if (!isRequiredString(build, PLATFORM_FIELD_MAX)) {
    return { ok: false, error: "invalid:diagnostics.build" };
  }
  if (!isRequiredString(locale, LOCALE_MAX)) {
    return { ok: false, error: "invalid:diagnostics.locale" };
  }

  return {
    ok: true,
    value: {
      platform: platform as Platform,
      osVersion,
      appVersion,
      build,
      locale,
    },
  };
}

export function parseFeedback(body: unknown): ParseResult {
  if (!isRecord(body)) {
    return { ok: false, error: "invalid:body" };
  }

  const unknown = hasUnknownKey(body, BODY_KEYS);
  if (unknown !== null) {
    return { ok: false, error: `unknown_key:${unknown}` };
  }

  if (!("v" in body)) {
    return { ok: false, error: "missing:v" };
  }
  if (body.v !== 1) {
    return { ok: false, error: "invalid:v" };
  }

  const { appId, reportId, installId, type, title, message, email, screenshot } = body;

  if (!isString(appId) || appId.length > APP_ID_MAX || !APP_ID_PATTERN.test(appId)) {
    return { ok: false, error: "invalid:appId" };
  }
  if (!isString(reportId) || !REPORT_ID_PATTERN.test(reportId)) {
    return { ok: false, error: "invalid:reportId" };
  }
  if (
    !isString(installId) ||
    installId.length < 16 ||
    installId.length > 64 ||
    !INSTALL_ID_PATTERN.test(installId)
  ) {
    return { ok: false, error: "invalid:installId" };
  }
  if (!isString(type) || !TYPES.includes(type)) {
    return { ok: false, error: "invalid:type" };
  }

  if (title !== undefined) {
    if (!isString(title) || title.length < 1 || charCount(title) > TITLE_MAX) {
      return { ok: false, error: "invalid:title" };
    }
  }

  if (!isString(message)) {
    return { ok: false, error: "invalid:message" };
  }
  const cleanMessage = message.trim();
  if (cleanMessage.length < 1 || charCount(cleanMessage) > MESSAGE_MAX) {
    return { ok: false, error: "invalid:message" };
  }

  if (email !== undefined) {
    if (!isString(email) || email.length > EMAIL_MAX || !EMAIL_PATTERN.test(email)) {
      return { ok: false, error: "invalid:email" };
    }
  }

  const diagnostics = parseDiagnostics(body.diagnostics);
  if (!diagnostics.ok) {
    return diagnostics;
  }

  let screenshotBytes: Uint8Array | undefined;
  if (screenshot !== undefined) {
    screenshotBytes = parseScreenshot(screenshot) ?? undefined;
    if (screenshotBytes === undefined) {
      return { ok: false, error: "invalid:screenshot" };
    }
  }

  const value: FeedbackV1 = {
    v: 1,
    appId,
    reportId,
    installId,
    type: type as FeedbackType,
    message: cleanMessage,
    diagnostics: diagnostics.value,
  };
  if (title !== undefined) {
    value.title = title;
  }
  if (email !== undefined) {
    value.email = email;
  }
  if (screenshotBytes !== undefined) {
    value.screenshot = screenshotBytes;
  }

  return { ok: true, value };
}
