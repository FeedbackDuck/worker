import { describe, expect, it } from "vitest";
import { parseMp4Duration, VIDEO_MAX_BYTES } from "../../src/video/mp4";
import { buildMp4 } from "../helpers/mp4";

describe("parseMp4Duration", () => {
  it("reads a version 0 mvhd from a valid avc1 file", () => {
    const bytes = buildMp4({ mvhdVersion: 0, timescale: 1000, duration: 24000 });
    expect(parseMp4Duration(bytes)).toBeCloseTo(24);
  });

  it("accepts a multi-track avc1 + mp4a file in either track order", () => {
    const videoFirst = buildMp4({
      timescale: 1000,
      duration: 15000,
      codec: "avc1",
      extraTrackCodecs: ["mp4a"],
    });
    expect(parseMp4Duration(videoFirst)).toBeCloseTo(15);

    const audioFirst = buildMp4({
      timescale: 1000,
      duration: 15000,
      codec: "avc1",
      extraTrackCodecs: ["mp4a"],
      extraTracksFirst: true,
    });
    expect(parseMp4Duration(audioFirst)).toBeCloseTo(15);
  });

  it("rejects an audio-only mp4a file with no avc1 track", () => {
    expect(parseMp4Duration(buildMp4({ codec: "mp4a" }))).toBeNull();
  });

  it("reads a version 1 mvhd", () => {
    const bytes = buildMp4({ mvhdVersion: 1, timescale: 1000, duration: 24000 });
    expect(parseMp4Duration(bytes)).toBeCloseTo(24);
  });

  it("accepts a 64-bit largesize moov header", () => {
    expect(parseMp4Duration(buildMp4({ moovHeader: "large" }))).toBeCloseTo(24);
  });

  it("accepts a last moov box with size 0 (runs to the end)", () => {
    expect(parseMp4Duration(buildMp4({ moovHeader: "zero" }))).toBeCloseTo(24);
  });

  it("accepts exactly 32 seconds", () => {
    expect(parseMp4Duration(buildMp4({ timescale: 1000, duration: 32000 }))).toBeCloseTo(32);
  });

  it("rejects a duration over 32 seconds", () => {
    expect(parseMp4Duration(buildMp4({ timescale: 1000, duration: 40000 }))).toBeNull();
    expect(parseMp4Duration(buildMp4({ timescale: 1000, duration: 32001 }))).toBeNull();
  });

  it("rejects a duration under 1 second", () => {
    expect(parseMp4Duration(buildMp4({ timescale: 1000, duration: 500 }))).toBeNull();
    expect(parseMp4Duration(buildMp4({ timescale: 1000, duration: 1 }))).toBeNull();
  });

  it("accepts exactly 1 second", () => {
    expect(parseMp4Duration(buildMp4({ timescale: 1000, duration: 1000 }))).toBeCloseTo(1);
  });

  it("rejects a zero duration", () => {
    expect(parseMp4Duration(buildMp4({ duration: 0 }))).toBeNull();
  });

  it("rejects a zero timescale", () => {
    expect(parseMp4Duration(buildMp4({ timescale: 0 }))).toBeNull();
  });

  it("rejects a file whose box at byte 4 is not ftyp", () => {
    expect(parseMp4Duration(buildMp4({ ftypType: "free" }))).toBeNull();
    expect(parseMp4Duration(buildMp4({ leadWithFreeBox: true }))).toBeNull();
    expect(parseMp4Duration(buildMp4({ omitFtyp: true }))).toBeNull();
  });

  it("rejects a file with no moov box", () => {
    expect(parseMp4Duration(buildMp4({ omitMoov: true }))).toBeNull();
  });

  it("rejects a moov box with no mvhd child", () => {
    expect(parseMp4Duration(buildMp4({ omitMvhd: true }))).toBeNull();
  });

  it("rejects a moov box with no trak child", () => {
    expect(parseMp4Duration(buildMp4({ omitTrak: true }))).toBeNull();
  });

  it("rejects a track with no stsd box", () => {
    expect(parseMp4Duration(buildMp4({ omitStsd: true }))).toBeNull();
  });

  it("rejects a sample entry that is not avc1 (for example hevc)", () => {
    expect(parseMp4Duration(buildMp4({ codec: "hvc1" }))).toBeNull();
    expect(parseMp4Duration(buildMp4({ codec: "hev1" }))).toBeNull();
    expect(parseMp4Duration(buildMp4({ codec: "mp4v" }))).toBeNull();
  });

  it("rejects empty and short input", () => {
    expect(parseMp4Duration(new Uint8Array(0))).toBeNull();
    expect(parseMp4Duration(new Uint8Array(11))).toBeNull();
  });

  it("rejects a truncated file", () => {
    const bytes = buildMp4();
    for (const cut of [12, 20, 32, bytes.length - 16, bytes.length - 1]) {
      expect(parseMp4Duration(bytes.slice(0, cut))).toBeNull();
    }
  });

  it("rejects garbage bytes", () => {
    const junk = new Uint8Array(128);
    for (let index = 0; index < junk.length; index += 1) {
      junk[index] = index * 37;
    }
    expect(parseMp4Duration(junk)).toBeNull();
  });

  it("rejects a box size that runs past the buffer", () => {
    const bytes = buildMp4();
    bytes[0] = 0x7f;
    bytes[1] = 0xff;
    bytes[2] = 0xff;
    bytes[3] = 0xff;
    expect(parseMp4Duration(bytes)).toBeNull();
  });

  it("rejects bytes over the 4 MiB cap", () => {
    const bytes = buildMp4({ padTo: VIDEO_MAX_BYTES + 1 });
    expect(bytes.byteLength).toBe(VIDEO_MAX_BYTES + 1);
    expect(parseMp4Duration(bytes)).toBeNull();
  });

  it("accepts bytes at the exact 4 MiB cap", () => {
    const bytes = buildMp4({ padTo: VIDEO_MAX_BYTES });
    expect(bytes.byteLength).toBe(VIDEO_MAX_BYTES);
    expect(parseMp4Duration(bytes)).toBeCloseTo(24);
  });
});
