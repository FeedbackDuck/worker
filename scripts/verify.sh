#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

echo "[verify] bun install --frozen-lockfile"
bun install --frozen-lockfile

echo "[verify] ensure apps.json exists"
bun scripts/ensure-apps.mjs

echo "[verify] build dashboard SPA"
bun run build:dashboard

echo "[verify] typecheck"
bun run typecheck

echo "[verify] biome check ."
bunx biome check .

echo "[verify] vitest run"
bunx vitest run

echo "[verify] wrangler deploy --dry-run"
bunx wrangler deploy --dry-run --outdir dist

echo "[verify] all checks passed"
