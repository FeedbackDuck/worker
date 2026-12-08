import { describe, expect, it } from "vitest";
import { presignConfig, presignUpload, UPLOAD_URL_TTL_SECONDS } from "../../src/r2/presign";

const CONFIG = {
  accountId: "0123456789abcdef0123456789abcdef",
  bucket: "feedback-duck-screenshots",
  accessKeyId: "AKIAIOSFODNN7EXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
};

const APP_ID = "my-app";
const REPORT_ID = "3f1a9c2e-7b4d-4e6a-9c1b-2d8f0a5b7c11";
const ID = "0123456789abcdef0123456789abcdef";

const SIGNED_HEADERS =
  "content-length;content-type;host;if-none-match;x-amz-meta-app-id;x-amz-meta-report-id";

function signedUrl(upload: { url: string }): URL {
  return new URL(upload.url);
}

describe("presignUpload", () => {
  it("signs one PUT URL with all six headers and a 15 minute life", async () => {
    const now = Date.parse("2026-12-08T10:00:00.000Z");
    const upload = await presignUpload(
      CONFIG,
      { kind: "screenshot", id: ID, appId: APP_ID, reportId: REPORT_ID, size: 1234 },
      now,
    );

    const url = signedUrl(upload);
    expect(url.protocol).toBe("https:");
    expect(url.host).toBe(`${CONFIG.accountId}.r2.cloudflarestorage.com`);
    expect(url.pathname).toBe(`/${CONFIG.bucket}/shots/${ID}.jpg`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    expect(url.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe(SIGNED_HEADERS);
    expect(url.searchParams.get("X-Amz-Credential")).toContain(CONFIG.accessKeyId);
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);

    expect(upload.method).toBe("PUT");
    expect(upload.expiresAt).toBe("2026-12-08T10:15:00.000Z");
    expect(upload.headers).toEqual({
      "content-length": "1234",
      "content-type": "image/jpeg",
      "if-none-match": "*",
      "x-amz-meta-app-id": APP_ID,
      "x-amz-meta-report-id": REPORT_ID,
    });
    expect(UPLOAD_URL_TTL_SECONDS).toBe(900);
  });

  it.each([
    ["screenshot", "/shots/", ".jpg", "image/jpeg"],
    ["audio", "/voice/", ".m4a", "audio/mp4"],
    ["video", "/video/", ".mp4", "video/mp4"],
  ] as const)("builds the %s key and content type", async (kind, prefix, suffix, type) => {
    const upload = await presignUpload(CONFIG, {
      kind,
      id: ID,
      appId: APP_ID,
      reportId: REPORT_ID,
      size: 64,
    });

    expect(upload.key).toBe(`${prefix.slice(1)}${ID}${suffix}`);
    expect(signedUrl(upload).pathname).toBe(`/${CONFIG.bucket}${prefix}${ID}${suffix}`);
    expect(upload.headers["content-type"]).toBe(type);
  });
});

describe("presignConfig", () => {
  const complete = {
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    R2_BUCKET_NAME: "bucket",
    R2_ACCESS_KEY_ID: "key",
    R2_SECRET_ACCESS_KEY: "secret",
  };

  it("returns the four values", () => {
    expect(presignConfig(complete)).toEqual({
      accountId: "0123456789abcdef0123456789abcdef",
      bucket: "bucket",
      accessKeyId: "key",
      secretAccessKey: "secret",
    });
  });

  it.each([
    ["no account id", { ...complete, R2_ACCOUNT_ID: undefined }],
    ["empty bucket", { ...complete, R2_BUCKET_NAME: "" }],
    ["no access key", { ...complete, R2_ACCESS_KEY_ID: undefined }],
    ["no secret", { ...complete, R2_SECRET_ACCESS_KEY: undefined }],
  ])("returns null for %s", (_name, values) => {
    expect(presignConfig(values)).toBeNull();
  });
});
