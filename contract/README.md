# Feedback Duck contract v2

`POST /v2/feedback` with a `multipart/form-data` body. The `report` part holds JSON. The file `feedback.v2.schema.json` mirrors `src/contract.ts`.

## Parts

| Part | Required | Content type | Limit | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `report` | yes | `application/json` | 16384 bytes | JSON object. See `feedback.v2.schema.json`. |
| `screenshot` | no | `image/jpeg` | 460800 bytes | Raw JPEG. 1 to 2048 px per side. Private repos only. |
| `audio` | no | `audio/mp4` | 524288 bytes | AAC `.m4a` voice note. 1 to 125 s. Private repos only. |
| `video` | no | `video/mp4` | 4194304 bytes | H.264 `.mp4` screen video with an `avc1` sample entry. 1 to 32 s. Private repos only. |

The total body cap is 5244928 bytes. It is the sum of the part caps plus 65536 bytes for the report and framing. An unknown part name or a duplicate part returns `400`.
Add `"dictated": true` to the report when the message came from on-device dictation.
An empty `message` is valid only when the request also carries an `audio` or `video` part.

## Request example

```bash
curl -F 'report=<report.json;type=application/json' \
  -F 'screenshot=@shot.jpg;type=image/jpeg' \
  -F 'audio=@note.m4a;type=audio/mp4' \
  -F 'video=@clip.mp4;type=video/mp4' \
  https://feedback.example.com/v2/feedback
```

`report.json`:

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
  "dictated": false,
  "diagnostics": {
    "platform": "ios",
    "osVersion": "18.2",
    "appVersion": "1.4.0",
    "build": "241",
    "locale": "en-US"
  }
}
```

## Responses

| Status | Body | Meaning |
| :--- | :--- | :--- |
| `201` | `{"ok":true,"reportId":"...","issueUrl":"..."}` | Issue created. `issueUrl` comes only for public repos. |
| `400` | `{"ok":false,"error":"invalid:message"}` | Bad report JSON, schema violation, unknown part, or duplicate part. |
| `403` | `{"ok":false,"error":"app_not_allowed"}` | Unknown or disabled `appId`. |
| `403` | `{"ok":false,"error":"origin_not_allowed"}` | Browser `Origin` is not listed for this app. |
| `404` | `{"ok":false,"error":"not_found"}` | Path is not `/v2/feedback`. |
| `405` | `{"ok":false,"error":"method_not_allowed"}` | Method is not `POST` or `OPTIONS`. |
| `413` | `{"ok":false,"error":"payload_too_large"}` | Body is over 5244928 bytes or the report part is over 16384 bytes. |
| `415` | `{"ok":false,"error":"unsupported_media_type"}` | Content type is not `multipart/form-data`. |
| `429` | `{"ok":false,"error":"rate_limited"}` | Limit hit. Header `Retry-After: 60`. |
| `502` | `{"ok":false,"error":"upstream_failed"}` | GitHub failed. Keep the draft and retry later. |

## Stored media

`GET` and `HEAD` serve stored media:

- `/v2/s/<32-hex>.jpg` returns a JPEG.
- `/v2/a/<32-hex>.m4a` returns `audio/mp4`. It supports a single `Range: bytes=` header.
- `/v2/v/<32-hex>.mp4` returns `video/mp4`. It supports a single `Range: bytes=` header.

Media URLs expire after 90 days. A public repository drops `email`, `screenshot`, `audio`, and `video`.

## Client rules

1. Generate a new `reportId` for each report. Use UUID v4.
2. Generate `installId` once per install. Use 16 random bytes in base64url form.
3. Keep a local draft. Delete the draft only after a 2xx response.
4. Retry on `429`, `502`, or a network error. Retry on the next launch.
5. Never send a device ID, a device model, or raw logs.
6. Do not add report fields. The server rejects unknown keys.