// Multipart parsing for POST /v2/feedback. It caps the body, reads the parts,
// and validates each binary part before the handler touches R2 or GitHub.
// The v4 multipart path carries a screenshot and a voice note only. A client
// that wants to send a screen video uses POST /v2/uploads and a JSON report.

import { AUDIO_MAX_BYTES, parseM4aDuration } from "./audio/m4a";
import { readCappedBody } from "./body";
import { isScreenshotBytes, SCREENSHOT_MAX_BYTES } from "./contract";

export const REPORT_MAX_BYTES = 16384;
// The report and the multipart framing share this budget.
export const FRAMING_MAX_BYTES = 65536;
// Computed from the part caps, not a fixed number.
export const MAX_BODY_BYTES = SCREENSHOT_MAX_BYTES + AUDIO_MAX_BYTES + FRAMING_MAX_BYTES;

export type MultipartParts = {
  reportText: string;
  screenshot: Uint8Array | undefined;
  audio: Uint8Array | undefined;
  audioSeconds: number | undefined;
};

export type MultipartResult =
  | { ok: true; value: MultipartParts }
  | { ok: false; status: number; error: string };

const TOO_LARGE: MultipartResult = { ok: false, status: 413, error: "payload_too_large" };
const BAD_BODY: MultipartResult = { ok: false, status: 400, error: "invalid_body" };
const BAD_MULTIPART: MultipartResult = { ok: false, status: 400, error: "invalid_multipart" };

const PART_NAMES = ["report", "screenshot", "audio"] as const;

type PartName = (typeof PART_NAMES)[number];

export function isMultipartContentType(value: string | null): boolean {
  if (value === null) {
    return false;
  }
  const mediaType = value.split(";")[0]?.trim().toLowerCase();
  return mediaType === "multipart/form-data";
}

function partName(name: string): PartName | null {
  for (const allowed of PART_NAMES) {
    if (name === allowed) {
      return allowed;
    }
  }
  return null;
}

async function readFileBytes(value: File): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await value.arrayBuffer());
  } catch {
    return null;
  }
}

export async function parseMultipart(request: Request): Promise<MultipartResult> {
  const contentType = request.headers.get("content-type");
  if (contentType === null) {
    return BAD_MULTIPART;
  }

  const raw = await readCappedBody(request, MAX_BODY_BYTES);
  if (raw === "too_large") {
    return TOO_LARGE;
  }
  if (raw === "unreadable") {
    return BAD_BODY;
  }

  let form: FormData;
  try {
    form = await new Response(raw, { headers: { "content-type": contentType } }).formData();
  } catch {
    return BAD_MULTIPART;
  }

  const seen = new Set<PartName>();
  let reportText: string | undefined;
  let screenshot: Uint8Array | undefined;
  let audio: Uint8Array | undefined;
  let audioSeconds: number | undefined;

  for (const [name, value] of form.entries()) {
    const allowed = partName(name);
    if (allowed === null) {
      return { ok: false, status: 400, error: "unknown_part" };
    }
    if (seen.has(allowed)) {
      return { ok: false, status: 400, error: `duplicate_part:${allowed}` };
    }
    seen.add(allowed);

    if (allowed === "report") {
      if (typeof value !== "string") {
        return { ok: false, status: 400, error: "invalid:report" };
      }
      reportText = value;
      continue;
    }

    if (typeof value === "string") {
      return { ok: false, status: 400, error: `invalid:${allowed}` };
    }

    const bytes = await readFileBytes(value);
    if (bytes === null) {
      return { ok: false, status: 400, error: `invalid:${allowed}` };
    }

    const mediaType = value.type.toLowerCase();
    if (allowed === "screenshot") {
      if (mediaType !== "image/jpeg" || !isScreenshotBytes(bytes)) {
        return { ok: false, status: 400, error: "invalid:screenshot" };
      }
      screenshot = bytes;
      continue;
    }

    if (mediaType !== "audio/mp4") {
      return { ok: false, status: 400, error: "invalid:audio" };
    }
    const seconds = parseM4aDuration(bytes);
    if (seconds === null) {
      return { ok: false, status: 400, error: "invalid:audio" };
    }
    audio = bytes;
    audioSeconds = seconds;
  }

  if (reportText === undefined) {
    return { ok: false, status: 400, error: "missing:report" };
  }
  if (new TextEncoder().encode(reportText).byteLength > REPORT_MAX_BYTES) {
    return TOO_LARGE;
  }

  return {
    ok: true,
    value: { reportText, screenshot, audio, audioSeconds },
  };
}
