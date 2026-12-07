// Multipart parsing for POST /v2/feedback. It caps the body, reads the parts,
// and validates each binary part before the handler touches R2 or GitHub.

import { AUDIO_MAX_BYTES, parseM4aDuration } from "./audio/m4a";
import { isScreenshotBytes, SCREENSHOT_MAX_BYTES } from "./contract";
import { parseMp4Duration, VIDEO_MAX_BYTES } from "./video/mp4";

export const REPORT_MAX_BYTES = 16384;
// The report and the multipart framing share this budget.
export const FRAMING_MAX_BYTES = 65536;
// Computed from the part caps, not a fixed number.
export const MAX_BODY_BYTES =
  SCREENSHOT_MAX_BYTES + AUDIO_MAX_BYTES + VIDEO_MAX_BYTES + FRAMING_MAX_BYTES;

export type MultipartParts = {
  reportText: string;
  screenshot: Uint8Array | undefined;
  audio: Uint8Array | undefined;
  audioSeconds: number | undefined;
  video: Uint8Array | undefined;
  videoSeconds: number | undefined;
};

export type MultipartResult =
  | { ok: true; value: MultipartParts }
  | { ok: false; status: number; error: string };

const TOO_LARGE: MultipartResult = { ok: false, status: 413, error: "payload_too_large" };
const BAD_BODY: MultipartResult = { ok: false, status: 400, error: "invalid_body" };
const BAD_MULTIPART: MultipartResult = { ok: false, status: 400, error: "invalid_multipart" };

const PART_NAMES = ["report", "screenshot", "audio", "video"] as const;

type PartName = (typeof PART_NAMES)[number];

export function isMultipartContentType(value: string | null): boolean {
  if (value === null) {
    return false;
  }
  const mediaType = value.split(";")[0]?.trim().toLowerCase();
  return mediaType === "multipart/form-data";
}

// Check the declared size first. Then stream and stop at the cap, so a chunked
// body with no Content-Length is never fully buffered.
async function readCapped(request: Request): Promise<Uint8Array | "too_large" | "unreadable"> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const size = Number(declared);
    if (Number.isFinite(size) && size > MAX_BODY_BYTES) {
      return "too_large";
    }
  }
  if (request.body === null) {
    return new Uint8Array(0);
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        return "too_large";
      }
      chunks.push(value);
    }
  } catch {
    return "unreadable";
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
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

  const raw = await readCapped(request);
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
  let video: Uint8Array | undefined;
  let videoSeconds: number | undefined;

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

    if (allowed === "audio") {
      if (mediaType !== "audio/mp4") {
        return { ok: false, status: 400, error: "invalid:audio" };
      }
      const seconds = parseM4aDuration(bytes);
      if (seconds === null) {
        return { ok: false, status: 400, error: "invalid:audio" };
      }
      audio = bytes;
      audioSeconds = seconds;
      continue;
    }

    if (allowed === "video") {
      if (mediaType !== "video/mp4") {
        return { ok: false, status: 400, error: "invalid:video" };
      }
      const seconds = parseMp4Duration(bytes);
      if (seconds === null) {
        return { ok: false, status: 400, error: "invalid:video" };
      }
      video = bytes;
      videoSeconds = seconds;
    }
  }

  if (reportText === undefined) {
    return { ok: false, status: 400, error: "missing:report" };
  }
  if (new TextEncoder().encode(reportText).byteLength > REPORT_MAX_BYTES) {
    return TOO_LARGE;
  }

  return {
    ok: true,
    value: { reportText, screenshot, audio, audioSeconds, video, videoSeconds },
  };
}
