// Build small hand-made MP4 (ISO base media) byte arrays for tests.
// A valid file is ftyp + moov(mvhd + trak/mdia/minf/stbl/stsd(avc1)).

export type Mp4Options = {
  brand?: string;
  ftypType?: string;
  codec?: string;
  /** Optional extra track codecs (for example `["mp4a"]`), placed before or after the primary track. */
  extraTrackCodecs?: string[];
  /** Place `extraTrackCodecs` before the primary track when true. */
  extraTracksFirst?: boolean;
  mvhdVersion?: 0 | 1;
  timescale?: number;
  duration?: number;
  moovHeader?: "normal" | "large" | "zero";
  omitMoov?: boolean;
  omitTrak?: boolean;
  omitStsd?: boolean;
  omitMvhd?: boolean;
  omitFtyp?: boolean;
  leadWithFreeBox?: boolean;
  // Payload bytes for an `mdat` box between `ftyp` and `moov`, like a phone file.
  mdatBytes?: number;
  // Top-level `free` boxes between `mdat` and `moov`.
  freeBoxes?: number;
  // A top-level `junk` box with a bad declared size, before `moov`.
  badBoxSize?: number;
  // A `free` child inside `moov`, to grow `moov` past the cap.
  moovPadBytes?: number;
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

function largeBox(type: string, payload: Uint8Array): Uint8Array {
  return concat([u32(1), ascii(type), u64(16 + payload.length), payload]);
}

function openBox(type: string, payload: Uint8Array): Uint8Array {
  return concat([u32(0), ascii(type), payload]);
}

function mvhdPayload(version: 0 | 1, timescale: number, duration: number): Uint8Array {
  const head = new Uint8Array([version, 0, 0, 0]);
  if (version === 0) {
    return concat([head, u32(0), u32(0), u32(timescale), u32(duration)]);
  }
  return concat([head, u64(0), u64(0), u32(timescale), u64(duration)]);
}

function stsdPayload(codec: string): Uint8Array {
  const sampleEntry = box(codec, new Uint8Array(8));
  return concat([u32(0), u32(1), sampleEntry]);
}

export function buildMp4(options: Mp4Options = {}): Uint8Array {
  const brand = options.brand ?? "isom";
  const ftypType = options.ftypType ?? "ftyp";
  const codec = options.codec ?? "avc1";
  const version = options.mvhdVersion ?? 0;
  const timescale = options.timescale ?? 1000;
  const duration = options.duration ?? 24000;

  const parts: Uint8Array[] = [];
  if (options.leadWithFreeBox === true) {
    parts.push(box("free", new Uint8Array(4)));
  }
  if (options.omitFtyp !== true) {
    parts.push(box(ftypType, concat([ascii(brand), u32(0), ascii("isom"), ascii("mp42")])));
  }
  if ((options.mdatBytes ?? 0) > 0) {
    parts.push(box("mdat", new Uint8Array(options.mdatBytes ?? 0)));
  }
  for (let index = 0; index < (options.freeBoxes ?? 0); index += 1) {
    parts.push(box("free", new Uint8Array(4)));
  }
  if (options.badBoxSize !== undefined) {
    parts.push(concat([u32(options.badBoxSize), ascii("junk")]));
  }
  if (options.omitMoov !== true) {
    const children: Uint8Array[] = [];
    if (options.omitMvhd !== true) {
      children.push(box("mvhd", mvhdPayload(version, timescale, duration)));
    }
    if ((options.moovPadBytes ?? 0) > 0) {
      children.push(box("free", new Uint8Array(options.moovPadBytes ?? 0)));
    }
    if (options.omitTrak !== true) {
      const makeTrak = (trackCodec: string, omitStsd: boolean): Uint8Array => {
        const stsd = omitStsd ? new Uint8Array(0) : box("stsd", stsdPayload(trackCodec));
        const stbl = box("stbl", stsd);
        const minf = box("minf", stbl);
        const mdia = box("mdia", minf);
        return box("trak", mdia);
      };
      const extras = (options.extraTrackCodecs ?? []).map((trackCodec) =>
        makeTrak(trackCodec, false),
      );
      const primary = makeTrak(codec, options.omitStsd === true);
      if (options.extraTracksFirst === true) {
        children.push(...extras, primary);
      } else {
        children.push(primary, ...extras);
      }
    }
    const payload = concat(children);
    const mode = options.moovHeader ?? "normal";
    const moov =
      mode === "large"
        ? largeBox("moov", payload)
        : mode === "zero"
          ? openBox("moov", payload)
          : box("moov", payload);
    parts.push(moov);
  }

  let bytes = concat(parts);
  if ((options.padTo ?? 0) > bytes.byteLength) {
    const free = new Uint8Array((options.padTo ?? 0) - bytes.byteLength);
    bytes = concat([bytes, free]);
  }
  return bytes;
}
