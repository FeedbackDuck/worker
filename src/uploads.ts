// Request body for POST /v2/uploads. The client asks for one presigned PUT URL
// per file before it sends the report. Hand-written validation, like the report.

import { MEDIA_KINDS, type MediaKind, parseIdentity } from "./contract";
import { sizeAllowed, specFor } from "./media/limits";

export const UPLOADS_MAX_BYTES = 16384;
export const UPLOADS_MAX_FILES = 3;

export type UploadFile = {
  kind: MediaKind;
  size: number;
  type: string;
};

export type UploadsRequest = {
  appId: string;
  installId: string;
  reportId: string;
  files: UploadFile[];
};

export type UploadsParseResult =
  | { ok: true; value: UploadsRequest }
  | { ok: false; status: number; error: string };

const UPLOADS_KEYS = ["v", "appId", "installId", "reportId", "files"] as const;
const FILE_KEYS = ["kind", "size", "type"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasUnknownKey(value: Record<string, unknown>, allowed: readonly string[]): string | null {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      return key;
    }
  }
  return null;
}

function isMediaKind(value: unknown): value is MediaKind {
  return typeof value === "string" && (MEDIA_KINDS as readonly string[]).includes(value);
}

function parseFile(
  value: unknown,
  seen: Set<MediaKind>,
): { ok: true; value: UploadFile } | { ok: false; error: string } {
  if (!isRecord(value)) {
    return { ok: false, error: "invalid:files" };
  }

  const unknown = hasUnknownKey(value, FILE_KEYS);
  if (unknown !== null) {
    return { ok: false, error: `unknown_key:files.${unknown}` };
  }

  const { kind, size, type } = value;
  if (!isMediaKind(kind)) {
    return { ok: false, error: "invalid:files" };
  }
  if (seen.has(kind)) {
    return { ok: false, error: `duplicate:${kind}` };
  }
  seen.add(kind);

  const spec = specFor(kind);
  if (typeof type !== "string" || type !== spec.contentType) {
    return { ok: false, error: `invalid:${kind}` };
  }
  if (typeof size !== "number" || !sizeAllowed(kind, size)) {
    return { ok: false, error: `invalid:${kind}` };
  }

  return { ok: true, value: { kind, size, type } };
}

export function parseUploadsRequest(body: unknown): UploadsParseResult {
  if (!isRecord(body)) {
    return { ok: false, status: 400, error: "invalid:body" };
  }

  const unknown = hasUnknownKey(body, UPLOADS_KEYS);
  if (unknown !== null) {
    return { ok: false, status: 400, error: `unknown_key:${unknown}` };
  }

  if (!("v" in body)) {
    return { ok: false, status: 400, error: "missing:v" };
  }
  if (body.v !== 2) {
    return { ok: false, status: 400, error: "invalid:v" };
  }

  const identity = parseIdentity(body);
  if (!identity.ok) {
    return { ok: false, status: 400, error: identity.error };
  }

  const rawFiles = body.files;
  if (!Array.isArray(rawFiles) || rawFiles.length < 1 || rawFiles.length > UPLOADS_MAX_FILES) {
    return { ok: false, status: 400, error: "invalid:files" };
  }

  const seen = new Set<MediaKind>();
  const files: UploadFile[] = [];
  for (const entry of rawFiles) {
    const file = parseFile(entry, seen);
    if (!file.ok) {
      return { ok: false, status: 400, error: file.error };
    }
    files.push(file.value);
  }

  return {
    ok: true,
    value: { ...identity.value, files },
  };
}
