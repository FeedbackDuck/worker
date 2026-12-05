// Minimal GitHub REST client. No runtime dependencies.

export const GITHUB_API_BASE = "https://api.github.com";
// Current supported REST API version. See
// https://docs.github.com/en/rest/about-the-rest-api/api-versions
export const GITHUB_API_VERSION = "2026-03-10";
export const GITHUB_ACCEPT = "application/vnd.github+json";
export const GITHUB_USER_AGENT = "feedback-duck";
export const GITHUB_TIMEOUT_MS = 8000;

export type AuthScheme = "Bearer" | "token";

export async function githubFetch(
  path: string,
  init: RequestInit,
  token: string,
  kind: AuthScheme = "Bearer",
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("accept", GITHUB_ACCEPT);
  headers.set("x-github-api-version", GITHUB_API_VERSION);
  headers.set("user-agent", GITHUB_USER_AGENT);
  headers.set("authorization", `${kind} ${token}`);

  // A hung GitHub call must not hang the request. The caller maps the abort to 502.
  const signal = init.signal ?? AbortSignal.timeout(GITHUB_TIMEOUT_MS);
  return fetchImpl(`${GITHUB_API_BASE}${path}`, { ...init, headers, signal });
}
