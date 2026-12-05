// Small JSON response helpers.

export type ExtraHeaders = Record<string, string>;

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
