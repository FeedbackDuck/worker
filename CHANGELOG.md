# Changelog

All notable changes to this project are in this file.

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