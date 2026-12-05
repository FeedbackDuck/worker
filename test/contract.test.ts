import { describe, expect, it } from "vitest";
import { parseFeedback, SCREENSHOT_MAX_BYTES } from "../src/contract";
import {
  base,
  type DraftBody,
  omit,
  validInstallId,
  validReportId,
  withDiagnostics,
  withField,
} from "./fixtures";
import { buildTinyJpeg, encodeBase64 } from "./helpers/jpeg";

function expectError(body: unknown): string {
  const result = parseFeedback(body);
  if (result.ok) {
    throw new Error("expected a validation error");
  }
  return result.error;
}

describe("parseFeedback accepts valid bodies", () => {
  it("accepts the full contract example", () => {
    const result = parseFeedback(base());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.appId).toBe("my-app-ios");
      expect(result.value.reportId).toBe(validReportId);
      expect(result.value.installId).toBe(validInstallId);
      expect(result.value.title).toBe("Crash on open");
      expect(result.value.email).toBe("user@example.com");
    }
  });

  it("accepts a body without optional title and email", () => {
    const body = omit("title");
    delete body.email;
    const result = parseFeedback(body);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.title).toBeUndefined();
      expect(result.value.email).toBeUndefined();
    }
  });

  it("accepts every allowed type", () => {
    for (const type of ["bug", "idea", "other"]) {
      expect(parseFeedback(withField("type", type)).ok).toBe(true);
    }
  });

  it("accepts every allowed platform", () => {
    for (const platform of ["ios", "android", "web", "macos", "windows", "linux", "cli"]) {
      expect(parseFeedback(withDiagnostics({ platform })).ok).toBe(true);
    }
  });

  it("trims the message", () => {
    const result = parseFeedback(withField("message", "  hello  "));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.message).toBe("hello");
    }
  });

  it("accepts a valid JPEG screenshot and returns decoded bytes", () => {
    const jpeg = buildTinyJpeg({ width: 320, height: 240 });
    const result = parseFeedback(withField("screenshot", encodeBase64(jpeg)));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.screenshot).toBeInstanceOf(Uint8Array);
      expect(result.value.screenshot).toEqual(jpeg);
    }
  });

  it("accepts a JPEG screenshot at the exact 460800 decoded byte limit", () => {
    const maxJpeg = buildTinyJpeg({ width: 100, height: 100, targetBytes: SCREENSHOT_MAX_BYTES });
    expect(maxJpeg.byteLength).toBe(SCREENSHOT_MAX_BYTES);
    const result = parseFeedback(withField("screenshot", encodeBase64(maxJpeg)));
    expect(result.ok).toBe(true);
  });

  it("accepts boundary lengths", () => {
    const email = `${"a".repeat(249)}@a.co`;
    expect(email.length).toBe(254);
    expect(parseFeedback(withField("appId", "a".repeat(64))).ok).toBe(true);
    expect(parseFeedback(withField("installId", "a".repeat(16))).ok).toBe(true);
    expect(parseFeedback(withField("installId", "a".repeat(64))).ok).toBe(true);
    expect(parseFeedback(withField("title", "t".repeat(120))).ok).toBe(true);
    expect(parseFeedback(withField("message", "m".repeat(5000))).ok).toBe(true);
    expect(parseFeedback(withField("email", email)).ok).toBe(true);
    expect(
      parseFeedback(withDiagnostics({ osVersion: "1".repeat(32), locale: "l".repeat(35) })).ok,
    ).toBe(true);
  });
});

describe("parseFeedback rejects bad shapes", () => {
  it("rejects null, arrays, strings, numbers, and booleans", () => {
    for (const value of [null, [], "text", 12, true]) {
      expect(parseFeedback(value).ok).toBe(false);
    }
  });

  it("reports invalid:body for a non-object", () => {
    expect(expectError([])).toBe("invalid:body");
  });

  it("rejects an unknown top-level key", () => {
    expect(expectError({ ...base(), extra: 1 })).toBe("unknown_key:extra");
  });

  it("rejects an unknown nested diagnostics key", () => {
    const body = base();
    const diagnostics: Record<string, unknown> = { ...body.diagnostics };
    diagnostics.device = "phone";
    body.diagnostics = diagnostics;
    expect(expectError(body)).toBe("unknown_key:diagnostics.device");
  });

  it("rejects a __proto__ key from parsed JSON", () => {
    const body = JSON.parse(
      '{"v":1,"appId":"a","reportId":"x","installId":"y","type":"bug","message":"m","diagnostics":{},"__proto__":{"polluted":true}}',
    );
    expect(parseFeedback(body).ok).toBe(false);
  });
});

type Row = [string, unknown];

