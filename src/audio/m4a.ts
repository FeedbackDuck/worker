// Pure ISO base media file (M4A) header parser. Walks top-level boxes to
// `moov`/`mvhd` and reads the duration. It does not decode audio.

export const AUDIO_MAX_BYTES = 524288;
export const AUDIO_MAX_DURATION_SECONDS = 125;

// Major brands that an AAC voice note may use.
const ALLOWED_BRANDS = ["M4A ", "M4B ", "mp42", "mp41", "isom", "iso5", "iso6"];

type Box = {
  type: string;
  start: number;
  size: number;
  headerSize: number;
};

function readU32(bytes: Uint8Array, offset: number): number | null {
  if (offset < 0 || offset + 4 > bytes.length) {
    return null;
  }
  const a = bytes[offset];
  const b = bytes[offset + 1];
  const c = bytes[offset + 2];
  const d = bytes[offset + 3];
  if (a === undefined || b === undefined || c === undefined || d === undefined) {
    return null;
  }
  return a * 0x1000000 + b * 0x10000 + c * 0x100 + d;
}

function readU64(bytes: Uint8Array, offset: number): number | null {
  const high = readU32(bytes, offset);
  const low = readU32(bytes, offset + 4);
  if (high === null || low === null) {
    return null;
  }
  const value = high * 0x100000000 + low;
  if (!Number.isSafeInteger(value)) {
    return null;
  }
  return value;
}

// Four ASCII bytes as a box type or brand.
function readType(bytes: Uint8Array, offset: number): string | null {
  if (offset < 0 || offset + 4 > bytes.length) {
    return null;
  }
  const a = bytes[offset];
  const b = bytes[offset + 1];
  const c = bytes[offset + 2];
  const d = bytes[offset + 3];
  if (a === undefined || b === undefined || c === undefined || d === undefined) {
    return null;
  }
  return String.fromCharCode(a, b, c, d);
}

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

// Bounds-checked box header. Size 0 means the box runs to the limit.
function readBox(bytes: Uint8Array, offset: number, limit: number): Box | null {
  if (offset + 8 > limit) {
    return null;
  }
  const size32 = readU32(bytes, offset);
  const type = readType(bytes, offset + 4);
  if (size32 === null || type === null) {
    return null;
  }

  let size = size32;
  let headerSize = 8;

  if (size32 === 1) {
    const large = readU64(bytes, offset + 8);
    if (large === null) {
      return null;
    }
    size = large;
    headerSize = 16;
  } else if (size32 === 0) {
    size = limit - offset;
  }

  if (size < headerSize || offset + size > limit) {
    return null;
  }
  return { type, start: offset, size, headerSize };
}

// mvhd carries version, flags, creation and modification times, then the
// timescale and duration. Version 0 uses 32-bit fields, version 1 uses 64-bit.
function readMvhdDuration(bytes: Uint8Array, box: Box): number | null {
  const payload = box.start + box.headerSize;
  const end = box.start + box.size;
  if (payload + 4 > end) {
    return null;
  }

  const version = bytes[payload];
  if (version === 0) {
    if (payload + 20 > end) {
      return null;
    }
    const timescale = readU32(bytes, payload + 12);
    const duration = readU32(bytes, payload + 16);
    return durationSeconds(timescale, duration);
  }
  if (version === 1) {
    if (payload + 32 > end) {
      return null;
    }
    const timescale = readU32(bytes, payload + 20);
    const duration = readU64(bytes, payload + 24);
    return durationSeconds(timescale, duration);
  }
  return null;
}

function durationSeconds(timescale: number | null, duration: number | null): number | null {
  if (timescale === null || duration === null) {
    return null;
  }
  if (timescale <= 0 || duration <= 0) {
    return null;
  }
  const seconds = duration / timescale;
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > AUDIO_MAX_DURATION_SECONDS) {
    return null;
  }
  return seconds;
}

/**
 * Return the duration in seconds for a valid AAC .m4a file, or null when the
 * bytes fail any check: brand, box layout, bounds, timescale, or duration.
 */
export function parseM4aDuration(bytes: Uint8Array): number | null {
  if (bytes.length < 12 || bytes.length > AUDIO_MAX_BYTES || !hasAllowedBrand(bytes)) {
    return null;
  }

  let moov: Box | null = null;
  let pos = 0;
  while (pos < bytes.length) {
    const box = readBox(bytes, pos, bytes.length);
    if (box === null) {
      return null;
    }
    if (box.type === "moov") {
      moov = box;
      break;
    }
    pos += box.size;
  }
  if (moov === null) {
    return null;
  }

  const moovEnd = moov.start + moov.size;
  let childPos = moov.start + moov.headerSize;
  while (childPos < moovEnd) {
    const box = readBox(bytes, childPos, moovEnd);
    if (box === null) {
      return null;
    }
    if (box.type === "mvhd") {
      return readMvhdDuration(bytes, box);
    }
    childPos += box.size;
  }
  return null;
}
