# Changelog

All notable changes to this project are in this file.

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