// Content checks for files that the client sent straight to R2.
// Each check uses head() plus small range reads. It never reads the whole
// object, so a 4 MB video costs a few hundred bytes of CPU.

import { parseM4aDuration } from "../audio/m4a";
import type { MediaKind } from "../contract";
import { readType, readU32, readU64 } from "../iso/bmff";
import { parseJpegHeader } from "../screenshot/jpeg";
import { parseMp4Duration } from "../video/mp4";
import { mediaKey, sizeAllowed } from "./limits";

// A JPEG puts SOI and the SOF marker inside its first segments.
const HEADER_WINDOW_BYTES = 65536;
// A box header is 8 bytes, or 16 bytes when it carries a 64-bit size.
const BOX_HEADER_BYTES = 16;
// Android MediaMuxer writes `moov` last. Walk to a bounded depth only.
const MAX_TOP_LEVEL_BOXES = 16;
const MOOV_MAX_BYTES = 524288;
const FTYP_MAX_BYTES = 4096;

export type MediaCheck = { ok: true; seconds?: number } | { ok: false; error: string };

type BoxSpan = {
  type: string;
  start: number;
  size: number;
};

// The S3 API lowercases meta keys. The Workers binding keeps the given case.
function metaValue(metadata: Record<string, string> | undefined, name: string): string | undefined {
  if (metadata === undefined) {
    return undefined;
  }
  const value = metadata[name];
  if (value !== undefined) {
    return value;
  }
  const camel = name.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
  return metadata[camel];
}

async function readRange(
  bucket: R2Bucket,
  key: string,
  offset: number,
  length: number,
): Promise<Uint8Array | null> {
  const object = await bucket.get(key, { range: { offset, length } });
  if (object === null) {
    return null;
  }
  return new Uint8Array(await object.arrayBuffer());
}

// One top-level box header at `start`. Size 0 means "to the end of the file".
async function readBoxSpan(
  bucket: R2Bucket,
  key: string,
  start: number,
  total: number,
): Promise<BoxSpan | null> {
  if (start + 8 > total) {
    return null;
  }
  const header = await readRange(bucket, key, start, BOX_HEADER_BYTES);
  if (header === null || header.byteLength < 8) {
    return null;
  }

  const size32 = readU32(header, 0);
  const type = readType(header, 4);
  if (size32 === null || type === null) {
    return null;
  }

  let size = size32;
  let headerSize = 8;
  if (size32 === 1) {
    if (header.byteLength < 16) {
      return null;
    }
    const large = readU64(header, 8);
    if (large === null) {
      return null;
    }
    size = large;
    headerSize = 16;
  } else if (size32 === 0) {
    size = total - start;
  }

  if (size < headerSize || start + size > total) {
    return null;
  }
  return { type, start, size };
}

// The bytes that the ISO parsers need: `ftyp` and `moov` only.
async function readFtypAndMoov(
  bucket: R2Bucket,
  key: string,
  total: number,
): Promise<{ ftyp: Uint8Array; moov: Uint8Array } | null> {
  let offset = 0;
  let ftyp: BoxSpan | null = null;
  let moov: BoxSpan | null = null;

  for (let index = 0; index < MAX_TOP_LEVEL_BOXES && offset < total; index += 1) {
    const box = await readBoxSpan(bucket, key, offset, total);
    if (box === null) {
      return null;
    }
    // `ftyp` must be the first box in the file.
    if (index === 0 && box.type !== "ftyp") {
      return null;
    }
    if (box.type === "ftyp") {
      if (box.size > FTYP_MAX_BYTES) {
        return null;
      }
      ftyp = box;
    } else if (box.type === "moov") {
      moov = box;
      break;
    }
    offset += box.size;
  }

  if (ftyp === null || moov === null) {
    return null;
  }
  if (moov.size > MOOV_MAX_BYTES) {
    return null;
  }

  const ftypBytes = await readRange(bucket, key, ftyp.start, ftyp.size);
  const moovBytes = await readRange(bucket, key, moov.start, moov.size);
  if (ftypBytes === null || moovBytes === null) {
    return null;
  }
  if (ftypBytes.byteLength !== ftyp.size || moovBytes.byteLength !== moov.size) {
    return null;
  }
  return { ftyp: ftypBytes, moov: moovBytes };
}

async function checkJpeg(bucket: R2Bucket, key: string, size: number): Promise<boolean> {
  if (size < 5) {
    return false;
  }

  const head = await readRange(bucket, key, 0, Math.min(size, HEADER_WINDOW_BYTES));
  if (head === null || parseJpegHeader(head) === null) {
    return false;
  }

  const tail = await readRange(bucket, key, size - 2, 2);
  if (tail === null || tail.byteLength !== 2) {
    return false;
  }
  return tail[0] === 0xff && tail[1] === 0xd9;
}

// Duration in seconds from `mvhd`, or null when any check fails.
async function checkIsoMedia(
  bucket: R2Bucket,
  key: string,
  size: number,
  kind: "audio" | "video",
): Promise<number | null> {
  const boxes = await readFtypAndMoov(bucket, key, size);
  if (boxes === null) {
    return null;
  }

  const joined = new Uint8Array(boxes.ftyp.byteLength + boxes.moov.byteLength);
  joined.set(boxes.ftyp, 0);
  joined.set(boxes.moov, boxes.ftyp.byteLength);

  return kind === "audio" ? parseM4aDuration(joined) : parseMp4Duration(joined);
}

/**
 * Prove that one uploaded object is present, belongs to this report, and holds
 * media that passes the same checks as the multipart path. The caller deletes
 * the object on a failure and rejects the report.
 */
export async function checkMediaObject(
  bucket: R2Bucket,
  kind: MediaKind,
  id: string,
  appId: string,
  reportId: string,
): Promise<MediaCheck> {
  const key = mediaKey(kind, id);
  const head = await bucket.head(key);
  if (head === null) {
    return { ok: false, error: `missing:${kind}` };
  }

  const invalid: MediaCheck = { ok: false, error: `invalid:${kind}` };
  if (!sizeAllowed(kind, head.size)) {
    return invalid;
  }
  if (metaValue(head.customMetadata, "app-id") !== appId) {
    return invalid;
  }
  if (metaValue(head.customMetadata, "report-id") !== reportId) {
    return invalid;
  }

  if (kind === "screenshot") {
    return (await checkJpeg(bucket, key, head.size)) ? { ok: true } : invalid;
  }

  const seconds = await checkIsoMedia(bucket, key, head.size, kind);
  return seconds === null ? invalid : { ok: true, seconds };
}
