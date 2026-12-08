import { describe, expect, it } from "vitest";
import { parseJpegDimensions, parseJpegHeader } from "../../src/screenshot/jpeg";
import { buildTinyJpeg } from "../helpers/jpeg";

describe("parseJpegDimensions", () => {
  it("reads width and height from a tiny baseline JPEG", () => {
    const jpeg = buildTinyJpeg({ width: 640, height: 480 });
    expect(parseJpegDimensions(jpeg)).toEqual({ width: 640, height: 480 });
  });

  it("accepts boundary dimensions 1x1 and 2048x2048", () => {
    expect(parseJpegDimensions(buildTinyJpeg({ width: 1, height: 1 }))).toEqual({
      width: 1,
      height: 1,
    });
    expect(parseJpegDimensions(buildTinyJpeg({ width: 2048, height: 2048 }))).toEqual({
      width: 2048,
      height: 2048,
    });
  });

  it("supports every valid SOF marker code", () => {
    const sofMarkers = [
      0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
    ];
    for (const sofMarker of sofMarkers) {
      expect(parseJpegDimensions(buildTinyJpeg({ width: 320, height: 240, sofMarker }))).toEqual({
        width: 320,
        height: 240,
      });
    }
  });

  it("skips non-SOF markers such as DHT (C4), JPG (C8), DAC (CC), and fill FF bytes", () => {
    const bytes = new Uint8Array([
      0xff, 0xd8, 0xff, 0xff, 0xc4, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc8, 0x00, 0x02, 0xff, 0xcc,
      0x00, 0x02, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x20, 0x00, 0x40, 0x01, 0x01, 0x11, 0x00,
      0xff, 0xd9,
    ]);
    expect(parseJpegDimensions(bytes)).toEqual({ width: 64, height: 32 });
  });

  it("rejects non-JPEG bytes", () => {
    expect(parseJpegDimensions(new Uint8Array([]))).toBeNull();
    expect(parseJpegDimensions(new TextEncoder().encode("PNG\r\n\x1a\n"))).toBeNull();
    // PNG header ending with FF D9
    expect(parseJpegDimensions(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0xd9]))).toBeNull();
  });

  it("rejects missing end marker FF D9", () => {
    const jpeg = buildTinyJpeg({ width: 100, height: 100 });
    const truncated = jpeg.slice(0, jpeg.length - 2);
    expect(parseJpegDimensions(truncated)).toBeNull();
  });

  it("rejects 0 px or >2048 px width or height", () => {
    expect(parseJpegDimensions(buildTinyJpeg({ width: 0, height: 100 }))).toBeNull();
    expect(parseJpegDimensions(buildTinyJpeg({ width: 100, height: 0 }))).toBeNull();
    expect(parseJpegDimensions(buildTinyJpeg({ width: 2049, height: 100 }))).toBeNull();
    expect(parseJpegDimensions(buildTinyJpeg({ width: 100, height: 2049 }))).toBeNull();
  });

  it("rejects malformed or out-of-bounds segment lengths without throwing", () => {
    // Segment length = 1 (< 2)
    expect(
      parseJpegDimensions(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0xff, 0xd9])),
    ).toBeNull();
    // Segment length extends past EOI
    expect(
      parseJpegDimensions(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x50, 0xff, 0xd9])),
    ).toBeNull();
    // Empty JPEG with no SOF
    expect(parseJpegDimensions(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
    // SOS before SOF
    expect(
      parseJpegDimensions(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0xff, 0xd9])),
    ).toBeNull();
  });
});

describe("parseJpegHeader", () => {
  it("reads dimensions from a truncated header window", () => {
    const jpeg = buildTinyJpeg({ width: 640, height: 480, targetBytes: 48 });
    const window = jpeg.slice(0, 64);
    expect(parseJpegHeader(window)).toEqual({ width: 640, height: 480 });
  });

  it("rejects bytes without SOI or without SOF", () => {
    expect(parseJpegHeader(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(
      parseJpegHeader(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00])),
    ).toBeNull();
  });

  it("does not require EOI, which the caller reads separately", () => {
    const jpeg = buildTinyJpeg({ width: 10, height: 10 });
    expect(parseJpegHeader(jpeg.slice(0, jpeg.byteLength - 2))).toEqual({ width: 10, height: 10 });
    expect(parseJpegDimensions(jpeg.slice(0, jpeg.byteLength - 2))).toBeNull();
  });
});
