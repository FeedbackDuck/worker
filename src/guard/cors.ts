// CORS helpers. Pure functions keep the routing in src/index.ts thin.

import type { ExtraHeaders } from "../http";

export const CORS_METHODS = "POST, OPTIONS";
export const CORS_HEADERS = "content-type";
export const CORS_MAX_AGE = "600";

// A request without an Origin header is not a browser request, so allow it.
export function originAllowed(origins: readonly string[], origin: string | null): boolean {
  if (origin === null) {
    return true;
  }
  return origins.includes(origin);
}

// Echo only the exact allowed origin, never "*".
export function corsHeaders(origin: string | null): ExtraHeaders {
  if (origin === null) {
    return {};
  }
  return {
    "access-control-allow-origin": origin,
    vary: "Origin",
  };
}

export function isPreflightOriginAllowed(
  origin: string | null,
  isKnown: (origin: string) => boolean,
): boolean {
  return origin !== null && isKnown(origin);
}

export function preflightResponse(origin: string): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": CORS_METHODS,
      "access-control-allow-headers": CORS_HEADERS,
      "access-control-max-age": CORS_MAX_AGE,
      vary: "Origin",
    },
  });
}
