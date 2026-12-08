// Worker bindings and secrets. Rate limit bindings live in wrangler.jsonc.
// MEDIA_BASE_URL is the public HTTPS origin for stored media.
// Set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY with `wrangler secret put`.
// Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY for direct
// uploads. Without them POST /v2/uploads returns 503.

export interface Env {
  RL_INSTALL: RateLimit;
  RL_APP: RateLimit;
  RL_UPLOAD: RateLimit;
  SHOTS: R2Bucket;
  MEDIA_BASE_URL: string;
  GITHUB_APP_ID: string;
  GITHUB_APP_PRIVATE_KEY: string;
  // R2 S3 endpoint values for presigned PUT URLs.
  R2_ACCOUNT_ID?: string;
  R2_BUCKET_NAME: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
}
