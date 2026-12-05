import { describe, expect, it } from "vitest";
import {
  buildActionUrl,
  buildAppManifest,
  convertPemToPkcs8,
  DEFAULT_APP_NAME,
  DEFAULT_KEY_PATH,
  formatNextSteps,
  parseConversionResponse,
  parseSetupArgs,
  renderFormHtml,
  validateCallbackQuery,
} from "../../scripts/github-app/manifest";
import { createAppJwt } from "../../src/github/app-auth";

function pemLine(edge: "BEGIN" | "END", label: string): string {
  return `-----${edge} ${label}-----`;
}

function toPem(label: string, der: Uint8Array): string {
  let binary = "";
  for (const byte of der) {
    binary += String.fromCharCode(byte);
  }
  const lines = (btoa(binary).match(/.{1,64}/g) ?? []).join("\n");
  return `${pemLine("BEGIN", label)}\n${lines}\n${pemLine("END", label)}\n`;
}

// Extract the OCTET STRING PKCS#1 RSA key inside a WebCrypto-exported PKCS#8 PrivateKeyInfo.
// PKCS#8 layout: SEQUENCE { INTEGER 0, SEQUENCE (rsaEncryption + NULL), OCTET STRING (pkcs1) }
function unwrapPkcs8ToPkcs1(pkcs8Der: Uint8Array): Uint8Array {
  // RSA PKCS#8 always has a 22-byte header before the OCTET STRING (tag 0x04).
  const offset = pkcs8Der.indexOf(0x04, 20);
  if (offset === -1) {
    throw new Error("unexpected PKCS#8 layout");
  }
  const lenByte = pkcs8Der[offset + 1] ?? 0;
  if ((lenByte & 0x80) === 0) {
    return pkcs8Der.slice(offset + 2, offset + 2 + lenByte);
  }
  const lenCount = lenByte & 0x7f;
  let len = 0;
  for (let i = 0; i < lenCount; i += 1) {
    len = (len << 8) | (pkcs8Der[offset + 2 + i] ?? 0);
  }
  const start = offset + 2 + lenCount;
  return pkcs8Der.slice(start, start + len);
}

describe("parseSetupArgs", () => {
  it("uses defaults when no flags are passed", () => {
    expect(parseSetupArgs([])).toEqual({
      kind: "run",
      options: { name: DEFAULT_APP_NAME, out: DEFAULT_KEY_PATH },
    });
  });

  it("parses --org, --name, and --out flags", () => {
    expect(
      parseSetupArgs(["--org", "my-org", "--name=My Duck", "--out", "keys/app.pkcs8.pem"]),
    ).toEqual({
      kind: "run",
      options: { org: "my-org", name: "My Duck", out: "keys/app.pkcs8.pem" },
    });
  });

  it("returns help on -h or --help", () => {
    expect(parseSetupArgs(["--help"])).toEqual({ kind: "help" });
    expect(parseSetupArgs(["-h"])).toEqual({ kind: "help" });
  });

  it("rejects invalid organization names and unknown flags", () => {
    expect(parseSetupArgs(["--org", "bad/org"]).kind).toBe("error");
    expect(parseSetupArgs(["--org"]).kind).toBe("error");
    expect(parseSetupArgs(["--unknown"]).kind).toBe("error");
  });
});

describe("buildActionUrl", () => {
  it("targets personal settings when org is omitted", () => {
    expect(buildActionUrl(undefined, "abc123")).toBe(
      "https://github.com/settings/apps/new?state=abc123",
    );
  });

  it("targets organization settings when org is provided", () => {
    expect(buildActionUrl("acme-org", "abc123")).toBe(
      "https://github.com/organizations/acme-org/settings/apps/new?state=abc123",
    );
  });
});