const invalidBodies: Row[] = [
  ["missing v", omit("v")],
  ["v is 2", withField("v", 2)],
  ["v is a string", withField("v", "1")],
  ["missing appId", omit("appId")],
  ["empty appId", withField("appId", "")],
  ["uppercase appId", withField("appId", "MyApp")],
  ["appId with underscore", withField("appId", "my_app")],
  ["appId longer than 64", withField("appId", "a".repeat(65))],
  ["appId as a number", withField("appId", 4)],
  ["missing reportId", omit("reportId")],
  ["reportId is not a UUID", withField("reportId", "not-a-uuid")],
  ["reportId is UUID v1", withField("reportId", "3f1a9c2e-7b4d-1e6a-9c1b-2d8f0a5b7c11")],
  ["reportId has a bad variant", withField("reportId", "3f1a9c2e-7b4d-4e6a-0c1b-2d8f0a5b7c11")],
  ["missing installId", omit("installId")],
  ["installId too short", withField("installId", "a".repeat(15))],
  ["installId too long", withField("installId", "a".repeat(65))],
  ["installId with a bad char", withField("installId", "aaaaaaaa+aaaaaaaa")],
  ["installId as a number", withField("installId", 1234567890123456)],
  ["missing type", omit("type")],
  ["unknown type", withField("type", "question")],
  ["uppercase type", withField("type", "BUG")],
  ["empty title", withField("title", "")],
  ["title longer than 120", withField("title", "t".repeat(121))],
  ["title as a number", withField("title", 12)],
  ["null title", withField("title", null)],
  ["missing message", omit("message")],
  ["empty message", withField("message", "")],
  ["whitespace message", withField("message", "   ")],
  ["message longer than 5000", withField("message", "m".repeat(5001))],
  ["message as a number", withField("message", 42)],
  ["email without at sign", withField("email", "nope.example.com")],
  ["email without domain dot", withField("email", "a@b")],
  ["email with two at signs", withField("email", "a@@b.com")],
  ["email with a space", withField("email", "a b@c.com")],
  ["email longer than 254", withField("email", `${"a".repeat(250)}@a.co`)],
  ["email as a number", withField("email", 1)],
  ["email with a markdown image", withField("email", "![x](https://evil.example/p.png)@b.co")],
  ["email with a markdown link", withField("email", "[c](https://e.example/t)@b.co")],
  ["email with a backtick", withField("email", "a`b@c.co")],
  ["email with a hash ref", withField("email", "#1@b.co")],
  ["missing diagnostics", omit("diagnostics")],
  ["null diagnostics", withField("diagnostics", null)],
  ["diagnostics array", withField("diagnostics", [])],
  ["missing platform", withField("diagnostics", { ...base().diagnostics, platform: undefined })],
  ["unknown platform", withDiagnostics({ platform: "beos" })],
  ["platform as a number", withDiagnostics({ platform: 1 })],
  ["empty osVersion", withDiagnostics({ osVersion: "" })],
  ["osVersion longer than 32", withDiagnostics({ osVersion: "1".repeat(33) })],
  ["osVersion as a number", withDiagnostics({ osVersion: 18 })],
  ["missing osVersion", withDiagnostics({ osVersion: undefined })],
  ["empty appVersion", withDiagnostics({ appVersion: "" })],
  ["appVersion longer than 32", withDiagnostics({ appVersion: "1".repeat(33) })],
  ["empty build", withDiagnostics({ build: "" })],
  ["build longer than 32", withDiagnostics({ build: "1".repeat(33) })],
  ["empty locale", withDiagnostics({ locale: "" })],
  ["locale longer than 35", withDiagnostics({ locale: "l".repeat(36) })],
  ["screenshot as a number", withField("screenshot", 123)],
  ["screenshot as null", withField("screenshot", null)],
  ["empty screenshot", withField("screenshot", "")],
  ["screenshot bad base64 chars", withField("screenshot", "!!!!")],
  ["screenshot url-safe base64", withField("screenshot", "AA-_")],
  [
    "screenshot whitespace in base64",
    withField(
      "screenshot",
      `${encodeBase64(buildTinyJpeg()).slice(0, 8)} ${encodeBase64(buildTinyJpeg()).slice(8)}`,
    ),
  ],
  [
    "screenshot base64 length not multiple of 4",
    withField("screenshot", encodeBase64(buildTinyJpeg()).slice(0, -1)),
  ],
  [
    "screenshot not a JPEG",
    withField("screenshot", encodeBase64(new TextEncoder().encode("not-a-jpeg"))),
  ],
  [
    "screenshot missing FF D9 end marker",
    withField("screenshot", encodeBase64(buildTinyJpeg().slice(0, -2))),
  ],
  [
    "screenshot with 0 px width",
    withField("screenshot", encodeBase64(buildTinyJpeg({ width: 0, height: 100 }))),
  ],
  [
    "screenshot with 2049 px height",
    withField("screenshot", encodeBase64(buildTinyJpeg({ width: 100, height: 2049 }))),
  ],
  [
    "screenshot over 460800 decoded bytes",
    withField(
      "screenshot",
      encodeBase64(
        buildTinyJpeg({ width: 100, height: 100, targetBytes: SCREENSHOT_MAX_BYTES + 1 }),
      ),
    ),
  ],
];

describe("parseFeedback rejects each invalid field", () => {
  it.each(invalidBodies)("rejects %s", (_name, body) => {
    expect(parseFeedback(body).ok).toBe(false);
  });

  it("returns a field error for a missing required field", () => {
    expect(expectError(omit("message"))).toBe("invalid:message");
    expect(expectError(omit("v"))).toBe("missing:v");
    expect(expectError(omit("appId"))).toBe("invalid:appId");
    expect(expectError(withField("screenshot", "not-base64!"))).toBe("invalid:screenshot");
  });

  it("returns the field error that failed first", () => {
    const body: DraftBody = { ...base(), type: "question", message: "" };
    expect(expectError(body)).toBe("invalid:type");
  });
});

describe("parseFeedback counts code points", () => {
  it("accepts 2600 emoji, which is under the 5000 code point cap", () => {
    expect(parseFeedback(withField("message", "\u{1F600}".repeat(2600))).ok).toBe(true);
  });

  it("rejects 5001 emoji", () => {
    expect(parseFeedback(withField("message", "\u{1F600}".repeat(5001))).ok).toBe(false);
  });
});
