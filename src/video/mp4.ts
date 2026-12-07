// Pure ISO base media file (MP4) header parser for the screen video part.
// It checks the `ftyp` box, walks `moov/trak/mdia/minf/stbl/stsd` for an
// `avc1` (H.264) sample entry, and reads the duration from `mvhd`.
// It does not decode video.

import { type Box, findChildBox, readBox, readMvhdSeconds, readType, readU32 } from "../iso/bmff";

export const VIDEO_MAX_BYTES = 4194304;
export const VIDEO_MAX_DURATION_SECONDS = 32;

const SAMPLE_ENTRY = "avc1";

function hasFtyp(bytes: Uint8Array): boolean {
  return bytes.length >= 12 && readType(bytes, 4) === "ftyp";
}

// stsd payload: 4 bytes of version and flags, then the entry count, then the
// sample entry boxes. A truncated list cannot contain a valid entry.
function hasAvc1SampleEntry(bytes: Uint8Array, stsd: Box): boolean {
  const payload = stsd.start + stsd.headerSize;
  const end = stsd.start + stsd.size;
  if (payload + 8 > end) {
    return false;
  }
  const count = readU32(bytes, payload + 4);
  if (count === null) {
    return false;
  }

  let pos = payload + 8;
  for (let index = 0; index < count && pos < end; index += 1) {
    const entry = readBox(bytes, pos, end);
    if (entry === null) {
      return false;
    }
    if (entry.type === SAMPLE_ENTRY) {
      return true;
    }
    pos += entry.size;
  }
  return false;
}

// One track holds one video sample description. Audio tracks stay valid but
// have no `avc1` entry, so keep looking for another track.
function hasAvc1Track(bytes: Uint8Array, moov: Box): boolean {
  const limit = moov.start + moov.size;
  let pos = moov.start + moov.headerSize;
  while (pos < limit) {
    const trak = readBox(bytes, pos, limit);
    if (trak === null) {
      return false;
    }
    if (trak.type === "trak") {
      const mdia = findChildBox(bytes, trak, "mdia");
      const minf = mdia === null ? null : findChildBox(bytes, mdia, "minf");
      const stbl = minf === null ? null : findChildBox(bytes, minf, "stbl");
      const stsd = stbl === null ? null : findChildBox(bytes, stbl, "stsd");
      if (stsd !== null && hasAvc1SampleEntry(bytes, stsd)) {
        return true;
      }
    }
    pos += trak.size;
  }
  return false;
}

function findMoov(bytes: Uint8Array): Box | null {
  let pos = 0;
  while (pos < bytes.length) {
    const box = readBox(bytes, pos, bytes.length);
    if (box === null) {
      return null;
    }
    if (box.type === "moov") {
      return box;
    }
    pos += box.size;
  }
  return null;
}

/**
 * Return the duration in seconds for a valid H.264 .mp4 screen video, or null
 * when the bytes fail any check: size cap, `ftyp` box, box layout, bounds,
 * `avc1` sample entry, timescale, or a duration over 32 seconds.
 */
export function parseMp4Duration(bytes: Uint8Array): number | null {
  if (bytes.length < 12 || bytes.length > VIDEO_MAX_BYTES || !hasFtyp(bytes)) {
    return null;
  }

  const moov = findMoov(bytes);
  if (moov === null || !hasAvc1Track(bytes, moov)) {
    return null;
  }

  const mvhd = findChildBox(bytes, moov, "mvhd");
  if (mvhd === null) {
    return null;
  }

  const seconds = readMvhdSeconds(bytes, mvhd);
  if (seconds === null || seconds > VIDEO_MAX_DURATION_SECONDS) {
    return null;
  }
  return seconds;
}
