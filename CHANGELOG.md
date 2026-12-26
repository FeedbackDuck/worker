# Changelog

All notable changes to this project are in this file.

## 6.1.0 — 2026-12-26

This release moves the Dashboard to the React and shadcn-admin stack. The Worker API, D1 schema, auth contract, and SDK `v3.x` wire contract do not change.

### Changed

- **Dashboard SPA:** `dashboard/` now uses React 19, TypeScript, TanStack Router file routes with zod search state, TanStack Query, TanStack Table, shadcn/ui, and Tailwind v4. The root Bun workspace installs its packages, and Vite builds it into `dist/dashboard`.
- **Design:** The Dashboard keeps the approved console tokens in oklch Light and Dark themes. Inter and Manrope are self-hosted, and the private shell sets `noindex, nofollow`.
- **Languages:** English and Arabic dictionaries drive all UI text. The theme drawer switches the language and the text direction.
- **Security:** Cookie-authenticated `/api/*` mutations reject cross-origin requests with `403 cross_origin_forbidden`. `dashboard/public/_headers` sets a strict CSP and security headers.
- **Quality:** Dashboard tests use Vitest, Testing Library, and happy-dom. `./scripts/verify.sh` checks the Dashboard typecheck, build, lint, and tests, and it now runs a secret-leak guard.

## 6.0.0 — 2026-12-23

This release replaces the Dashboard and adds products, routing rules, approval, linked duplicates, and GitHub close sync. SDK `v3.x` apps need no change. Apply migration `0002_console.sql` **before** you deploy. See [UPGRADING.md](UPGRADING.md).

### Added

- **New Dashboard:** A GitHub-like layout with a sidebar, a report list, and one page for each report. Every page and search has its own address.
- **Products:** Group the apps of one product. The Dashboard shows the open reports of each product and app.
- **Search filters and saved views:** Search with `is:`, `status:`, `product:`, `app:`, `type:`, `platform:`, `sent:`, and `has:`. Save a search as a view in the sidebar.
- **Routing rules:** Send, hold for approval, keep in the inbox, or mark as spam. The first rule that matches decides. Product rules run before app rules. Each rule shows how many of the last 100 reports it matches.
- **Approval:** A held report waits in Triage. Approve one report, or many at the same time.
- **Deliveries page:** See every send in one list, and retry all failed sends with one button.
- **Linked duplicates:** The report page shows similar reports. A link closes the repeat and adds a comment to the GitHub issue of the original. The comment holds the platform, the versions, and the report count only.
- **GitHub close sync (optional):** With `GITHUB_WEBHOOK_SECRET`, `POST /v2/github/webhook` closes or reopens the report when its GitHub issue changes.
- **Report numbers and history:** Each report has a short number, and its page shows each status change, send, and link.

### Changed

- **Due retries need no Cron Trigger.** New reports and Dashboard visits also run them. The Cron Trigger is optional now.
- `DELETE /api/apps/:id` returns `409 confirm_required` when the app has reports. Repeat the app ID in `?confirm=` to delete it.
- `POST /api/reports/:id/deliver` returns `409 delivery_exists` when the report already has a send to that channel. Use the retry of that send.
- `deliverySummary` in the reports API has a `state` field, and the CSV export has a `number` column.
- The Dashboard uses its own small stylesheet. Tailwind is not a dependency now.

### Fixed

- Two requests at the same time cannot create two issues for one report. This covers retries, approvals, and an app that sends a report again.
- A send that stopped in the middle shows as failed after 10 minutes, and you can retry it. It stayed in progress forever before. **Retry all** skips it, because the other tool may have the issue already.
- A missing GitHub App setup shows a clear failure. It returned `500` before.
- Bulk actions and exports work with more than 100 reports. D1 allows 100 bound values in one query.

## 5.0.0 — 2026-12-14

This release adds Cloudflare D1 storage, a built-in Dashboard SPA on Workers Static Assets, dual-mode authentication, and multi-channel one-way fan-out while staying 100% wire-compatible with SDK `v3.x`.

### Added

