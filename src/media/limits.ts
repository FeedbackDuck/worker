// Media kinds, byte caps, and key layout for stored media.
// One source of truth for POST /v2/uploads, POST /v2/feedback, and the
// GET and HEAD serve routes.

import { AUDIO_MAX_BYTES } from "../audio/m4a";
import { type MediaKind, SCREENSHOT_MAX_BYTES } from "../contract";
import { VIDEO_MAX_BYTES } from "../video/mp4";

export type MediaSpec = {
  // Exact content type that the client sends and R2 signs.
  contentType: string;
  minBytes: number;
  maxBytes: number;
  extension: string;
  // R2 key prefix. The serve route prefix is the short form for the URL.
  keyPrefix: string;
  servePrefix: string;
};

export const MEDIA_SPEC: Record<MediaKind, MediaSpec> = {
  screenshot: {
    contentType: "image/jpeg",
    minBytes: 1,
    maxBytes: SCREENSHOT_MAX_BYTES,
    extension: "jpg",
    keyPrefix: "shots",
    servePrefix: "s",
  },
  audio: {
    contentType: "audio/mp4",
    minBytes: 1,
    maxBytes: AUDIO_MAX_BYTES,
    extension: "m4a",
    keyPrefix: "voice",
    servePrefix: "a",
  },
  video: {
    contentType: "video/mp4",
    minBytes: 1,
    maxBytes: VIDEO_MAX_BYTES,
    extension: "mp4",
    keyPrefix: "video",
    servePrefix: "v",
  },
};

export function specFor(kind: MediaKind): MediaSpec {
  return MEDIA_SPEC[kind];
}

// Final R2 key. It has no pending prefix, so the serve routes work at once.
export function mediaKey(kind: MediaKind, id: string): string {
  const spec = specFor(kind);
  return `${spec.keyPrefix}/${id}.${spec.extension}`;
}

// Path on the public media origin.
export function mediaPath(kind: MediaKind, id: string): string {
  const spec = specFor(kind);
  return `/v2/${spec.servePrefix}/${id}.${spec.extension}`;
}

export function mediaHref(baseOrigin: string, kind: MediaKind, id: string): string {
  return `${baseOrigin}${mediaPath(kind, id)}`;
}

// True when the size sits inside the cap for this kind.
export function sizeAllowed(kind: MediaKind, size: number): boolean {
  const spec = specFor(kind);
  return Number.isSafeInteger(size) && size >= spec.minBytes && size <= spec.maxBytes;
}
