// Build small hand-made M4A (ISO base media) byte arrays for tests.

export type M4aOptions = {
  brand?: string;
  mvhdVersion?: 0 | 1;
  timescale?: number;
  duration?: number;
  omitMoov?: boolean;
  omitMvhd?: boolean;
  // Payload bytes for an `mdat` box between `ftyp` and `moov`.
  mdatBytes?: number;
  padTo?: number;
};

function concat(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.byteLength;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function u32(value: number): Uint8Array {
  return new Uint8Array([
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ]);
}

function u64(value: number): Uint8Array {
  const high = Math.floor(value / 0x100000000);
  const low = value % 0x100000000;
  return concat([u32(high), u32(low)]);
}

function ascii(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function box(type: string, payload: Uint8Array): Uint8Array {
  return concat([u32(8 + payload.length), ascii(type), payload]);
}

function mvhdPayload(version: 0 | 1, timescale: number, duration: number): Uint8Array {
  // version + flags
  const head = new Uint8Array([version, 0, 0, 0]);
  if (version === 0) {
    return concat([head, u32(0), u32(0), u32(timescale), u32(duration)]);
  }
  return concat([head, u64(0), u64(0), u32(timescale), u64(duration)]);
}

export function buildM4a(options: M4aOptions = {}): Uint8Array {
  const brand = options.brand ?? "M4A ";
  const version = options.mvhdVersion ?? 0;
  const timescale = options.timescale ?? 44100;
  const duration = options.duration ?? 441000;
  const padTo = options.padTo ?? 0;

  const ftyp = box("ftyp", concat([ascii(brand), u32(0), ascii("isom")]));

  const parts: Uint8Array[] = [ftyp];
  if ((options.mdatBytes ?? 0) > 0) {
    parts.push(box("mdat", new Uint8Array(options.mdatBytes ?? 0)));
  }
  if (options.omitMoov !== true) {
    const mvhd =
      options.omitMvhd === true
        ? new Uint8Array(0)
        : box("mvhd", mvhdPayload(version, timescale, duration));
    parts.push(box("moov", mvhd));
  }

  let bytes = concat(parts);
  if (padTo > bytes.byteLength) {
    const free = new Uint8Array(padTo - bytes.byteLength);
    bytes = concat([bytes, free]);
  }
  return bytes;
}
