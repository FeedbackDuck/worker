#!/usr/bin/env bash
set -euo pipefail

# Post one sample report to the feedback endpoint.
# Usage:
#   ./scripts/smoke.sh --local
#   ENDPOINT=https://feedback.example.com/v2/feedback APP_ID=my-app-ios ./scripts/smoke.sh
#
# Upload mode (default when a file is set):
#   SHOT=/path/shot.jpg AUDIO=/path/note.m4a VIDEO=/path/clip.mp4 ./scripts/smoke.sh
#   It calls POST /v2/uploads, PUTs each file to R2, then sends a JSON report.
#
# Multipart mode (SDK v3.0 and v3.1):
#   MODE=multipart SHOT=/path/shot.jpg AUDIO=/path/note.m4a ./scripts/smoke.sh
#   A video part is not part of the v4 multipart form.

ENDPOINT="${ENDPOINT:-http://localhost:8787/v2/feedback}"
if [ "${1:-}" = "--local" ]; then
  ENDPOINT="http://localhost:8787/v2/feedback"
fi
BASE_ENDPOINT="${ENDPOINT%/v2/feedback}"
FEEDBACK_URL="${BASE_ENDPOINT}/v2/feedback"
UPLOADS_URL="${BASE_ENDPOINT}/v2/uploads"
APP_ID="${APP_ID:-my-app-ios}"

report_id=$(uuidgen | tr 'A-Z' 'a-z')
install_id=$(openssl rand -base64 16 | tr '+/' '-_' | tr -d '=')

mode="${MODE:-}"
if [ -z "$mode" ]; then
  if [ -n "${SHOT:-}" ] || [ -n "${AUDIO:-}" ] || [ -n "${VIDEO:-}" ]; then
    mode="upload"
  else
    mode="multipart"
  fi
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

report_file="$work/report.json"
body_file="$work/response.json"

# Print one `kind<TAB>id<TAB>url` line per upload from the /v2/uploads response.
upload_plan() {
  bun -e '
    const body = JSON.parse(process.argv[1]);
    for (const upload of body.uploads) {
      console.log([upload.kind, upload.id, upload.url].join("\t"));
    }
  ' "$1"
}

write_report() {
  # $1 is an optional JSON object for the `media` key, or empty.
  local media_json="${1:-}"
  local media_line=""
  if [ -n "$media_json" ]; then
    media_line=$(printf ',\n  "media": %s' "$media_json")
  fi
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
  }${media_line}
}
JSON
}

post_report() {
  local extra=("$@")
  if ! status=$(curl -sS -o "$body_file" -w '%{http_code}' \
    "${extra[@]}" \
    "$FEEDBACK_URL"); then
    echo "smoke failed: curl could not reach ${FEEDBACK_URL}" >&2
    exit 1
  fi
  echo "report: ${status} $(cat "$body_file")"
  if [ "$status" != "201" ]; then
    echo "smoke failed: expected 201, got ${status}" >&2
    exit 1
  fi
}

if [ "$mode" = "multipart" ]; then
  echo "mode: multipart"
  write_report ""
  parts=(-F "report=<${report_file};type=application/json")
  if [ -n "${SHOT:-}" ]; then
    parts+=(-F "screenshot=@${SHOT};type=image/jpeg")
  fi
  if [ -n "${AUDIO:-}" ]; then
    parts+=(-F "audio=@${AUDIO};type=audio/mp4")
  fi
  if [ -n "${VIDEO:-}" ]; then
    echo "smoke failed: the v4 multipart form has no video part; use upload mode" >&2
    exit 1
  fi
  post_report "${parts[@]}"
  echo "smoke passed"
  exit 0
fi

echo "mode: upload"

files_json=""
size_of() {
  wc -c < "$1" | tr -d ' '
}

append_file() {
  local kind="$1" path="$2" type="$3" entry
  entry=$(printf '{"kind":"%s","size":%s,"type":"%s"}' "$kind" "$(size_of "$path")" "$type")
  if [ -z "$files_json" ]; then
    files_json="$entry"
  else
    files_json="${files_json},${entry}"
  fi
}

if [ -n "${SHOT:-}" ]; then
  append_file screenshot "$SHOT" "image/jpeg"
fi
if [ -n "${AUDIO:-}" ]; then
  append_file audio "$AUDIO" "audio/mp4"
fi
if [ -n "${VIDEO:-}" ]; then
  append_file video "$VIDEO" "video/mp4"
fi

if [ -z "$files_json" ]; then
  echo "no media files set: sending a text-only JSON report"
  write_report ""
  post_report -H 'content-type: application/json' --data-binary "@${report_file}"
  echo "smoke passed"
  exit 0
fi

uploads_file="$work/uploads.json"
cat > "$uploads_file" <<JSON
{
  "v": 2,
  "appId": "${APP_ID}",
  "installId": "${install_id}",
  "reportId": "${report_id}",
  "files": [${files_json}]
}
JSON

if ! status=$(curl -sS -o "$body_file" -w '%{http_code}' \
  -H 'content-type: application/json' \
  --data-binary "@${uploads_file}" \
  "$UPLOADS_URL"); then
  echo "smoke failed: curl could not reach ${UPLOADS_URL}" >&2
  exit 1
fi
echo "uploads: ${status} $(cat "$body_file")"
if [ "$status" != "201" ]; then
  echo "smoke failed: expected 201 from /v2/uploads, got ${status}" >&2
  exit 1
fi

plan=$(upload_plan "$(cat "$body_file")")
media_json=""
while IFS=$'\t' read -r kind id url; do
  [ -n "$kind" ] || continue
  case "$kind" in
    screenshot) path="$SHOT"; type="image/jpeg" ;;
    audio) path="$AUDIO"; type="audio/mp4" ;;
    video) path="$VIDEO"; type="video/mp4" ;;
    *) echo "smoke failed: unknown kind ${kind}" >&2; exit 1 ;;
  esac

  put_status=$(curl -sS -o /dev/null -w '%{http_code}' -X PUT \
    -H "content-type: ${type}" \
    -H "content-length: $(size_of "$path")" \
    -H 'if-none-match: *' \
    -H "x-amz-meta-app-id: ${APP_ID}" \
    -H "x-amz-meta-report-id: ${report_id}" \
    --data-binary "@${path}" \
    "$url")
  echo "put ${kind}: ${put_status}"
  if [ "$put_status" != "200" ]; then
    echo "smoke failed: PUT ${kind} returned ${put_status}" >&2
    exit 1
  fi

  entry=$(printf '"%s":"%s"' "$kind" "$id")
  if [ -z "$media_json" ]; then
    media_json="{$entry}"
  else
    media_json="${media_json%\}},\"${kind}\":\"${id}\"}"
  fi
done <<< "$plan"

write_report "$media_json"
post_report -H 'content-type: application/json' --data-binary "@${report_file}"
echo "smoke passed"