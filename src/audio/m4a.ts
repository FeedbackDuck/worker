// Pure ISO base media file (M4A) header parser. Walks top-level boxes to
// `moov`/`mvhd` and reads the duration. It does not decode audio.

import { type Box, findChildBox, readBox, readMvhdSeconds, readType } from "../iso/bmff";

export const AUDIO_MAX_BYTES = 524288;
export const AUDIO_MAX_DURATION_SECONDS = 125;

// Major brands that an AAC voice note may use.
const ALLOWED_BRANDS = ["M4A ", "M4B ", "mp42", "mp41", "isom", "iso5", "iso6"];

function hasAllowedBrand(bytes: Uint8Array): boolean {
  if (bytes.length < 12) {
    return false;
  }
  if (readType(bytes, 4) !== "ftyp") {
    return false;
  }
  const brand = readType(bytes, 8);
  return brand !== null && ALLOWED_BRANDS.includes(brand);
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
 * Return the duration in seconds for a valid AAC .m4a file, or null when the
 * bytes fail any check: brand, box layout, bounds, timescale, or duration.
 */
export function parseM4aDuration(bytes: Uint8Array): number | null {
  if (bytes.length < 12 || bytes.length > AUDIO_MAX_BYTES || !hasAllowedBrand(bytes)) {
    return null;
  }

  const moov = findMoov(bytes);
  if (moov === null) {
    return null;
  }

  const mvhd = findChildBox(bytes, moov, "mvhd");
  if (mvhd === null) {
    return null;
  }

  const seconds = readMvhdSeconds(bytes, mvhd);
  if (seconds === null || seconds < 1 || seconds > AUDIO_MAX_DURATION_SECONDS) {
    return null;
  }
  return seconds;
}
