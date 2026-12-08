// Shared, bounds-checked ISO base media file format (ISO-BMFF) helpers.
// Both the M4A audio checker and the MP4 video checker walk boxes with these.
// Every read checks the buffer. Sizes from the file are never trusted.

export type Box = {
  type: string;
  start: number;
  size: number;
  headerSize: number;
};

export function readU32(bytes: Uint8Array, offset: number): number | null {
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

export function readU64(bytes: Uint8Array, offset: number): number | null {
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
export function readType(bytes: Uint8Array, offset: number): string | null {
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

// Bounds-checked box header. Size 0 means the box runs to the limit.
export function readBox(bytes: Uint8Array, offset: number, limit: number): Box | null {
  if (offset < 0 || offset + 8 > limit || limit > bytes.length) {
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

// First direct child with the given type, or null when it is absent, the
// child list is malformed, or the bytes run out.
export function findChildBox(bytes: Uint8Array, parent: Box, type: string): Box | null {
  const limit = parent.start + parent.size;
  let pos = parent.start + parent.headerSize;
  while (pos < limit) {
    const box = readBox(bytes, pos, limit);
    if (box === null) {
      return null;
    }
    if (box.type === type) {
      return box;
    }
    pos += box.size;
  }
  return null;
}

// Positive, finite seconds from a timescale and duration pair.
export function durationSeconds(timescale: number | null, duration: number | null): number | null {
  if (timescale === null || duration === null) {
    return null;
  }
  if (timescale <= 0 || duration <= 0) {
    return null;
  }
  const seconds = duration / timescale;
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return null;
  }
  return seconds;
}

// mvhd carries version, flags, creation and modification times, then the
// timescale and duration. Version 0 uses 32-bit fields, version 1 uses 64-bit.
export function readMvhdSeconds(bytes: Uint8Array, box: Box): number | null {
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

/** Return the first top-level `moov` box, or null. */
export function findMoov(bytes: Uint8Array): Box | null {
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
