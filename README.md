<p align="center"><img src="docs/brand/feedback-duck.svg" width="96" alt="Feedback Duck"></p>

# Feedback Duck Worker

A self-hosted Cloudflare Worker that stores in-app feedback in D1, serves a built-in triage Dashboard on Workers Static Assets, stores screenshots/voice/video in R2, and fans out reports to GitHub, Linear, Jira Cloud, GitLab, and HMAC webhooks.

Existing SDK `v3.x` clients work with zero wire changes. Looking for the stateless GitHub-only Worker without D1? Pin tag `v4.0.2`. Do you upgrade from `v4.x` or `v5`? See [UPGRADING.md](UPGRADING.md).

- **Website:** https://feedbackduck.eslamx.com
- **Mobile SDKs (iOS, Android, Flutter, React Native):** https://github.com/FeedbackDuck/sdk

## Deploy with one click

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/FeedbackDuck/worker)

The button copies this repository to your GitHub account, creates the D1 database, R2 bucket, and rate limits, builds the React and shadcn-admin Dashboard SPA, and deploys the Worker. `workers_dev` is off on purpose. Finish these steps in your copy:

1. Apply the D1 schema: `bun run db:migrate:remote`.
2. Set `ENCRYPTION_KEY` (`openssl rand -base64 32 | bunx wrangler secret put ENCRYPTION_KEY`) to encrypt integration tokens in D1.
3. Configure Dashboard auth: set `DASHBOARD_PASSWORD` (`wrangler secret put`), configure Cloudflare Access (`CF_ACCESS_TEAM_DOMAIN` + `CF_ACCESS_AUD`), or open `/` once to complete first-run browser `/setup` (locks to `404` once saved).
4. Add a custom domain under `routes` in `wrangler.jsonc` and set `MEDIA_BASE_URL` to `https://<your-domain>`.
5. Optional for media uploads: set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`.
6. Optional for GitHub App: run `bun run setup:github-app` and set `GITHUB_APP_ID` + `GITHUB_APP_PRIVATE_KEY`, or add GitHub / Linear / Jira Cloud / GitLab / Webhook connections inside the Dashboard UI.

## How it works

1. The app sends `POST /v2/uploads` for write-once presigned R2 PUT URLs and uploads screenshots, voice notes, or screen videos straight to R2.
2. The app sends `POST /v2/feedback` with the JSON report and media IDs.
3. The Worker validates the payload, checks `apps` in D1 and rate limits, and runs your routing rules. It saves the report and its deliveries in one `db.batch()` and returns `201`.
4. `ctx.waitUntil()` sends the report to its destinations in parallel (GitHub, Linear, Jira Cloud v3 ADF, GitLab, HMAC Webhook). Failed sends try again with exponential backoff. New reports, Dashboard visits, and the optional 5-minute Cron Trigger run the due retries.
5. Owners work in the Dashboard at `/`, served from Workers Static Assets (zero Worker CPU).

## Dashboard

- **Triage** shows new reports from every app. Approve, link, resolve, or mark them as spam, one at a time or many together.
- **Products** group the apps of one product, such as the iOS and Android apps.
- **Search** uses filters: `is:open type:bug app:my-app-ios sent:failed has:video crash`. Save a search as a view.
- **Routing** decides where a report goes. The first rule that matches decides, and product rules run before app rules. Each rule shows how many past reports it matches before you save it.
- **Deliveries** lists every send and retries all failed ones.

The Dashboard SPA in `dashboard/` uses React 19, TypeScript, TanStack Router file routes with zod search state, TanStack Query, TanStack Table, shadcn/ui, and Tailwind v4. It builds into `dist/dashboard` through the root Bun workspace. English and Arabic dictionaries in `dashboard/src/i18n/` drive the UI text and RTL layout. Self-hosted Inter and Manrope fonts and a strict CSP in `dashboard/public/_headers` complete the private shell.

| Rule action | Result |
| :--- | :--- |
| Send to destinations | Creates an issue immediately. |
| Hold for approval | Waits in Triage until you approve it. |
| Keep in the inbox | Stores the report and sends nothing. |
| Mark as spam | Closes the report and sends nothing. |

### GitHub close sync

Set `GITHUB_WEBHOOK_SECRET` and the webhook of your GitHub App to close a report when its issue closes. The steps are in [UPGRADING.md](UPGRADING.md#3-optional-turn-on-github-close-sync).

## Manual deployment

### 1. Clone and install

```bash
git clone https://github.com/FeedbackDuck/worker.git
cd worker
bun install
```

### 2. Create your GitHub App

Run the manifest setup command to register a private GitHub App:

```bash
bun run setup:github-app
```

Pass `--org <your-org>` to create the App under a GitHub organization instead of your personal account:

```bash
bun run setup:github-app --org your-org
```

The command opens your browser to confirm App creation with these permissions:

- **Issues:** Read and write
- **Metadata:** Read-only
- **Webhooks:** Disabled. You can turn them on later for [GitHub close sync](#github-close-sync).

When GitHub redirects back, the command converts the key to PKCS#8 and writes it with mode `0600`.
It prints your App ID and the exact `wrangler secret put` commands without printing the key.

Install the new GitHub App on each target repository or organization.

### 3. Configure `apps.json`

With D1, you add apps in the Dashboard, and `apps.json` is only a source for `bun run migrate:apps-json`. A deployment without D1 reads its apps from this file.

Copy the example file and add your applications:

```bash
cp apps.example.json apps.json
```

`apps.json` is gitignored so your private repository list stays out of git:

```json
{
  "my-app-ios": {
    "repo": "your-org/my-app-ios",
    "enabled": true,
    "origins": []
  },
  "my-app-web": {
    "repo": "your-org/my-app-web",
    "enabled": true,
    "origins": ["https://app.example.com"]
  }
}
```

- `appId` is a public key, not a secret.
- `origins` lists allowed browser origins for web apps. Native apps send no `Origin` header.
- Set `"enabled": false` and redeploy to disable an app immediately.

### 4. Add a custom domain

`wrangler.jsonc` keeps `workers_dev` and `preview_urls` off by default.
Add a custom domain route under `routes` and set `MEDIA_BASE_URL` to the same origin:

```jsonc
{
  "vars": {
    "MEDIA_BASE_URL": "https://feedback.example.com"
  },
  "routes": [
    { "pattern": "feedback.example.com", "custom_domain": true }
  ]
}
```

### 5. Set secrets and deploy

```bash
bunx wrangler secret put GITHUB_APP_ID
bunx wrangler secret put GITHUB_APP_PRIVATE_KEY < .github-app.pkcs8.pem
bunx wrangler secret put R2_ACCESS_KEY_ID
bunx wrangler secret put R2_SECRET_ACCESS_KEY
./scripts/verify.sh && bunx wrangler deploy
```

Delete `.github-app.pkcs8.pem` after you save the key in your password manager.
The two R2 secrets come from [Direct uploads and R2](#direct-uploads-and-r2). Without them, media uploads return `503 uploads_not_configured`.

## Direct uploads and R2

A report can carry a screenshot, a voice note, and a screen video. The Worker never reads their bytes. The client writes them straight to R2 with a short-lived signed URL.

### 1. Create an R2 API token

1. Open **R2 > Manage API Tokens** in the Cloudflare dashboard.
2. Choose **Create Account API token**.
3. Set the permission to **Object Read & Write**.
4. Limit it to your media bucket only. Do not grant access to all buckets.
5. Copy the access key ID and the secret access key. Cloudflare shows the secret once.

### 2. Set the four R2 values

```bash
bunx wrangler secret put R2_ACCESS_KEY_ID
bunx wrangler secret put R2_SECRET_ACCESS_KEY
```

Set the other two in `wrangler.jsonc`:

```jsonc
{
  "vars": {
    "R2_ACCOUNT_ID": "023e105f4ecef8ad9ca31a8372d0c353",
    "R2_BUCKET_NAME": "feedback-duck-screenshots"
  }
}
```

`R2_BUCKET_NAME` must match the `SHOTS` binding. `R2_ACCOUNT_ID` is the value in your dashboard URL or on the R2 overview page.

The signed upload host is `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com`. It is not `MEDIA_BASE_URL` and not your custom domain. An app that uses a network allowlist or a certificate pin must allow that host too.

Without the token, `POST /v2/uploads` returns `503 uploads_not_configured`. There is no fallback to an upload through the Worker.

### 3. File sizes and limits

| File | Content type | Size | Duration | Key |
| :--- | :--- | :--- | :--- | :--- |
| `screenshot` | `image/jpeg` | 1 to 460800 bytes | 1 to 2048 px per side | `shots/<id>.jpg` |
| `audio` | `audio/mp4` | 1 to 524288 bytes | 1 to 125 s | `voice/<id>.m4a` |
| `video` | `video/mp4` | 1 to 4194304 bytes | 1 to 32 s, H.264 `avc1` | `video/<id>.mp4` |

A URL lives for 15 minutes. It is write-once: a second PUT returns `412`. The Worker signs `content-type`, `content-length`, `if-none-match`, and the two report metadata headers. R2 rejects a different size, a different type, a changed metadata value, or an extra unsigned `x-amz-meta-*` header with `403`.

Before it files the issue, the Worker reads the first 64 KiB of each object, plus a few small range reads. A JPEG needs SOI, a SOF size, and EOI. An MP4 or M4A needs `ftyp` first and a `moov` box with a duration in range. A file that fails is deleted and the report gets `400 invalid:<kind>`.

For public repositories, the Worker drops the email and every media file. The upload route also refuses public repositories, because a public repo has nothing to protect and nothing to store.

`GET` and `HEAD` serve stored media:

- `/v2/s/<32-hex>.jpg` returns the JPEG.
- `/v2/a/<32-hex>.m4a` returns the voice note with `audio/mp4`. It supports single `Range: bytes=` requests, because Safari needs them to play media.
- `/v2/v/<32-hex>.mp4` returns the screen video with `video/mp4`. It supports the same single `Range: bytes=` requests.

All media paths send `nosniff`, `noindex`, and sandbox CSP headers.
Configure an R2 bucket lifecycle rule to expire objects after 90 days.
The rules must cover `shots/`, `voice/`, and `video/`. You can also apply one rule to the whole bucket:

```bash
bunx wrangler r2 bucket lifecycle add feedback-duck-screenshots expire-shots shots/ --expire-days 90
bunx wrangler r2 bucket lifecycle add feedback-duck-screenshots expire-voice voice/ --expire-days 90
bunx wrangler r2 bucket lifecycle add feedback-duck-screenshots expire-video video/ --expire-days 90
```

Existing objects older than 90 days are deleted when the rule changes. Old issue lines still show their 180-day date.

### 4. CPU time

Measured with `wrangler tail` (top-level `cpuTime`, 2026-12-08):

| Request | v4.0.0 | v4.0.1 | v4.0.2 |
|---|---|---|---|
| `POST /v2/uploads` | 2 to 7 ms | 5 to 11 ms | 2 to 7 ms |
| JSON report, no media | 2 to 3 ms | not measured | not measured |
| JSON report, one media file | 3 to 7 ms | not measured | not measured |
| JSON report, screenshot + voice note + video | 10 to 21 ms | 6 to 15 ms | 6 to 12 ms |
| v3.1.0 multipart report with all three (before) | 35 ms | 35 ms | 35 ms |

v4.0.1 checks each media file with 1 to 3 R2 calls (v4.0.0: about 5). v4.0.2 shares the GitHub token through the Cache API, so the token import and two GitHub calls happen once per data center. The Cache API only works on a custom domain, so keep the route from [Add a custom domain](#4-add-a-custom-domain).

Workers Free allows 10 ms of CPU time per request. In 7 live runs on v4.0.2, all 7 `/v2/uploads` requests stayed at or under 7 ms, 4 of 7 three-media reports stayed at 6 to 8 ms, and 3 hit 11 to 12 ms. All requests completed with outcome `ok`.

### 5. The multipart form for older SDKs

`POST /v2/feedback` still accepts `multipart/form-data` for SDK v3.0 and v3.1 clients:

- `report` (required): JSON text. It matches `contract/feedback.v2.schema.json`. Max 16384 bytes.
- `screenshot` (optional): raw JPEG data. 1 to 460800 bytes. 1 to 2048 pixels per side.
- `audio` (optional): raw AAC data in an `.m4a` container. 1 to 524288 bytes. 1 to 125 seconds.

The total request body cap is 1050624 bytes. It is the sum of the part caps plus 65536 bytes for the report and the multipart framing. A `video` part returns `400 unknown_part`. Send a screen video with the upload route and the JSON form instead.

## Privacy

- The Worker writes no logs.
- Workers observability and logpush stay off.
- D1 in your own Cloudflare account stores each report: the text, the optional email, and the device facts. Set a retention time in the Dashboard settings, or delete reports there.
- R2 stores screenshots, voice notes, and screen videos for 90 days.
- An issue in a public repository never gets the email or media.
- A comment about a linked report holds the platform, the versions, and the report count only.
- A presigned upload URL grants write access to one key for 15 minutes. The client holds it, not the Worker.
- The Worker uses `installId` only as a rate-limit key and never writes it to issues.

## Local development

Create a gitignored `.dev.vars` file with `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`.
Then run:

```bash
bun run dev
./scripts/smoke.sh --local
```

The Dashboard runs through Vite with an API proxy to Wrangler:

```bash
bun run dev            # Wrangler API on http://127.0.0.1:8787
bun run dev:dashboard  # Dashboard on http://localhost:5173
```

Run `./scripts/verify.sh` to execute install, Dashboard typecheck and build, TypeScript checks, Biome checks, Worker and Dashboard tests, the secret-leak guard, and a Wrangler dry run.

## Layout

| Path | Purpose |
| :--- | :--- |
| `src/` | Worker code. |
| `dashboard/` | The Dashboard SPA (React 19, TanStack Router, shadcn/ui, Tailwind v4, Vite). |
| `migrations/` | The D1 schema. |
| `scripts/setup-github-app.ts` | GitHub App manifest registration CLI. |
| `contract/` | JSON Schema 2020-12 for the upload request and the report, plus the v2 API contract docs. |
| `CHANGELOG.md` | Release history and the v1 to v2 migration table. |
| `apps.example.json` | Example `apps.json` configuration. |
| `scripts/verify.sh` | Install, typecheck, build, Biome, Worker and Dashboard tests, secret guard, and Wrangler dry run. |
| `scripts/smoke.sh` | Sends one sample report, over the upload route or the multipart form. |
