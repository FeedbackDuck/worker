import { describe, expect, it } from "vitest";
import { AUDIO_MAX_BYTES, parseM4aDuration } from "../../src/audio/m4a";
import { buildM4a } from "../helpers/m4a";

describe("parseM4aDuration", () => {
  it("reads a version 0 mvhd", () => {
    const bytes = buildM4a({ mvhdVersion: 0, timescale: 44100, duration: 441000 });
    expect(parseM4aDuration(bytes)).toBeCloseTo(10);
  });

  it("reads a version 1 mvhd", () => {
    const bytes = buildM4a({ mvhdVersion: 1, timescale: 1000, duration: 125000 });
    expect(parseM4aDuration(bytes)).toBeCloseTo(125);
  });

  it("accepts each allowed major brand", () => {
    for (const brand of ["M4A ", "M4B ", "mp42", "mp41", "isom", "iso5", "iso6"]) {
      expect(parseM4aDuration(buildM4a({ brand }))).not.toBeNull();
    }
  });

  it("rejects an unknown major brand", () => {
    expect(parseM4aDuration(buildM4a({ brand: "qt  " }))).toBeNull();
  });

  it("rejects bytes that do not start with an ftyp box", () => {
    const bytes = buildM4a();
    bytes.set(new TextEncoder().encode("free"), 4);
    expect(parseM4aDuration(bytes)).toBeNull();
  });

  it("rejects a file with no moov box", () => {
    expect(parseM4aDuration(buildM4a({ omitMoov: true }))).toBeNull();
  });

  it("rejects a moov box with no mvhd child", () => {
    expect(parseM4aDuration(buildM4a({ omitMvhd: true }))).toBeNull();
  });

  it("rejects a zero duration", () => {
    expect(parseM4aDuration(buildM4a({ duration: 0 }))).toBeNull();
  });

  it("rejects a zero timescale", () => {
    expect(parseM4aDuration(buildM4a({ timescale: 0 }))).toBeNull();
  });

  it("accepts exactly 125 seconds", () => {
    expect(parseM4aDuration(buildM4a({ timescale: 1000, duration: 125000 }))).toBeCloseTo(125);
  });

  it("rejects 126 seconds", () => {
    expect(parseM4aDuration(buildM4a({ timescale: 1000, duration: 126000 }))).toBeNull();
  });

  it("rejects bytes over the size cap", () => {
    const bytes = buildM4a({ padTo: AUDIO_MAX_BYTES + 1 });
    expect(bytes.byteLength).toBe(AUDIO_MAX_BYTES + 1);
    expect(parseM4aDuration(bytes)).toBeNull();
  });

  it("accepts bytes at the exact size cap", () => {
    const bytes = buildM4a({ padTo: AUDIO_MAX_BYTES });
    expect(parseM4aDuration(bytes)).not.toBeNull();
  });

  it("rejects bytes that are too short", () => {
    expect(parseM4aDuration(new Uint8Array(11))).toBeNull();
  });

  it("rejects a truncated file", () => {
    expect(parseM4aDuration(buildM4a().slice(0, 24))).toBeNull();
  });

  it("rejects a box size that runs past the buffer", () => {
    const bytes = buildM4a();
    bytes[0] = 0x7f;
    bytes[1] = 0xff;
    bytes[2] = 0xff;
    bytes[3] = 0xff;
    expect(parseM4aDuration(bytes)).toBeNull();
  });
});
