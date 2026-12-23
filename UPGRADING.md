# Upgrading

- [v5 to v6](#from-v5-to-v600)
- [v4 to v5](#from-v4x-to-v500)

# From v5 to v6.0.0

SDK `v3.x` clients need zero changes. Your reports, apps, connections, and sends stay. Every app keeps its current behavior until you add a rule.

## 1. Save a Bookmark and Apply the Migration

Apply the migration before the deploy. The v5 Worker keeps working on the new schema, so there is no downtime.

```bash
bunx wrangler d1 time-travel info feedback-duck
bun run db:migrate:remote
```

The first command prints a bookmark. Save it. D1 keeps the history for 7 days on the Free plan and 30 days on the Paid plan. If the upgrade fails, this command restores the database and removes every report that arrived after the bookmark:

```bash
bunx wrangler d1 time-travel restore feedback-duck --bookmark=<bookmark>
```

Do not use `wrangler d1 export` for this backup. Cloudflare does not support it for a database with a search index (FTS5).

## 2. Deploy

```bash
bun run deploy
```

## 3. Optional: Turn On GitHub Close Sync

1. Make a secret and save it in the Worker. Keep a copy for step 3.

   ```bash
   openssl rand -hex 32
   bunx wrangler secret put GITHUB_WEBHOOK_SECRET
   ```

2. Open the settings of your GitHub App and make the webhook **Active**.
3. Set the webhook URL to `https://<your-domain>/v2/github/webhook`, and paste the secret.
4. Open **Permissions & events** and subscribe to **Issues**. The App already has the permission.

If Cloudflare Access protects your domain, keep the bypass for `/v2/*`. The Worker checks the signature of each webhook.

# From v4.x to v5.0.0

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
