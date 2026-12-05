// Pure helpers for the GitHub App manifest setup flow.
// Zero Node or Bun runtime imports so unit tests run directly in Vitest.

export const DEFAULT_APP_NAME = "Feedback Duck";
export const DEFAULT_KEY_PATH = ".github-app.pkcs8.pem";
export const APP_HOMEPAGE_URL = "https://feedbackduck.eslamx.com";

const ORG_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const CODE_PATTERN = /^[A-Za-z0-9_-]+$/;
const RSA_ENCRYPTION_ALG_ID = new Uint8Array([
  0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
]);
const PKCS8_VERSION = new Uint8Array([0x02, 0x01, 0x00]);

export type SetupOptions = {
  org?: string;
  name: string;
  out: string;
};

export type SetupArgsResult =
  | { kind: "run"; options: SetupOptions }
  | { kind: "help" }
  | { kind: "error"; message: string };

export type AppManifest = {
  name: string;
  url: string;
  hook_attributes: {
    url: string;
    active: false;
  };
  redirect_url: string;
  public: false;
  default_permissions: {
    issues: "write";
    metadata: "read";
  };
  default_events: string[];
};

export const SETUP_USAGE = [
  "Usage: bun run setup:github-app [--org <org>] [--name <app-name>] [--out <key-path>]",
  "",
  "Options:",
  "  --org <org>     Create the GitHub App under this GitHub organization.",
  `  --name <name>   GitHub App name (default: "${DEFAULT_APP_NAME}").`,
  `  --out <path>    Output path for the PKCS#8 key file (default: "${DEFAULT_KEY_PATH}").`,
  "  -h, --help      Show this help message.",
].join("\n");

function readFlagValue(
  argv: readonly string[],
  index: number,
  flag: string,
  inlineValue: string | undefined,
): { ok: true; value: string; nextIndex: number } | { ok: false; message: string } {
  if (inlineValue !== undefined) {
    if (inlineValue.length === 0) {
      return { ok: false, message: `${flag} requires a non-empty value` };
    }
    return { ok: true, value: inlineValue, nextIndex: index };
  }
  const next = argv[index + 1];
  if (next === undefined || next.length === 0 || next.startsWith("-")) {
    return { ok: false, message: `${flag} requires a value` };
  }
  return { ok: true, value: next, nextIndex: index + 1 };
}

export function parseSetupArgs(argv: readonly string[]): SetupArgsResult {
  let org: string | undefined;
  let name = DEFAULT_APP_NAME;
  let out = DEFAULT_KEY_PATH;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) {
      continue;
    }
    if (arg === "-h" || arg === "--help") {
      return { kind: "help" };
    }

    const eqIdx = arg.indexOf("=");
    const flag = eqIdx === -1 ? arg : arg.slice(0, eqIdx);
    const inlineValue = eqIdx === -1 ? undefined : arg.slice(eqIdx + 1);

    if (flag === "--org") {
      const read = readFlagValue(argv, i, flag, inlineValue);
      if (!read.ok) {
        return { kind: "error", message: read.message };
      }
      if (!ORG_PATTERN.test(read.value)) {
        return { kind: "error", message: "invalid GitHub organization name" };
      }
      org = read.value;
      i = read.nextIndex;
      continue;
    }

    if (flag === "--name") {
      const read = readFlagValue(argv, i, flag, inlineValue);
      if (!read.ok) {
        return { kind: "error", message: read.message };
      }
      const trimmed = read.value.trim();
      if (trimmed.length === 0) {
        return { kind: "error", message: "--name cannot be blank" };
      }
      name = trimmed;
      i = read.nextIndex;
      continue;
    }

    if (flag === "--out") {
      const read = readFlagValue(argv, i, flag, inlineValue);
      if (!read.ok) {
        return { kind: "error", message: read.message };
      }
      const trimmed = read.value.trim();
      if (trimmed.length === 0) {
        return { kind: "error", message: "--out cannot be blank" };
      }
      out = trimmed;
      i = read.nextIndex;
      continue;
    }

    return { kind: "error", message: `unknown option: ${arg}` };
  }

  const options: SetupOptions = org === undefined ? { name, out } : { org, name, out };
  return { kind: "run", options };
}

export function buildActionUrl(org: string | undefined, state: string): string {
  if (state.length === 0) {
    throw new Error("state must not be empty");
  }
  const encodedState = encodeURIComponent(state);
  if (org !== undefined) {
    if (!ORG_PATTERN.test(org)) {
      throw new Error("invalid GitHub organization name");
    }
    return `https://github.com/organizations/${encodeURIComponent(org)}/settings/apps/new?state=${encodedState}`;
  }
  return `https://github.com/settings/apps/new?state=${encodedState}`;
}

