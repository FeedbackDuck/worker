# Changelog

All notable changes to this project are in this file.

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