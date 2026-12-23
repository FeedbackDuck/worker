// Worker bindings and secrets. Rate limit, D1, and R2 bindings live in wrangler.jsonc.
// MEDIA_BASE_URL is the public HTTPS origin for stored media.
// Set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY with `wrangler secret put`.
// Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY for direct
// uploads. Without them POST /v2/uploads returns 503.
// Set ENCRYPTION_KEY (32-byte base64) to encrypt channel credentials in D1.
// Configure Dashboard auth with CF_ACCESS_TEAM_DOMAIN + CF_ACCESS_AUD or DASHBOARD_PASSWORD.

export interface Env {
  RL_INSTALL: RateLimit;
  RL_APP: RateLimit;
  RL_UPLOAD: RateLimit;
  RL_AUTH?: RateLimit;
  SHOTS: R2Bucket;
  DB?: D1Database;
  MEDIA_BASE_URL: string;
  GITHUB_APP_ID?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  // R2 S3 endpoint values for presigned PUT URLs.
  R2_ACCOUNT_ID?: string;
  R2_BUCKET_NAME: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  // v5 Dashboard vault & auth settings.
  ENCRYPTION_KEY?: string;
  DASHBOARD_PASSWORD?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  SETUP_TOKEN?: string;
  // Shared secret of the GitHub webhook that closes and reopens reports.
  GITHUB_WEBHOOK_SECRET?: string;
}
