// Helpers to build minimal valid JPEG byte arrays and base64 strings for tests.

export type TinyJpegOptions = {
  width?: number;
  height?: number;
  sofMarker?: number;
  targetBytes?: number;
  // Zero bytes between the SOF segment and EOI, to grow the file past 64 KiB
  // while the header stays in the first marker segments.
  padBeforeEoi?: number;
};

const BASE_JPEG_BYTES = 17; // SOI (2) + SOF0 (13) + EOI (2)
const MAX_APP_TOTAL = 65535; // 2-byte marker + 65533-byte segLen

export function buildTinyJpeg(options: TinyJpegOptions = {}): Uint8Array {
  const width = options.width ?? 100;
  const height = options.height ?? 50;
  const sofMarker = options.sofMarker ?? 0xc0;
  const targetBytes = options.targetBytes ?? 23;

  if (
    targetBytes < BASE_JPEG_BYTES ||
    (targetBytes > BASE_JPEG_BYTES && targetBytes < BASE_JPEG_BYTES + 4)
  ) {
    throw new Error(`Invalid targetBytes ${targetBytes}`);
  }

  const appSegments: number[] = [];
  let remaining = targetBytes - BASE_JPEG_BYTES;
  while (remaining > 0) {
    if (remaining <= MAX_APP_TOTAL) {
      appSegments.push(remaining);
      remaining = 0;
    } else {
      const chunk = remaining - MAX_APP_TOTAL < 4 ? 60000 : MAX_APP_TOTAL;
      appSegments.push(chunk);
      remaining -= chunk;
    }
  }

  const sofSegmentLen = 11;
  const bytes = new Uint8Array(targetBytes + (options.padBeforeEoi ?? 0));
  let pos = 0;

  // SOI
  bytes[pos++] = 0xff;
  bytes[pos++] = 0xd8;

  // APP0 padding segments
  for (const total of appSegments) {
    const segLen = total - 2;
    bytes[pos++] = 0xff;
    bytes[pos++] = 0xe0;
    bytes[pos++] = (segLen >> 8) & 0xff;
    bytes[pos++] = segLen & 0xff;
    pos += total - 4;
  }

  // SOF
  bytes[pos++] = 0xff;
  bytes[pos++] = sofMarker;
  bytes[pos++] = (sofSegmentLen >> 8) & 0xff;
  bytes[pos++] = sofSegmentLen & 0xff;
  bytes[pos++] = 8; // precision
  bytes[pos++] = (height >> 8) & 0xff;
  bytes[pos++] = height & 0xff;
  bytes[pos++] = (width >> 8) & 0xff;
  bytes[pos++] = width & 0xff;
  bytes[pos++] = 1; // components
  bytes[pos++] = 1;
  bytes[pos++] = 0x11;
  bytes[pos++] = 0;

  // Padding stays after the SOF, so a header-only read still finds it.
  pos += options.padBeforeEoi ?? 0;

  // EOI
  bytes[pos++] = 0xff;
  bytes[pos++] = 0xd9;

  return bytes;
}

export function encodeBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    const slice = bytes.subarray(i, i + 8192);
    let chunk = "";
    for (const byte of slice) {
      chunk += String.fromCharCode(byte);
    }
    parts.push(chunk);
  }
  return btoa(parts.join(""));
}
