// Content checks for files that the client sent straight to R2.
// One ranged read of the first 64 KiB replaces head(). The JPEG and ISO checks
// reuse that buffer, so one file costs 1 to 3 R2 calls of small size.

import { parseM4aDuration } from "../audio/m4a";
import type { MediaKind } from "../contract";
import { readType, readU32, readU64 } from "../iso/bmff";
import { parseJpegHeader } from "../screenshot/jpeg";
import { parseMp4Duration } from "../video/mp4";
import { mediaKey, sizeAllowed } from "./limits";

// The first read carries the JPEG header, a faststart MP4, and the object
// size plus custom metadata that head() used to return.
const FIRST_READ_BYTES = 65536;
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

// A box span from a header that the first buffer already holds. `index` is the
// header position in the buffer. `position` is the same byte in the file.
// Size 0 means "to the end of the file".
function boxSpanIn(
  bytes: Uint8Array,
  index: number,
  position: number,
  total: number,
): BoxSpan | null {
  const size32 = readU32(bytes, index);
  const type = readType(bytes, index + 4);
  if (size32 === null || type === null) {
    return null;
  }

  let size = size32;
  let headerSize = 8;
  if (size32 === 1) {
    const large = readU64(bytes, index + 8);
    if (large === null) {
      return null;
    }
    size = large;
    headerSize = 16;
  } else if (size32 === 0) {
    size = total - position;
  }

  if (size < headerSize || position + size > total) {
    return null;
  }
  return { type, start: position, size };
}

// True when the first buffer holds the whole header at `start`.
function headerInBuffer(bytes: Uint8Array, start: number): boolean {
  if (start + 8 > bytes.length) {
    return false;
  }
  return readU32(bytes, start) !== 1 || start + 16 <= bytes.length;
}

// One top-level box header at `start`, read from R2. Size 0 means "to the end
// of the file".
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
  return boxSpanIn(header, 0, start, total);
}

// Walk the top-level boxes up to `moov`. The first buffer holds most of the
// common cases. A box past that buffer costs one 16-byte header read.
async function walkTopLevelBoxes(
  bucket: R2Bucket,
  key: string,
  total: number,
  first: Uint8Array,
): Promise<{ ftyp: BoxSpan; moov: BoxSpan } | null> {
  let offset = 0;
  let ftyp: BoxSpan | null = null;
  let moov: BoxSpan | null = null;

  for (let read = 0; read < MAX_TOP_LEVEL_BOXES && offset < total; read += 1) {
    const box = headerInBuffer(first, offset)
      ? boxSpanIn(first, offset, offset, total)
      : await readBoxSpan(bucket, key, offset, total);
    if (box === null) {
      return null;
    }
    // `ftyp` must be the first box in the file.
    if (read === 0 && box.type !== "ftyp") {
      return null;
    }
    if (box.type === "ftyp") {
      if (box.size > FTYP_MAX_BYTES) {
        return null;
      }
      ftyp = box;
    } else if (box.type === "moov") {
      if (box.size > MOOV_MAX_BYTES) {
        return null;
      }
      moov = box;
      break;
    }
    offset += box.size;
  }

  if (ftyp === null || moov === null) {
    return null;
  }
  return { ftyp, moov };
}

// Bytes of one box: a slice of the first buffer, or one range read.
async function readBoxBytes(
  bucket: R2Bucket,
  key: string,
  first: Uint8Array,
  box: BoxSpan,
): Promise<Uint8Array | null> {
  const end = box.start + box.size;
  if (end <= first.length) {
    return first.subarray(box.start, end);
  }
  const bytes = await readRange(bucket, key, box.start, box.size);
  if (bytes === null || bytes.byteLength !== box.size) {
    return null;
  }
  return bytes;
}

// The bytes that the ISO parsers need: `ftyp` and `moov` only.
async function readFtypAndMoov(
  bucket: R2Bucket,
  key: string,
  total: number,
  first: Uint8Array,
): Promise<{ ftyp: Uint8Array; moov: Uint8Array } | null> {
  const spans = await walkTopLevelBoxes(bucket, key, total, first);
  if (spans === null) {
    return null;
  }

  const ftyp = await readBoxBytes(bucket, key, first, spans.ftyp);
  const moov = await readBoxBytes(bucket, key, first, spans.moov);
  if (ftyp === null || moov === null) {
    return null;
  }
  return { ftyp, moov };
}

async function checkJpeg(
  bucket: R2Bucket,
  key: string,
  first: Uint8Array,
  size: number,
): Promise<boolean> {
  if (size < 5) {
    return false;
  }
  if (parseJpegHeader(first) === null) {
    return false;
  }

  // The first buffer holds the whole file when the file fits in one read.
  if (size <= first.length) {
    const end = first.length - 2;
    return first[end] === 0xff && first[end + 1] === 0xd9;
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
  first: Uint8Array,
  kind: "audio" | "video",
): Promise<number | null> {
  const boxes = await readFtypAndMoov(bucket, key, size, first);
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
  const invalid: MediaCheck = { ok: false, error: `invalid:${kind}` };
  // One ranged read returns the size, the metadata, and the header bytes.
  let object: R2ObjectBody | null;
  try {
    object = (await bucket.get(key, {
      range: { offset: 0, length: FIRST_READ_BYTES },
    })) as R2ObjectBody | null;
  } catch (error) {
    // R2 cannot satisfy offset 0 of an empty object (error 10039). An empty
    // file is never valid media, so reject it like the old size check did.
    if (error instanceof Error && error.message.endsWith("(10039)")) {
      return invalid;
    }
    throw error;
  }
  if (object === null) {
    return { ok: false, error: `missing:${kind}` };
  }

  if (!sizeAllowed(kind, object.size)) {
    return invalid;
  }
  if (metaValue(object.customMetadata, "app-id") !== appId) {
    return invalid;
  }
  if (metaValue(object.customMetadata, "report-id") !== reportId) {
    return invalid;
  }

  const first = new Uint8Array(await object.arrayBuffer());

  if (kind === "screenshot") {
    return (await checkJpeg(bucket, key, first, object.size)) ? { ok: true } : invalid;
  }

  const seconds = await checkIsoMedia(bucket, key, object.size, first, kind);
  return seconds === null ? invalid : { ok: true, seconds };
}
