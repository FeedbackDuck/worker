# Feedback Duck contract v2

The v2 API has two routes. `POST /v2/uploads` gives the client a write-once presigned PUT URL per file. `POST /v2/feedback` creates the issue. The Worker never reads media bytes, so a full report costs little CPU.

| File | Mirrors |
| :--- | :--- |
| `uploads.v2.schema.json` | `src/uploads.ts` |
| `feedback.v2.schema.json` | `src/contract.ts` |

## 1. `POST /v2/uploads`

Send `application/json` with a body of at most 16384 bytes. A different content type returns `415`. A larger body returns `413`.

```json
{
  "v": 2,
  "appId": "my-app-ios",
  "installId": "kM3nQ7pR2sT8vW1xY4zA6B",
  "reportId": "3f0c9a5e-6b21-4c0d-9e77-2a4b8d1c5e90",
  "files": [
    { "kind": "screenshot", "size": 182430, "type": "image/jpeg" },
    { "kind": "audio", "size": 64000, "type": "audio/mp4" },
    { "kind": "video", "size": 4200000, "type": "video/mp4" }
  ]
}
```

`files` holds 1 to 3 entries, at most one per kind. The server rejects an unknown key and a second entry with the same kind (`400 duplicate:<kind>`).

| Kind | Content type | Size | R2 key |
| :--- | :--- | :--- | :--- |
| `screenshot` | `image/jpeg` | 1 to 460800 bytes | `shots/<id>.jpg` |
| `audio` | `audio/mp4` | 1 to 524288 bytes | `voice/<id>.m4a` |
| `video` | `video/mp4` | 1 to 4194304 bytes | `video/<id>.mp4` |

A wrong type or size returns `400 invalid:<kind>`.

Response `201`:

```json
{
  "ok": true,
  "uploads": [
    {
      "kind": "screenshot",
      "id": "8f14e45fceea167a5a36dedd4bea2543",
      "url": "https://<account-id>.r2.cloudflarestorage.com/feedback-duck-screenshots/shots/8f14e45fceea167a5a36dedd4bea2543.jpg?X-Amz-Expires=900&X-Amz-Date=...&X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=...&X-Amz-SignedHeaders=content-length%3Bcontent-type%3Bhost%3Bif-none-match%3Bx-amz-meta-app-id%3Bx-amz-meta-report-id&X-Amz-Signature=...",
      "method": "PUT",
      "headers": {
        "content-type": "image/jpeg",
        "content-length": "182430",
        "if-none-match": "*",
        "x-amz-meta-app-id": "my-app-ios",
        "x-amz-meta-report-id": "3f0c9a5e-6b21-4c0d-9e77-2a4b8d1c5e90"
      },
      "expiresAt": "2026-12-08T10:15:00.000Z"
    }
  ]
}
```

`headers` lists exactly the headers that the client must send. R2 returns `403` for a different or missing header, a different size, an extra unsigned `x-amz-meta-*` header, or an expired URL. A second PUT with `if-none-match: *` returns `412`. The URL lives for 15 minutes.

The upload host is `https://<account-id>.r2.cloudflarestorage.com`, not the `MEDIA_BASE_URL` custom domain. An app with a network allowlist or a certificate pin must allow that host too.

Uploads exist for private repositories only. A public repository returns `403 private_repo_only`. A Worker without the R2 values returns `503 uploads_not_configured`.

## 2. `POST /v2/feedback`

Two body forms reach the same issue path.

| Content type | Body |
| :--- | :--- |
| `application/json` | JSON report plus optional `media` IDs. At most 16384 bytes. |
| `multipart/form-data` | `report` part plus optional `screenshot` and `audio` parts. For SDK v3.0 and v3.1 clients. |

Any other content type returns `415`.

### JSON form

The report object matches `feedback.v2.schema.json`. Add the IDs from `POST /v2/uploads`:

```json
{
  "v": 2,
  "appId": "my-app-ios",
  "reportId": "3f0c9a5e-6b21-4c0d-9e77-2a4b8d1c5e90",
  "installId": "kM3nQ7pR2sT8vW1xY4zA6B",
  "type": "bug",
  "title": "Sync stops on the second device",
  "message": "The folder list stays empty after I pair a second phone.",
  "email": "user@example.com",
  "diagnostics": {
    "platform": "ios",
    "osVersion": "18.2",
    "appVersion": "1.4.0",
    "build": "241",
    "locale": "en-US"
  },
  "media": {
    "screenshot": "8f14e45fceea167a5a36dedd4bea2543",
    "audio": "c9f0f895fb98ab9159f51fd0297e236d",
    "video": "45c48cce2e2d7fbdea1afc51c7c6ad26"
  }
}
```

