# Feedback Duck contract v1

`POST /v1/feedback` with a JSON body. The file `feedback.v1.schema.json` mirrors `src/contract.ts`.

## Request example

```json
{
  "v": 1,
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
  }
}
```

## Responses

| Status | Body | Meaning |
| :--- | :--- | :--- |
| `201` | `{"ok":true,"reportId":"...","issueUrl":"..."}` | Issue created. `issueUrl` comes only for public repos. |
| `400` | `{"ok":false,"error":"invalid:message"}` | Bad JSON, schema violation, or unknown key. |
| `403` | `{"ok":false,"error":"app_not_allowed"}` | Unknown or disabled `appId`. |
| `403` | `{"ok":false,"error":"origin_not_allowed"}` | Browser `Origin` is not listed for this app. |
| `404` | `{"ok":false,"error":"not_found"}` | Path is not `/v1/feedback`. |
| `405` | `{"ok":false,"error":"method_not_allowed"}` | Method is not `POST` or `OPTIONS`. |
| `413` | `{"ok":false,"error":"payload_too_large"}` | Body is over 16 KB. |
| `429` | `{"ok":false,"error":"rate_limited"}` | Limit hit. Header `Retry-After: 60`. |
| `502` | `{"ok":false,"error":"upstream_failed"}` | GitHub failed. Keep the draft and retry later. |

## Client rules

1. Generate a new `reportId` for each report. Use UUID v4.
2. Generate `installId` once per install. Use 16 random bytes in base64url form.
3. Keep a local draft. Delete the draft only after a 2xx response.
4. Retry on `429`, `502`, or a network error. Retry on the next launch.
5. Never send a device ID, a device model, or raw logs.
6. Do not add fields. The server rejects unknown keys.
