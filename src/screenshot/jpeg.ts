// Pure JPEG header parser. Walks marker segments from offset 2 to the first
// SOF marker and validates dimensions without decoding image pixels.

export type JpegDimensions = {
  width: number;
  height: number;
};

export const JPEG_MAX_DIMENSION = 2048;

function isSofMarker(marker: number): boolean {
  return (
    (marker >= 0xc0 && marker <= 0xc3) ||
    (marker >= 0xc5 && marker <= 0xc7) ||
    (marker >= 0xc9 && marker <= 0xcb) ||
    (marker >= 0xcd && marker <= 0xcf)
  );
}

// Walk marker segments from offset 2 up to `end` and read the first SOF.
function walkToSof(bytes: Uint8Array, end: number): JpegDimensions | null {
  let pos = 2;
  while (pos < end) {
    if (bytes[pos] !== 0xff) {
      return null;
    }

    // Skip any 0xFF fill bytes preceding the marker code.
    while (pos < end && bytes[pos] === 0xff) {
      pos += 1;
    }
    if (pos >= end) {
      return null;
    }

    const marker = bytes[pos];
    pos += 1;
    if (marker === undefined) {
      return null;
    }

    // Stuffed zero, nested SOI, premature EOI, or SOS before SOF.
    if (marker === 0x00 || marker === 0xd8 || marker === 0xd9 || marker === 0xda) {
      return null;
    }

    // Standalone markers (TEM and RST0..RST7) carry no length field.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }

    if (pos + 1 >= end) {
      return null;
    }
    const lenHi = bytes[pos];
    const lenLo = bytes[pos + 1];
    if (lenHi === undefined || lenLo === undefined) {
      return null;
    }
    const segLen = (lenHi << 8) | lenLo;
    if (segLen < 2 || pos + segLen > end) {
      return null;
    }

    if (isSofMarker(marker)) {
      // SOF segment needs: 2-byte length + 1-byte precision + 2-byte height + 2-byte width.
      if (segLen < 7) {
        return null;
      }
      const hHi = bytes[pos + 3];
      const hLo = bytes[pos + 4];
      const wHi = bytes[pos + 5];
      const wLo = bytes[pos + 6];
      if (hHi === undefined || hLo === undefined || wHi === undefined || wLo === undefined) {
        return null;
      }
      const height = (hHi << 8) | hLo;
      const width = (wHi << 8) | wLo;
      if (height < 1 || height > JPEG_MAX_DIMENSION || width < 1 || width > JPEG_MAX_DIMENSION) {
        return null;
      }
      return { width, height };
    }

    pos += segLen;
  }

  return null;
}

/**
 * Header-only check for a truncated read: SOI plus the first SOF marker.
 * It makes no claim about the end of the file, so the caller reads the last
 * two bytes separately to find EOI.
 */
export function parseJpegHeader(bytes: Uint8Array): JpegDimensions | null {
  if (bytes.length < 5) {
    return null;
  }
  // Must start with SOI (FF D8) followed by a marker prefix (FF).
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return null;
  }
  return walkToSof(bytes, bytes.length);
}

export function parseJpegDimensions(bytes: Uint8Array): JpegDimensions | null {
  if (bytes.length < 5) {
    return null;
  }

  // Must start with SOI (FF D8) followed by a marker prefix (FF).
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return null;
  }

  // Must end with EOI (FF D9).
  const end = bytes.length - 2;
  if (bytes[end] !== 0xff || bytes[end + 1] !== 0xd9) {
    return null;
  }

  return walkToSof(bytes, end);
}