export function buildAppManifest(opts: { name: string; redirectUrl: string }): AppManifest {
  return {
    name: opts.name,
    url: APP_HOMEPAGE_URL,
    hook_attributes: {
      url: APP_HOMEPAGE_URL,
      active: false,
    },
    redirect_url: opts.redirectUrl,
    public: false,
    default_permissions: {
      issues: "write",
      metadata: "read",
    },
    default_events: [],
  };
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderFormHtml(actionUrl: string, manifest: AppManifest): string {
  const escapedAction = escapeHtmlAttr(actionUrl);
  const escapedManifest = escapeHtmlAttr(JSON.stringify(manifest));
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    "<title>Create Feedback Duck GitHub App</title>",
    "</head>",
    "<body>",
    "<p>Redirecting to GitHub to register your Feedback Duck App...</p>",
    `<form id="manifest-form" action="${escapedAction}" method="post">`,
    `  <input type="hidden" name="manifest" value="${escapedManifest}">`,
    '  <button type="submit">Continue to GitHub</button>',
    "</form>",
    '<script>document.getElementById("manifest-form").submit();</script>',
    "</body>",
    "</html>",
  ].join("\n");
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function validateCallbackQuery(
  query: URLSearchParams,
  expectedState: string,
): { ok: true; code: string } | { ok: false; error: string } {
  const state = query.get("state");
  if (state === null || !constantTimeEquals(state, expectedState)) {
    return { ok: false, error: "State parameter does not match." };
  }
  const code = query.get("code");
  if (code === null || code.length === 0 || !CODE_PATTERN.test(code)) {
    return { ok: false, error: "Callback is missing a valid code." };
  }
  return { ok: true, code };
}

function pemBoundary(edge: "BEGIN" | "END", label: string): string {
  return `-----${edge} ${label}-----`;
}

function decodePemBody(pem: string, label: string): Uint8Array {
  const startMarker = pemBoundary("BEGIN", label);
  const endMarker = pemBoundary("END", label);
  const start = pem.indexOf(startMarker);
  const end = pem.indexOf(endMarker);
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("Invalid PEM block.");
  }

  const base64 = pem.slice(start + startMarker.length, end).replace(/\s+/g, "");
  if (base64.length === 0) {
    throw new Error("Private key PEM is empty.");
  }

  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    throw new Error("Private key PEM contains invalid base64.");
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function encodePem(label: string, der: Uint8Array): string {
  let binary = "";
  for (const byte of der) {
    binary += String.fromCharCode(byte);
  }
  const lines = (btoa(binary).match(/.{1,64}/g) ?? []).join("\n");
  return `${pemBoundary("BEGIN", label)}\n${lines}\n${pemBoundary("END", label)}\n`;
}

function encodeDerLength(length: number): Uint8Array {
  if (length < 0x80) {
    return new Uint8Array([length]);
  }
  const bytes: number[] = [];
  let remaining = length;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining >>= 8;
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes]);
}

function encodeDerTlv(tag: number, value: Uint8Array): Uint8Array {
  const lenBytes = encodeDerLength(value.length);
  const out = new Uint8Array(1 + lenBytes.length + value.length);
  out[0] = tag;
  out.set(lenBytes, 1);
  out.set(value, 1 + lenBytes.length);
  return out;
}

function wrapPkcs1InPkcs8(pkcs1Der: Uint8Array): Uint8Array {
  const octet = encodeDerTlv(0x04, pkcs1Der);
  const body = new Uint8Array(PKCS8_VERSION.length + RSA_ENCRYPTION_ALG_ID.length + octet.length);
  body.set(PKCS8_VERSION, 0);
  body.set(RSA_ENCRYPTION_ALG_ID, PKCS8_VERSION.length);
  body.set(octet, PKCS8_VERSION.length + RSA_ENCRYPTION_ALG_ID.length);
  return encodeDerTlv(0x30, body);
}

export function convertPemToPkcs8(pem: string): string {
  const trimmed = pem.trim();
  if (trimmed.includes(pemBoundary("BEGIN", "PRIVATE KEY"))) {
    const pkcs8Der = decodePemBody(trimmed, "PRIVATE KEY");
    return encodePem("PRIVATE KEY", pkcs8Der);
  }
  if (trimmed.includes(pemBoundary("BEGIN", "RSA PRIVATE KEY"))) {
    const pkcs1Der = decodePemBody(trimmed, "RSA PRIVATE KEY");
    return encodePem("PRIVATE KEY", wrapPkcs1InPkcs8(pkcs1Der));
  }
  throw new Error("Unsupported private key format. Expected PKCS#1 or PKCS#8 PEM.");
}

export type ConversionResult =
  | { ok: true; id: number; pem: string; htmlUrl?: string }
  | { ok: false; error: string };

export function parseConversionResponse(body: unknown): ConversionResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "GitHub conversion response is not a JSON object." };
  }
  const record = body as Record<string, unknown>;
  const id = record.id;
  const pem = record.pem;
  const htmlUrl = record.html_url;

  if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) {
    return { ok: false, error: "GitHub conversion response is missing a valid App ID." };
  }
  if (typeof pem !== "string" || pem.trim().length === 0) {
    return { ok: false, error: "GitHub conversion response is missing a private key." };
  }

  if (typeof htmlUrl === "string" && htmlUrl.length > 0) {
    return { ok: true, id, pem, htmlUrl };
  }
  return { ok: true, id, pem };
}

export function formatNextSteps(opts: {
  appId: number;
  keyPath: string;
  htmlUrl?: string;
}): string {
  const lines = ["", "GitHub App registered.", `App ID: ${opts.appId}`];
  if (opts.htmlUrl !== undefined) {
    lines.push(`App URL: ${opts.htmlUrl}`);
  }
  lines.push(
    `PKCS#8 private key written to: ${opts.keyPath} (mode 0600)`,
    "",
    "Set your Cloudflare Worker secrets:",
    "  bunx wrangler secret put GITHUB_APP_ID",
    `  bunx wrangler secret put GITHUB_APP_PRIVATE_KEY < ${opts.keyPath}`,
    "",
    "When prompted for GITHUB_APP_ID, enter:",
    `  ${opts.appId}`,
    "",
    "Next:",
    "1. Install the new GitHub App on your target repositories.",
    "2. Add each repository to apps.json.",
    `3. Delete ${opts.keyPath} after you store it in your password manager.`,
  );
  return lines.join("\n");
}
