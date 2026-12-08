import { describe, expect, it } from "vitest";
import { parseReport } from "../src/contract";
import {
  base,
  type DraftBody,
  omit,
  validInstallId,
  validReportId,
  withDiagnostics,
  withField,
} from "./fixtures";

function expectError(body: unknown, hasAudio = false): string {
  const result = parseReport(body, { hasAudio, hasVideo: false });
  if (result.ok) {
    throw new Error("expected a validation error");
  }
  return result.error;
}

function accept(body: unknown, hasAudio = false): boolean {
  return parseReport(body, { hasAudio, hasVideo: false }).ok;
}

describe("parseReport accepts valid reports", () => {
  it("accepts the full contract example", () => {
    const result = parseReport(base(), { hasAudio: false, hasVideo: false });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.appId).toBe("my-app-ios");
      expect(result.value.reportId).toBe(validReportId);
      expect(result.value.installId).toBe(validInstallId);
      expect(result.value.title).toBe("Crash on open");
      expect(result.value.email).toBe("user@example.com");
      expect(result.value.dictated).toBeUndefined();
    }
  });

  it("accepts a body without optional title and email", () => {
    const body = omit("title");
    delete body.email;
    const result = parseReport(body, { hasAudio: false, hasVideo: false });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.title).toBeUndefined();
      expect(result.value.email).toBeUndefined();
    }
  });

  it("accepts every allowed type", () => {
    for (const type of ["bug", "idea", "other"]) {
      expect(accept(withField("type", type))).toBe(true);
    }
  });

  it("accepts every allowed platform", () => {
    for (const platform of ["ios", "android", "web", "macos", "windows", "linux", "cli"]) {
      expect(accept(withDiagnostics({ platform }))).toBe(true);
    }
  });

  it("trims the message", () => {
    const result = parseReport(withField("message", "  hello  "), {
      hasAudio: false,
      hasVideo: false,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.message).toBe("hello");
    }
  });

  it("accepts an empty message only when audio or video is present", () => {
    expect(accept(withField("message", ""), true)).toBe(true);
    expect(parseReport(withField("message", ""), { hasAudio: false, hasVideo: true }).ok).toBe(
      true,
    );
    expect(parseReport(withField("message", ""), { hasAudio: true, hasVideo: true }).ok).toBe(true);
    expect(expectError(withField("message", ""), false)).toBe("invalid:message");
    expect(expectError(withField("message", "   "), false)).toBe("invalid:message");
  });

  it("keeps a dictated flag when it is a boolean", () => {
    const result = parseReport(withField("dictated", true), { hasAudio: false, hasVideo: false });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.dictated).toBe(true);
    }
  });

  it("accepts boundary lengths", () => {
    const email = `${"a".repeat(249)}@a.co`;
    expect(email.length).toBe(254);
    expect(accept(withField("appId", "a".repeat(64)))).toBe(true);
    expect(accept(withField("installId", "a".repeat(16)))).toBe(true);
    expect(accept(withField("installId", "a".repeat(64)))).toBe(true);
    expect(accept(withField("title", "t".repeat(120)))).toBe(true);
    expect(accept(withField("message", "m".repeat(5000)))).toBe(true);
    expect(accept(withField("email", email))).toBe(true);
    expect(accept(withDiagnostics({ osVersion: "1".repeat(32), locale: "l".repeat(35) }))).toBe(
      true,
    );
  });
});

describe("parseReport rejects bad shapes", () => {
  it("rejects null, arrays, strings, numbers, and booleans", () => {
    for (const value of [null, [], "text", 12, true]) {
      expect(parseReport(value, { hasAudio: false, hasVideo: false }).ok).toBe(false);
    }
  });

  it("reports invalid:body for a non-object", () => {
    expect(expectError([])).toBe("invalid:body");
  });

  it("rejects an unknown top-level key", () => {
    expect(expectError({ ...base(), extra: 1 })).toBe("unknown_key:extra");
  });

  it("rejects the removed screenshot key", () => {
    expect(expectError({ ...base(), screenshot: "AAAA" })).toBe("unknown_key:screenshot");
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
      '{"v":2,"appId":"a","reportId":"x","installId":"y","type":"bug","message":"m","diagnostics":{},"__proto__":{"polluted":true}}',
    );
    expect(parseReport(body, { hasAudio: false, hasVideo: false }).ok).toBe(false);
  });
});

