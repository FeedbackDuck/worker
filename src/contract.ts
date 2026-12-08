import { parseJpegDimensions } from "./screenshot/jpeg";

// Hand-written validation for the v2 `report` part of the multipart request.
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

export const MEDIA_KINDS = ["screenshot", "audio", "video"] as const;

export type MediaKind = (typeof MEDIA_KINDS)[number];

// Media IDs are 32 lowercase hex characters. They are R2 keys, not secrets.
export type MediaIds = {
  screenshot?: string;
  audio?: string;
  video?: string;
};

export type FeedbackV2 = {
  v: 2;
  appId: string;
  reportId: string;
  installId: string;
  type: FeedbackType;
  title?: string;
  message: string;
  email?: string;
  dictated?: boolean;
  diagnostics: Diagnostics;
  // IDs of files that the client already sent to R2 through POST /v2/uploads.
  media?: MediaIds;
};

export type ReportOptions = {
  // An empty message is valid only when the request carries an audio or video part.
  hasAudio: boolean;
  hasVideo: boolean;
};

export type ParseResult = { ok: true; value: FeedbackV2 } | { ok: false; error: string };

const APP_ID_MAX = 64;
const TITLE_MAX = 120;
const MESSAGE_MAX = 5000;
const EMAIL_MAX = 254;
const PLATFORM_FIELD_MAX = 32;
const LOCALE_MAX = 35;
export const SCREENSHOT_MAX_BYTES = 460800;

export const APP_ID_PATTERN = /^[a-z0-9-]+$/;
export const REPORT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const INSTALL_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
export const MEDIA_ID_PATTERN = /^[0-9a-f]{32}$/;
// Conservative on purpose: no markdown or mention characters can pass.
export const EMAIL_PATTERN = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

// Count code points, not UTF-16 units, so limits match JSON Schema.
export function charCount(value: string): number {
  return [...value].length;
}

// Raw JPEG bytes from the screenshot part. Same checks as v1.
export function isScreenshotBytes(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 1 &&
    bytes.byteLength <= SCREENSHOT_MAX_BYTES &&
    parseJpegDimensions(bytes) !== null
  );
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
  "dictated",
  "diagnostics",
  "media",
] as const;

const DIAGNOSTIC_KEYS = ["platform", "osVersion", "appVersion", "build", "locale"] as const;

const MEDIA_KEYS = ["screenshot", "audio", "video"] as const;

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

export type Identity = {
  appId: string;
  reportId: string;
  installId: string;
};

// Shared by the report body and the upload request. Same patterns, same errors.
export function parseIdentity(
  value: Record<string, unknown>,
): { ok: true; value: Identity } | { ok: false; error: string } {
  const { appId, reportId, installId } = value;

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
  // The pattern is case-insensitive. Store one form so the R2 metadata binding
  // compares the same string on upload and on report.
  return { ok: true, value: { appId, reportId: reportId.toLowerCase(), installId } };
}

export type MediaIdsResult =
  | { ok: true; value: MediaIds | undefined }
  | { ok: false; error: string };

// Optional `media` object on a JSON report. A present kind needs a 32-hex ID.
export function parseMediaIds(value: unknown): MediaIdsResult {
  if (value === undefined) {
    return { ok: true, value: undefined };
  }
  if (!isRecord(value)) {
    return { ok: false, error: "invalid:media" };
  }

  const unknown = hasUnknownKey(value, MEDIA_KEYS);
  if (unknown !== null) {
    return { ok: false, error: `unknown_key:media.${unknown}` };
  }

  const media: MediaIds = {};
  for (const kind of MEDIA_KEYS) {
    const id = value[kind];
    if (id === undefined) {
      continue;
    }
    if (!isString(id) || !MEDIA_ID_PATTERN.test(id)) {
      return { ok: false, error: `invalid:media.${kind}` };
    }
    media[kind] = id;
  }

  if (Object.keys(media).length === 0) {
    return { ok: false, error: "invalid:media" };
  }
  return { ok: true, value: media };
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

export function parseReport(body: unknown, options: ReportOptions): ParseResult {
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
  if (body.v !== 2) {
    return { ok: false, error: "invalid:v" };
  }

  const { type, title, message, email, dictated } = body;

  const identity = parseIdentity(body);
  if (!identity.ok) {
    return identity;
  }
  const { appId, reportId, installId } = identity.value;

  if (!isString(type) || !TYPES.includes(type)) {
    return { ok: false, error: "invalid:type" };
  }

  if (title !== undefined) {
    if (!isString(title) || title.length < 1 || charCount(title) > TITLE_MAX) {
      return { ok: false, error: "invalid:title" };
    }
  }

  const media = parseMediaIds(body.media);
  if (!media.ok) {
    return media;
  }
  // A JSON report states its media in `media` instead of in multipart parts.
  const hasAudio = options.hasAudio || media.value?.audio !== undefined;
  const hasVideo = options.hasVideo || media.value?.video !== undefined;

  if (!isString(message)) {
    return { ok: false, error: "invalid:message" };
  }
  const cleanMessage = message.trim();
  if (charCount(cleanMessage) > MESSAGE_MAX) {
    return { ok: false, error: "invalid:message" };
  }
  if (cleanMessage.length < 1 && !hasAudio && !hasVideo) {
    return { ok: false, error: "invalid:message" };
  }

  if (email !== undefined) {
    if (!isString(email) || email.length > EMAIL_MAX || !EMAIL_PATTERN.test(email)) {
      return { ok: false, error: "invalid:email" };
    }
  }

  if (dictated !== undefined && typeof dictated !== "boolean") {
    return { ok: false, error: "invalid:dictated" };
  }

  const diagnostics = parseDiagnostics(body.diagnostics);
  if (!diagnostics.ok) {
    return diagnostics;
  }

  const value: FeedbackV2 = {
    v: 2,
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
  if (dictated !== undefined) {
    value.dictated = dictated;
  }
  if (media.value !== undefined) {
    value.media = media.value;
  }

  return { ok: true, value };
}