- **Built-in Dashboard SPA (`dashboard/`):** Preact + Vite + Tailwind v4 app served via Workers Static Assets (`not_found_handling: "single-page-application"`, `run_worker_first: ["/v2/*", "/api/*"]`, zero Worker CPU for UI navigation/assets). Includes Inbox with SQLite FTS5 search, multi-facet filters, bulk triage, CSV/JSON export (with spreadsheet formula neutralization), inline screenshot lightbox, audio/video players with 90-day expiry fallback, private internal notes, Apps manager, Connections & Channels manager, and Settings.
- **Cloudflare D1 schema (`migrations/0001_init.sql`):** 7 tables (`settings`, `apps`, `connections`, `app_channels`, `reports`, `report_notes`, `report_deliveries`) plus `reports_fts` with column-scoped `AFTER UPDATE OF title, message, email` trigger.
- **Dual-mode auth + fallback `/setup`:** Cloudflare Access RS256 JWKS verification (`jose`), built-in `DASHBOARD_PASSWORD` signed `HttpOnly` cookie (`RL_AUTH` rate limit: 5/60 s), and one-time `/api/setup` with optional `SETUP_TOKEN` that locks permanently to `404` once configured.
- **AES-256-GCM Secret Vault (`ENCRYPTION_KEY`):** Encrypts reusable provider credentials in D1 (`v1:<iv>:<ct>`). API responses return masked hints only.
- **Channel Plugin Engine & Delivery Outbox:** One-way fan-out to 0..N channels per app via `ctx.waitUntil()`, exponential-backoff retries (`1m`, `5m`, `30m`, `2h`, `12h`, max 5 attempts) via 5-minute Cron Trigger, manual Retry, and manual Push to any enabled channel.
- **Wave 1 Channel Adapters:**
  - **GitHub Issues:** Supports env-default GitHub App secrets, encrypted D1 GitHub App PEM, or fine-grained PAT. Preserves live public-repo PII/media stripping strictly on outbound public GitHub issues.
  - **Linear:** GraphQL `issueCreate` mutation (`teamId`, optional `labelIds`/`priority`, sanitized Markdown).
  - **Jira Cloud:** REST API v3 `POST /rest/api/3/issue` with Basic Auth and deterministic Atlassian Document Format (ADF v1) builder.
  - **GitLab Issues:** REST API v4 supporting `gitlab.com` and SSRF-checked self-hosted GitLab hosts.
  - **HMAC Generic Webhook:** Versioned JSON envelope with `X-Feedback-Duck-Timestamp`, `X-Feedback-Duck-Signature-256`, and strict SSRF guard (HTTPS-only, private/loopback/metadata IP blocking, redirects disabled).
- **Idempotent `apps.json` importer:** `bun run migrate:apps-json` imports existing `apps.json` entries into D1 `apps`, auto-wires the env-default GitHub connection, and creates per-app GitHub channels.
- **Upgrade guide:** Added `UPGRADING.md` covering `v4.x` to `v5.0.0`.

### Compatibility

- Existing SDK `v3.x` apps (`POST /v2/uploads`, `POST /v2/feedback` JSON + legacy multipart, `GET /v2/{s,a,v}/*`) require zero client changes.
- Stateless GitHub-only deployments that do not want D1 can stay on `v4.0.2`.

## 4.0.2 — 2026-12-08

### Performance

- The GitHub installation token is shared across isolates in the same data center through the Cache API. A new isolate reads the token instead of an RSA import, an RS256 signature, and two GitHub calls. The entry is encrypted with AES-GCM.
- No API change. On `workers.dev` the cache does nothing and the old behavior stays.

## 4.0.1 — 2026-12-08

### Performance

- One ranged `get` of the first 64 KiB replaces `head()` in each media check. The call returns the object size and custom metadata, so a check needs no separate call for them.
- A JPEG under 64 KiB needs one R2 call. A larger JPEG needs a second 2-byte read for EOI.
- A faststart MP4 or M4A needs one R2 call. The box walk uses the first read and adds one 16-byte header read per box past it, then a `moov` read when `moov` is out of range.
- No API change. Same checks and same errors.

## 4.0.0 — 2026-12-08

This release is a breaking change for clients that send a `video` part.

### Breaking

- `POST /v2/feedback` no longer accepts a `video` multipart part. A `video` part returns `400 unknown_part`. Use `POST /v2/uploads` and the JSON report form to send a screen video.

### Added

- `POST /v2/uploads`. It returns one write-once presigned PUT URL per file: `screenshot`, `audio`, and `video`. The client PUTs each file straight to R2, so the media bytes never pass through the Worker. A full v3.1 report used 35 ms CPU on the Free plan limit of 10 ms.
- `application/json` form of `POST /v2/feedback`. It carries the report plus optional `media` IDs. The Worker checks each object with `head()` and small range reads, then deletes an object that fails.
- Rate limit `RL_UPLOAD` (namespace `1003`, 3 requests per 60 seconds per install).
- `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`. Without the API token, `/v2/uploads` returns `503 uploads_not_configured`.
- Runtime dependency `aws4fetch` `1.0.20`. It is the only runtime dependency.
- `contract/uploads.v2.schema.json` and the `media` field in `contract/feedback.v2.schema.json`.
- `SHOT=`, `AUDIO=`, and `VIDEO=` upload mode in `scripts/smoke.sh`.