The server does these steps for each ID:

1. `head()` the key. A missing object returns `400 missing:<kind>`.
2. Compare `x-amz-meta-app-id` and `x-amz-meta-report-id` with the report. A mismatch returns `400 invalid:<kind>`.
3. Read small byte ranges, never the whole file. A JPEG needs SOI, a SOF size of at most 2048 px, and EOI. An MP4 or M4A needs `ftyp` as the first box and a `moov` box with a duration in range. The `moov` box can sit at the end of the file.
4. On any failure, delete the object and return `400 invalid:<kind>`.

The issue line uses the duration from `mvhd`. The server never trusts a client duration.

A public repository drops the media IDs. It does not read or delete those objects.

### Multipart form

| Part | Required | Content type | Limit | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `report` | yes | `application/json` | 16384 bytes | JSON object. See `feedback.v2.schema.json`. |
| `screenshot` | no | `image/jpeg` | 460800 bytes | Raw JPEG. 1 to 2048 px per side. Private repos only. |
| `audio` | no | `audio/mp4` | 524288 bytes | AAC `.m4a` voice note. 1 to 125 s. Private repos only. |

The total body cap is 1050624 bytes. It is the sum of the part caps plus 65536 bytes for the report and framing. An unknown part name returns `400 unknown_part`. A `video` part is unknown in v4. A duplicate part returns `400 duplicate_part:<part>`.

```bash
curl -F 'report=<report.json;type=application/json' \
  -F 'screenshot=@shot.jpg;type=image/jpeg' \
  -F 'audio=@note.m4a;type=audio/mp4' \
  https://feedback.example.com/v2/feedback
```

An empty `message` is valid only when the request also carries an `audio` or `video` file. In the multipart form that means an `audio` part. In the JSON form it means `media.audio` or `media.video`.

## Responses for `POST /v2/feedback`

| Status | Body | Meaning |
| :--- | :--- | :--- |
| `201` | `{"ok":true,"reportId":"...","issueUrl":"..."}` | Issue created. `issueUrl` comes only for public repos. |
| `400` | `{"ok":false,"error":"invalid:message"}` | Bad report JSON, schema violation, unknown key, or unknown part. |
| `400` | `{"ok":false,"error":"missing:video"}` | A media ID names an object that is not in R2. |
| `400` | `{"ok":false,"error":"invalid:audio"}` | A media object failed its checks. The server deleted it. |
| `403` | `{"ok":false,"error":"app_not_allowed"}` | Unknown or disabled `appId`. |
| `403` | `{"ok":false,"error":"origin_not_allowed"}` | Browser `Origin` is not listed for this app. |
| `404` | `{"ok":false,"error":"not_found"}` | Path is not `/v2/feedback` or `/v2/uploads`. |
| `405` | `{"ok":false,"error":"method_not_allowed"}` | Method is not `POST` or `OPTIONS`. |
| `413` | `{"ok":false,"error":"payload_too_large"}` | Body is over its cap, or the report part is over 16384 bytes. |
| `415` | `{"ok":false,"error":"unsupported_media_type"}` | Content type is not `application/json` or `multipart/form-data`. |
| `429` | `{"ok":false,"error":"rate_limited"}` | Limit hit. Header `Retry-After: 60`. |
| `502` | `{"ok":false,"error":"upstream_failed"}` | GitHub or R2 failed. Keep the draft and retry later. |
| `503` | `{"ok":false,"error":"uploads_not_configured"}` | `/v2/uploads` only. Set the three R2 values. |

## Stored media

`GET` and `HEAD` serve stored media:

- `/v2/s/<32-hex>.jpg` returns a JPEG.
- `/v2/a/<32-hex>.m4a` returns `audio/mp4`. It supports a single `Range: bytes=` header.
- `/v2/v/<32-hex>.mp4` returns `video/mp4`. It supports a single `Range: bytes=` header.

Media URLs expire after 90 days. A public repository drops `email`, `screenshot`, `audio`, and `video`.

## Client rules

1. Generate a new `reportId` for each report. Use UUID v4. Reuse it for the upload request and the report.
2. Generate `installId` once per install. Use 16 random bytes in base64url form.
3. Call `POST /v2/uploads` first when the report has files. Then PUT each file in under 15 minutes with the exact headers. Then send the JSON report.
4. Keep a local draft. Delete the draft only after a 2xx response.
5. Retry on `429`, `502`, or a network error. Retry on the next launch. A retried PUT with `if-none-match: *` returns `412` when the first PUT already stored the file. Treat `412` as success.
6. Never send a device ID, a device model, or raw logs.
7. Do not add report fields. The server rejects unknown keys.