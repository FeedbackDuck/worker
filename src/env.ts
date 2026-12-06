// Worker bindings and secrets. Rate limit bindings live in wrangler.jsonc.
// SCREENSHOT_BASE_URL is the public HTTPS origin for stored media.
// Set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY with `wrangler secret put`.

export interface Env {
  RL_INSTALL: RateLimit;
  RL_APP: RateLimit;
  SHOTS: R2Bucket;
  SCREENSHOT_BASE_URL: string;
  GITHUB_APP_ID: string;
  GITHUB_APP_PRIVATE_KEY: string;
}
