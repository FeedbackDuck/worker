# Upgrading from Worker v4.x to v5.0.0

SDK `v3.x` clients need zero changes. Your existing `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, and R2 secrets keep working unchanged.

## 1. Create the D1 Database

```bash
bunx wrangler d1 create feedback-duck
```

Add the printed `d1_databases` binding (`binding: "DB"`), `RL_AUTH` rate limit (`namespace_id: "1004"`, `limit: 5`, `period: 60`), `assets` block, and `triggers.crons` (`["*/5 * * * *"]`) to your `wrangler.jsonc`.

## 2. Apply Migrations and Import `apps.json`

```bash
bun run db:migrate:remote
bun run migrate:apps-json -- --remote --file apps.json --db feedback-duck
```

The importer is idempotent. It inserts each app from `apps.json`, registers your env-default GitHub App connection (`env-default-github`), and wires each app's GitHub channel.

## 3. Set v5 Secrets

Generate a 32-byte master key to encrypt integration credentials in D1 (store a backup in your password manager):

```bash
openssl rand -base64 32 | bunx wrangler secret put ENCRYPTION_KEY
```

Configure Dashboard authentication using either:

- **Option A — Cloudflare Access (recommended for teams up to 50 free):**
  Set `CF_ACCESS_TEAM_DOMAIN` (`https://<team>.cloudflareaccess.com`) and `CF_ACCESS_AUD` in `wrangler.jsonc` `vars` (or as secrets), and create a Cloudflare Access self-hosted app guarding your custom domain while bypassing `/v2/*`.
- **Option B — Built-in Admin Password:**
  ```bash
  bunx wrangler secret put DASHBOARD_PASSWORD
  ```
- **Option C — First-Run Browser `/setup`:**
  Leave both unset (optionally set `SETUP_TOKEN`) and open `https://<your-domain>/` right after deploy to set the initial password. The `/setup` route locks permanently to `404` once saved.

## 4. Build and Deploy

```bash
bun run deploy
```

Verify live CPU stays at or under 10 ms on Workers Free with `bunx wrangler tail` and open `https://<your-domain>/` to confirm your migrated apps and inbox load.
