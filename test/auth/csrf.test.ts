import { describe, expect, it } from "vitest";
import { isSameOriginMutation } from "../../src/auth/csrf";

describe("isSameOriginMutation", () => {
  it("allows safe methods without an Origin header", () => {
    expect(isSameOriginMutation(new Request("https://feedback.example.com/api/stats"))).toBe(true);
  });

  it("allows a mutation without browser origin headers", () => {
    expect(
      isSameOriginMutation(
        new Request("https://feedback.example.com/api/reports/bulk", { method: "POST" }),
      ),
    ).toBe(true);
  });

  it("allows a same-host Origin header", () => {
    expect(
      isSameOriginMutation(
        new Request("https://feedback.example.com/api/settings", {
          method: "PATCH",
          headers: { origin: "https://feedback.example.com" },
        }),
      ),
    ).toBe(true);
  });

  it("rejects a cross-host Origin header", () => {
    expect(
      isSameOriginMutation(
        new Request("https://feedback.example.com/api/settings", {
          method: "PATCH",
          headers: { origin: "https://evil.example.com" },
        }),
      ),
    ).toBe(false);
  });

  it("rejects a different scheme Origin header", () => {
    expect(
      isSameOriginMutation(
        new Request("https://feedback.example.com/api/settings", {
          method: "PATCH",
          headers: { origin: "http://feedback.example.com" },
        }),
      ),
    ).toBe(false);
  });

  it("rejects a malformed Origin header", () => {
    expect(
      isSameOriginMutation(
        new Request("https://feedback.example.com/api/settings", {
          method: "PATCH",
          headers: { origin: "not a url" },
        }),
      ),
    ).toBe(false);
  });

  it("rejects cross-site Sec-Fetch-Site when Origin is missing", () => {
    expect(
      isSameOriginMutation(
        new Request("https://feedback.example.com/api/auth/login", {
          method: "POST",
          headers: { "sec-fetch-site": "cross-site" },
        }),
      ),
    ).toBe(false);
  });

  it("allows same-origin and direct Sec-Fetch-Site values", () => {
    for (const site of ["same-origin", "none"]) {
      expect(
        isSameOriginMutation(
          new Request("https://feedback.example.com/api/auth/login", {
            method: "POST",
            headers: { "sec-fetch-site": site },
          }),
        ),
      ).toBe(true);
    }
  });
});
