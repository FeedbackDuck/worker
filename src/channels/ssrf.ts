// Strict SSRF guard for user-configured outbound URLs (webhooks, self-hosted GitLab, Jira).
// Enforces HTTPS-only, blocks loopback/private/link-local/metadata IPs, and disables redirects.

export class SsrfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SsrfError";
  }
}

const OUTBOUND_TIMEOUT_MS = 8000;

function parseIpv4(host: string): [number, number, number, number] | null {
  const parts = host.split(".");
  if (parts.length !== 4) {
    return null;
  }
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const n = Number(part);
    if (n < 0 || n > 255) {
      return null;
    }
    nums.push(n);
  }
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0, nums[3] ?? 0];
}

function isBlockedIpv4(ip: [number, number, number, number]): boolean {
  const [a, b] = ip;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // Link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isBlockedIpv6(rawHost: string): boolean {
  const host = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
  if (!host.includes(":")) {
    return false;
  }
  const lower = host.toLowerCase();
  if (lower === "::" || lower === "::1" || /^0*:0*:0*:0*:0*:0*:0*:0*1?$/.test(lower)) {
    return true;
  }
  // Link-local (fe80::/10) and Unique Local (fc00::/7).
  if (/^fe[89ab][0-9a-f]:/.test(lower) || /^f[cd][0-9a-f]{2}:/.test(lower)) {
    return true;
  }
  // IPv4-mapped IPv6 (::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (lower.startsWith("::ffff:")) {
    return true;
  }
  return false;
}

export function assertSafeHttpsUrl(rawUrl: string): URL {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0 || rawUrl.length > 2048) {
    throw new SsrfError("invalid_url");
  }
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new SsrfError("invalid_url");
  }
  if (url.protocol !== "https:") {
    throw new SsrfError("https_required");
  }
  if (url.username.length > 0 || url.password.length > 0) {
    throw new SsrfError("credentials_in_url_blocked");
  }

  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (
    host.length === 0 ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) {
    throw new SsrfError("blocked_host");
  }

  // Block integer/hex/octal single-label IP representations (e.g. 2130706433 or 0x7f000001).
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) {
    throw new SsrfError("blocked_ip");
  }

  const ipv4 = parseIpv4(host);
  if (ipv4 !== null && isBlockedIpv4(ipv4)) {
    throw new SsrfError("blocked_ip");
  }
  if (isBlockedIpv6(host)) {
    throw new SsrfError("blocked_ip");
  }
  return url;
}

export async function fetchSafeOutbound(
  fetchImpl: typeof fetch,
  rawUrl: string,
  init: RequestInit,
): Promise<Response> {
  const url = assertSafeHttpsUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OUTBOUND_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url.toString(), {
      ...init,
      redirect: "manual",
      signal: controller.signal,
    });
    if (response.status >= 300 && response.status < 400) {
      throw new SsrfError("redirect_blocked");
    }
    return response;
  } finally {
    clearTimeout(timer);
  }
}