type Row = [string, unknown];

const invalidBodies: Row[] = [
  ["missing v", omit("v")],
  ["v is 1", withField("v", 1)],
  ["v is a string", withField("v", "2")],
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
  ["whitespace message without audio", withField("message", "   ")],
  ["message longer than 5000", withField("message", "m".repeat(5001))],
  ["message as a number", withField("message", 42)],
  ["dictated as a string", withField("dictated", "yes")],
  ["dictated as a number", withField("dictated", 1)],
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
];

describe("parseReport rejects each invalid field", () => {
  it.each(invalidBodies)("rejects %s", (_name, body) => {
    expect(parseReport(body, { hasAudio: false, hasVideo: false }).ok).toBe(false);
  });

  it("returns a field error for a missing required field", () => {
    expect(expectError(omit("message"))).toBe("invalid:message");
    expect(expectError(omit("v"))).toBe("missing:v");
    expect(expectError(omit("appId"))).toBe("invalid:appId");
  });

  it("returns the field error that failed first", () => {
    const body: DraftBody = { ...base(), type: "question", message: "" };
    expect(expectError(body)).toBe("invalid:type");
  });
});

describe("parseReport counts code points", () => {
  it("accepts 2600 emoji, which is under the 5000 code point cap", () => {
    expect(accept(withField("message", "\u{1F600}".repeat(2600)))).toBe(true);
  });

  it("rejects 5001 emoji", () => {
    expect(accept(withField("message", "\u{1F600}".repeat(5001)))).toBe(false);
  });
});

describe("parseReport media IDs", () => {
  const SHOT = "11111111111111111111111111111111";
  const AUDIO = "22222222222222222222222222222222";
  const VIDEO = "33333333333333333333333333333333";

  function withMedia(media: Record<string, unknown>): DraftBody {
    return { ...base(), media };
  }

  it("accepts one ID per kind", () => {
    const result = parseReport(withMedia({ screenshot: SHOT, audio: AUDIO, video: VIDEO }), {
      hasAudio: false,
      hasVideo: false,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.media).toEqual({ screenshot: SHOT, audio: AUDIO, video: VIDEO });
    }
  });

  it("leaves media undefined when the key is absent", () => {
    const result = parseReport(base(), { hasAudio: false, hasVideo: false });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.media).toBeUndefined();
    }
  });

  it("allows an empty message when media.audio is present", () => {
    const body: DraftBody = { ...withMedia({ audio: AUDIO }), message: "" };
    expect(parseReport(body, { hasAudio: false, hasVideo: false }).ok).toBe(true);
  });

  it("allows an empty message when media.video is present", () => {
    const body: DraftBody = { ...withMedia({ video: VIDEO }), message: "" };
    expect(parseReport(body, { hasAudio: false, hasVideo: false }).ok).toBe(true);
  });

  it("rejects an empty message when media holds no audio or video", () => {
    const body: DraftBody = { ...withMedia({ screenshot: SHOT }), message: "" };
    expect(expectError(body)).toBe("invalid:message");
  });

  it("rejects an unknown media key", () => {
    expect(expectError(withMedia({ log: SHOT }))).toBe("unknown_key:media.log");
  });

  it("rejects a media ID with the wrong shape", () => {
    expect(expectError(withMedia({ audio: "xyz" }))).toBe("invalid:media.audio");
    expect(expectError(withMedia({ screenshot: "ABCDEF0123456789ABCDEF0123456789" }))).toBe(
      "invalid:media.screenshot",
    );
    expect(expectError(withMedia({ video: 12 }))).toBe("invalid:media.video");
  });

  it("rejects a media value that is not an object", () => {
    expect(expectError(withMedia(null as unknown as Record<string, unknown>))).toBe(
      "invalid:media",
    );
    expect(expectError(withMedia({}))).toBe("invalid:media");
  });
});
