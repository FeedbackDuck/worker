// Small JSON response helpers.

export type ExtraHeaders = Record<string, string>;

// `application/json` with optional charset and parameters.
export function isJsonContentType(value: string | null): boolean {
  if (value === null) {
    return false;
  }
  const mediaType = value.split(";")[0]?.trim().toLowerCase();
  return mediaType === "application/json";
}

export function json(status: number, body: unknown, extraHeaders: ExtraHeaders = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

export function errorJson(
  status: number,
  error: string,
  extraHeaders: ExtraHeaders = {},
): Response {
  return json(status, { ok: false, error }, extraHeaders);
}
