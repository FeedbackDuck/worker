// Two Rate Limiting bindings: one per install, one per app.
// Over limit returns 429 with Retry-After: 60.

import type { Env } from "../env";

export const RETRY_AFTER_SECONDS = "60";

export type RateLimiter = Pick<RateLimit, "limit">;

export async function allows(limiter: RateLimiter, key: string): Promise<boolean> {
  const { success } = await limiter.limit({ key });
  return success;
}

// The install limit runs first, so a single install cannot burn the app budget.
export async function checkLimits(
  env: Pick<Env, "RL_INSTALL" | "RL_APP">,
  appId: string,
  installId: string,
): Promise<boolean> {
  if (!(await allows(env.RL_INSTALL, `${appId}:${installId}`))) {
    return false;
  }
  return allows(env.RL_APP, appId);
}

// Upload requests get their own per-install budget. One report needs one
// upload request, so the limit matches the report limit.
export async function checkUploadLimit(
  env: Pick<Env, "RL_UPLOAD">,
  appId: string,
  installId: string,
): Promise<boolean> {
  return allows(env.RL_UPLOAD, `${appId}:${installId}`);
}