describe("buildAppManifest and renderFormHtml", () => {
  it("requests issues write, metadata read, and inactive webhook", () => {
    const manifest = buildAppManifest({
      name: "Feedback Duck",
      redirectUrl: "http://127.0.0.1:43210/callback",
    });

    expect(manifest.default_permissions).toEqual({
      issues: "write",
      metadata: "read",
    });
    expect(manifest.default_events).toEqual([]);
    expect(manifest.hook_attributes.active).toBe(false);
    expect(manifest.public).toBe(false);
    expect(manifest.redirect_url).toBe("http://127.0.0.1:43210/callback");
  });

  it("escapes manifest JSON safely inside the HTML form", () => {
    const manifest = buildAppManifest({
      name: 'Duck "Test" <1>',
      redirectUrl: "http://127.0.0.1:43210/callback",
    });
    const html = renderFormHtml("https://github.com/settings/apps/new?state=xyz", manifest);

    expect(html).toContain('action="https://github.com/settings/apps/new?state=xyz"');
    expect(html).toContain('method="post"');
    expect(html).toContain("&quot;issues&quot;:&quot;write&quot;");
    expect(html).not.toContain("<1>");
  });
});

describe("validateCallbackQuery", () => {
  it("accepts a matching state and valid code", () => {
    const query = new URLSearchParams({ code: "temp_code_123", state: "state_abc" });
    expect(validateCallbackQuery(query, "state_abc")).toEqual({
      ok: true,
      code: "temp_code_123",
    });
  });

  it("rejects mismatched state or missing code", () => {
    expect(
      validateCallbackQuery(new URLSearchParams({ code: "abc", state: "wrong" }), "expected").ok,
    ).toBe(false);
    expect(validateCallbackQuery(new URLSearchParams({ state: "expected" }), "expected").ok).toBe(
      false,
    );
  });
});

describe("convertPemToPkcs8", () => {
  it("converts a PKCS#1 RSA key into a valid PKCS#8 PEM accepted by WebCrypto", async () => {
    const keyPair = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;

    const originalPkcs8 = new Uint8Array(
      (await crypto.subtle.exportKey("pkcs8", keyPair.privateKey)) as ArrayBuffer,
    );
    const pkcs1Der = unwrapPkcs8ToPkcs1(originalPkcs8);
    const pkcs1Pem = toPem("RSA PRIVATE KEY", pkcs1Der);

    const convertedPem = convertPemToPkcs8(pkcs1Pem);
    expect(convertedPem.startsWith(pemLine("BEGIN", "PRIVATE KEY"))).toBe(true);
    expect(convertedPem.trimEnd().endsWith(pemLine("END", "PRIVATE KEY"))).toBe(true);

    // Must sign a real GitHub App JWT with src/github/app-auth.ts.
    const jwt = await createAppJwt("999999", convertedPem, 1_800_000_000);
    expect(jwt.split(".")).toHaveLength(3);
  });

  it("normalizes an already-PKCS#8 PEM", () => {
    const sample = toPem("PRIVATE KEY", new Uint8Array([0x30, 0x03, 0x02, 0x01, 0x00]));
    expect(convertPemToPkcs8(sample)).toBe(sample);
  });

  it("rejects unsupported PEM formats without leaking key content", () => {
    expect(() => convertPemToPkcs8("secret-material-do-not-print")).toThrow(
      "Unsupported private key format",
    );
  });
});

describe("parseConversionResponse and formatNextSteps", () => {
  it("extracts App ID, PEM, and optional html_url", () => {
    const result = parseConversionResponse({
      id: 4242,
      pem: "pem-body",
      html_url: "https://github.com/apps/my-duck",
    });
    expect(result).toEqual({
      ok: true,
      id: 4242,
      pem: "pem-body",
      htmlUrl: "https://github.com/apps/my-duck",
    });
  });

  it("prints exact wrangler secret commands and never prints key content", () => {
    const output = formatNextSteps({
      appId: 4242,
      keyPath: ".github-app.pkcs8.pem",
      htmlUrl: "https://github.com/apps/my-duck",
    });
    expect(output).toContain("App ID: 4242");
    expect(output).toContain("bunx wrangler secret put GITHUB_APP_ID");
    expect(output).toContain(
      "bunx wrangler secret put GITHUB_APP_PRIVATE_KEY < .github-app.pkcs8.pem",
    );
    expect(output).not.toContain("PRIVATE KEY");
  });
});
