// Signed-in calls to the Dashboard API for tests.

import { handleApiRequest } from "../../src/api/router";
import type { Env } from "../../src/env";

export type ApiCall = <T = Record<string, unknown>>(
  path: string,
  method?: string,
  body?: unknown,
) => Promise<{ status: number; data: T }>;

export async function signIn(env: Env, fetchImpl?: typeof fetch): Promise<ApiCall> {
  const options = fetchImpl === undefined ? {} : { fetchImpl };
  const login = await handleApiRequest(
    new Request("https://feedback.example.com/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: env.DASHBOARD_PASSWORD }),
    }),
    env,
  );
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  return async <T>(path: string, method = "GET", body?: unknown) => {
    const response = await handleApiRequest(
      new Request(`https://feedback.example.com${path}`, {
        method,
        headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
        body: body === undefined ? null : JSON.stringify(body),
      }),
      env,
      options,
    );
    return { status: response.status, data: (await response.json()) as T };
  };
}
