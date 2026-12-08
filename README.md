<p align="center"><img src="docs/brand/feedback-duck.svg" width="96" alt="Feedback Duck"></p>

# Feedback Duck Worker

A stateless Cloudflare Worker that turns in-app feedback into GitHub issues.
Apps send one multipart HTTP POST request. The Worker keeps no database.
GitHub stores all report text. Cloudflare R2 stores private-repo screenshots, voice notes, and screen videos.

- **Website:** https://feedbackduck.eslamx.com
- **Mobile SDKs (iOS & Android):** https://github.com/FeedbackDuck/sdk

## Deploy with one click

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/FeedbackDuck/worker)

The button copies this repository to your GitHub account, creates the R2 bucket and rate limits, and deploys the Worker. The Worker has no public URL yet: `workers_dev` is off on purpose. Finish these steps in your copy:

1. Run `bun run setup:github-app` to create your own GitHub App. Install it on the repos that get feedback.
2. Run the two `wrangler secret put` commands that the setup prints (`GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`).
3. Copy `apps.example.json` to `apps.json` and add your apps. `apps.json` is in `.gitignore`, so commit it with `git add -f apps.json`. Keep your copy private if you do not want to show your app list.
4. Add a custom domain under `routes` in `wrangler.jsonc` (see [Add a custom domain](#4-add-a-custom-domain)) and set `MEDIA_BASE_URL` to `https://<your-domain>`.
5. Push. Cloudflare Workers Builds deploys the new version. Send a test with `scripts/smoke.sh`.

## How it works

1. An app sends `POST /v2/feedback` with a `multipart/form-data` body. The `report` part matches `contract/feedback.v2.schema.json`.
2. The Worker checks the parts, the `appId` in `apps.json`, and two rate limits.
3. The Worker signs a GitHub App JWT with WebCrypto and gets an installation token.
4. The Worker checks the repository `private` flag. It drops `email`, `screenshot`, `audio`, and `video` for public repositories.
5. The Worker creates a labeled GitHub issue and returns `201`. For public repositories, the response also carries `issueUrl`. The SDK shows it as a "View on GitHub" link on the thanks step.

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
- **Webhooks:** Disabled

When GitHub redirects back, the command converts the key to PKCS#8 and writes it with mode `0600`.
It prints your App ID and the exact `wrangler secret put` commands without printing the key.

Install the new GitHub App on each target repository or organization.

### 3. Configure `apps.json`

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
./scripts/verify.sh && bunx wrangler deploy
```

Delete `.github-app.pkcs8.pem` after you save the key in your password manager.

## Screenshots, voice notes, screen videos, and R2

`POST /v2/feedback` takes up to four parts:

- `report` (required): JSON text. It matches `contract/feedback.v2.schema.json`. Max 16384 bytes.
- `screenshot` (optional): raw JPEG data. Decoded size 1 to 460800 bytes. 1 to 2048 pixels per side.
- `audio` (optional): raw AAC data in an `.m4a` container. Size 1 to 524288 bytes. Duration 1 to 125 seconds.
- `video` (optional): H.264 data in an `.mp4` container with an `avc1` sample entry. Size 1 to 4194304 bytes. Duration 1 to 32 seconds.

The total request body cap is 5244928 bytes. It is the sum of the part caps plus 65536 bytes for the report and the multipart framing.

For public repositories, the Worker drops the email, the screenshot, the voice note, and the screen video.
For private repositories, the Worker writes the JPEG under `shots/`, the voice note under `voice/`, and the screen video under `video/` in the `SHOTS` R2 bucket.
It then links every stored file in the issue.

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

### CPU time

The Worker reads the whole request into memory before it checks the parts. Measured on v3.1.0 with `wrangler tail` (2026-12-08):

| Report | Body | CPU time | Wall time |
|---|---|---|---|
| Screenshot only (450 KB) | 0.46 MB | 14 ms | 1.8 s |
| Video only (30 s, 3.9 MB) | 3.9 MB | 28 ms | 1.9 s |
| Screenshot + voice note + video | 4.85 MB | 35 ms | 2.1 s |
| Rejected screenshot (400) | 4.7 MB | 17 ms | 0.05 s |

Workers Free allows 10 ms of CPU time per request. Workers Paid allows 30 s by default. All test requests above completed with outcome `ok`. Use Workers Paid if you accept video reports.

## Privacy

- The Worker writes no logs.
- Workers observability and logpush stay off.
- The Worker stores no report text.
- R2 stores only private-repo screenshots, voice notes, and screen videos for 90 days.
- The Worker drops `email`, `screenshot`, `audio`, and `video` for public repositories.
- The Worker uses `installId` only as a rate-limit key and never writes it to issues.

## Local development

Create a gitignored `.dev.vars` file with `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY`.
Then run:

```bash
bun run dev
./scripts/smoke.sh --local
```

Run `./scripts/verify.sh` to execute typecheck, Biome checks, Vitest, and a Wrangler dry run.

## Layout

| Path | Purpose |
| :--- | :--- |
| `src/` | Worker code with zero runtime dependencies. |
| `scripts/setup-github-app.ts` | GitHub App manifest registration CLI. |
| `contract/` | JSON Schema 2020-12 and v2 API contract docs. |
| `CHANGELOG.md` | Release history and the v1 to v2 migration table. |
| `apps.example.json` | Example `apps.json` configuration. |
| `scripts/verify.sh` | Typecheck, Biome, Vitest, and Wrangler dry run. |
| `scripts/smoke.sh` | Sends one sample report to an endpoint. |
