import { describe, expect, it } from "vitest";
import {
  corsHeaders,
  isPreflightOriginAllowed,
  originAllowed,
  preflightResponse,
} from "../../src/guard/cors";

const ORIGIN = "https://app.example.com";

describe("originAllowed", () => {
  it("allows a request without an Origin header", () => {
    expect(originAllowed([], null)).toBe(true);
  });

  it("allows a listed origin", () => {
    expect(originAllowed([ORIGIN], ORIGIN)).toBe(true);
  });

  it("rejects an unlisted origin", () => {
    expect(originAllowed([ORIGIN], "https://evil.example.com")).toBe(false);
    expect(originAllowed([], ORIGIN)).toBe(false);
  });

  it("needs an exact match", () => {
    expect(originAllowed([ORIGIN], "https://app.example.com.evil.com")).toBe(false);
    expect(originAllowed([ORIGIN], "http://app.example.com")).toBe(false);
  });
});

describe("corsHeaders", () => {
  it("returns no headers without an origin", () => {
    expect(corsHeaders(null)).toEqual({});
  });

  it("echoes the exact origin and varies on Origin", () => {
    expect(corsHeaders(ORIGIN)).toEqual({
      "access-control-allow-origin": ORIGIN,
      vary: "Origin",
    });
  });
});

describe("preflight", () => {
  it("requires a known origin", () => {
    expect(isPreflightOriginAllowed(null, () => true)).toBe(false);
    expect(isPreflightOriginAllowed(ORIGIN, () => false)).toBe(false);
    expect(isPreflightOriginAllowed(ORIGIN, () => true)).toBe(true);
  });

  it("builds a 204 response with the full CORS header set", () => {
    const response = preflightResponse(ORIGIN);
    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(response.headers.get("access-control-allow-methods")).toBe("POST, OPTIONS");
    expect(response.headers.get("access-control-allow-headers")).toBe("content-type");
    expect(response.headers.get("access-control-max-age")).toBe("600");
    expect(response.headers.get("vary")).toBe("Origin");
  });
});
