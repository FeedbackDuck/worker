import { describe, expect, it } from "vitest";
import { escapeHtml, sanitizeMarkdown, sanitizeTitle } from "../../src/issue/sanitize";

const ZWJ = "\u200d";

describe("escapeHtml", () => {
  it("escapes angle brackets and ampersands", () => {
    expect(escapeHtml("<b>a & b</b>")).toBe("&lt;b&gt;a &amp; b&lt;/b&gt;");
  });

  it("keeps plain text unchanged", () => {
    expect(escapeHtml("plain text 123")).toBe("plain text 123");
  });
});

describe("sanitizeMarkdown", () => {
  it("strips raw HTML tags", () => {
    expect(sanitizeMarkdown("<img src=x onerror=alert(1)>")).toBe(
      "&lt;img src=x onerror=alert(1)&gt;",
    );
  });

  it("neutralizes an @mention with a zero-width joiner", () => {
    expect(sanitizeMarkdown("ping @octocat now")).toBe(`ping @${ZWJ}octocat now`);
  });

  it("neutralizes issue refs #123 and owner/repo#123", () => {
    expect(sanitizeMarkdown("#123")).toBe(`#${ZWJ}123`);
    expect(sanitizeMarkdown("owner/repo#123")).toBe(`owner/repo#${ZWJ}123`);
  });

  it("neutralizes GH-123 refs", () => {
    expect(sanitizeMarkdown("see GH-123")).toBe(`see GH-${ZWJ}123`);
  });

  it("disables images with a URL by putting them in a code span", () => {
    expect(sanitizeMarkdown("![t](https://evil.example/p.png)")).toBe(
      "`![t](https://evil.example/p.png)`",
    );
  });

  it("disables images and links without a URL marker", () => {
    expect(sanitizeMarkdown("![t](p.png) [x](y)")).toBe("!\\[t]\\(p.png) [x]\\(y)");
  });

  it("keeps line breaks", () => {
    expect(sanitizeMarkdown("line one\nline two")).toBe("line one\nline two");
  });

  it("defuses an entity-encoded tag", () => {
    expect(sanitizeMarkdown("&lt;img&gt;")).toBe("&amp;lt;img&amp;gt;");
  });

  it("defuses a hostile mixed string", () => {
    const hostile = "@octocat #1 <img src=x onerror=alert(1)> ![t](https://evil.example/p.png)";
    const clean = sanitizeMarkdown(hostile);

    expect(clean).not.toContain("<img");
    expect(clean).not.toContain("@octocat");
    expect(clean).not.toContain("#1");
    expect(clean).toContain(`@${ZWJ}octocat`);
    expect(clean).toContain(`#${ZWJ}1`);
    expect(clean).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(clean).toContain("`![t](https://evil.example/p.png)`");
  });

  it("puts every link-like token in a code span", () => {
    const clean = sanitizeMarkdown(
      "see https://github.com/o/r/issues/1 www.evil.example hxxps[:]//github[.]com/o/r/issues/2 [x](https://evil.example/t)",
    );
    expect(clean).toBe(
      "see `https://github.com/o/r/issues/1` `www.evil.example` `hxxps[:]//github[.]com/o/r/issues/2` `[x](https://evil.example/t)`",
    );
  });

  it("replaces a backtick inside a link token so the span cannot close early", () => {
    expect(sanitizeMarkdown("https://x.example/`@octocat")).toBe("`https://x.example/'@octocat`");
  });

  it("stays linear on a huge single token", () => {
    const started = Date.now();
    sanitizeMarkdown(`${"a".repeat(200000)}://`);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe("sanitizeTitle", () => {
  it("keeps plain text and neutralizes mentions and refs", () => {
    expect(sanitizeTitle("Tom & <b>x</b> @octocat #1")).toBe(
      `Tom & <b>x</b> @${ZWJ}octocat #${ZWJ}1`,
    );
  });
});
