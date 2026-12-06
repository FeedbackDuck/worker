#!/usr/bin/env bash
set -euo pipefail

# Post one sample report to the feedback endpoint.
# Usage:
#   ./scripts/smoke.sh --local
#   ENDPOINT=https://feedback.example.com/v2/feedback APP_ID=my-app-ios ./scripts/smoke.sh
# Add SHOT=/path/shot.jpg or AUDIO=/path/note.m4a to test the binary parts.

ENDPOINT="${ENDPOINT:-http://localhost:8787/v2/feedback}"
APP_ID="${APP_ID:-my-app-ios}"

if [ "${1:-}" = "--local" ]; then
  ENDPOINT="http://localhost:8787/v2/feedback"
fi

report_id=$(uuidgen | tr 'A-Z' 'a-z')
install_id=$(openssl rand -base64 16 | tr '+/' '-_' | tr -d '=')

report_file=$(mktemp)
body_file=$(mktemp)
trap 'rm -f "$report_file" "$body_file"' EXIT

cat > "$report_file" <<JSON
{
  "v": 2,
  "appId": "${APP_ID}",
  "reportId": "${report_id}",
  "installId": "${install_id}",
  "type": "bug",
  "message": "Smoke test from scripts/smoke.sh",
  "dictated": false,
  "diagnostics": {
    "platform": "cli",
    "osVersion": "$(uname -s) $(uname -r)",
    "appVersion": "1.0.0",
    "build": "0",
    "locale": "en-US"
  }
}
JSON

parts=(-F "report=<${report_file};type=application/json")
if [ -n "${SHOT:-}" ]; then
  parts+=(-F "screenshot=@${SHOT};type=image/jpeg")
fi
if [ -n "${AUDIO:-}" ]; then
  parts+=(-F "audio=@${AUDIO};type=audio/mp4")
fi

if ! status=$(curl -sS -o "$body_file" -w '%{http_code}' \
  "${parts[@]}" \
  "$ENDPOINT"); then
  echo "smoke failed: curl could not reach ${ENDPOINT}" >&2
  exit 1
fi

echo "endpoint: ${ENDPOINT}"
echo "status: ${status}"
echo "body: $(cat "$body_file")"

if [ "$status" != "201" ]; then
  echo "smoke failed: expected 201, got ${status}" >&2
  exit 1
fi

echo "smoke passed"