### Changed

- `MAX_BODY_BYTES` is 1050624 bytes for the multipart form: the screenshot and audio caps plus 65536 bytes of framing.
- R2 custom metadata keys are `app-id` and `report-id`, the same names that a presigned PUT receives.
- The issue line for a JSON report takes the duration from the stored file, never from the client.
- Cleanup after a failed issue call deletes only the objects that the Worker wrote. A client's uploaded file stays for its next try.

## 3.1.0 — 2026-12-07

Additive release. Older SDKs work unchanged.

### Added

- Optional `video` part with `video/mp4` bytes in `POST /v2/feedback`. The Worker stores it in R2 under `video/`.
- Checks for the new part: an `ftyp` box at byte 4, an `avc1` sample entry under `moov/trak/mdia/minf/stbl/stsd`, and an `mvhd` duration of 1 to 32 seconds. The issue line takes the duration from `mvhd`, never from the client.
- `GET` and `HEAD /v2/v/<32-hex>.mp4` to serve screen videos with `video/mp4`. Single `Range: bytes=` requests return `206`.
- `ReportOptions.hasVideo`. An empty `message` is valid when the request carries an `audio` or `video` part.
- Title fallback `Screen video (m:ss)`. The voice-note title wins when both media parts exist.

### Changed

- Media retention is 90 days for every media type, down from 180 days. `AUDIO_EXPIRY_DAYS` and `audioExpiryDate` become `MEDIA_EXPIRY_DAYS = 90` and `mediaExpiryDate`.
- `MAX_BODY_BYTES` is computed from the part caps plus 65536 bytes for the report and framing. It is 5244928 bytes now.
- The R2 lifecycle rule must cover `shots/`, `voice/`, and `video/` with 90 days. Existing objects older than 90 days are deleted when the rule changes. Old issue lines still show their 180-day date.
- Public repositories drop the `video` part, the same as `audio` and `screenshot`.
- `MEDIA_BASE_URL` now builds `/v2/s/`, `/v2/a/`, and `/v2/v/` links.

## 3.0.0 — 2026-12-06

This release is a breaking change. It has no aliases and no deprecation path.

### Added

- `POST /v2/feedback` with a `multipart/form-data` body.
- Optional `audio` part for an AAC `.m4a` voice note. The Worker stores it in R2 under `voice/`.
- `GET` and `HEAD /v2/a/<32-hex>.m4a` to serve voice notes. Single `Range: bytes=` requests return `206`.
- Optional `"dictated": true` report field. The issue body then carries a hidden marker.
- `contract/feedback.v2.schema.json`.

### Changed

- The `screenshot` part now carries raw JPEG bytes. The Worker no longer reads base64 from the report.
- The report part uses `"v": 2`.
- The issue body adds a voice note line with the duration and the expiry date.
- `SCREENSHOT_BASE_URL` is renamed to `MEDIA_BASE_URL` with no alias. It holds the public origin only. The Worker builds `/v2/s/` and `/v2/a/` links from it.
- The R2 lifecycle rule must cover `voice/` too. Keep the 180-day expiry.

### Removed

- `POST /v1/feedback` and its JSON body.
- `GET` and `HEAD /v1/s/<32-hex>.jpg`.
- The base64 `screenshot` field in the report.

### Migration table

| v1 | v2 |
| :--- | :--- |
| `POST /v1/feedback` with JSON | `POST /v2/feedback` with `multipart/form-data` |
| `"v": 1` | `"v": 2` |
| `screenshot` base64 field | `screenshot` part with `image/jpeg` bytes |
| `message` is required, 1 to 5000 chars | `report.message` is 0 to 5000 chars only with audio, else 1 to 5000 chars |
| No voice note | `audio` part with an AAC `.m4a` file, 1 to 125 s |
| Body cap 720896 bytes | Body cap 1200000 bytes and report cap 16384 bytes |
| `GET /v1/s/<hex>.jpg` | `GET /v2/s/<hex>.jpg` |
| No audio route | `GET /v2/a/<hex>.m4a` with range support |
| `SCREENSHOT_BASE_URL` ends with `/v1/s/` | `MEDIA_BASE_URL` is the origin only |

## 1.0.0

- Initial public release. JSON `POST /v1/feedback` with optional base64 screenshot.