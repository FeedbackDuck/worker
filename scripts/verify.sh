#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

echo "[verify] bun install --frozen-lockfile"
bun install --frozen-lockfile

echo "[verify] ensure apps.json exists"
bun scripts/ensure-apps.mjs

echo "[verify] dashboard typecheck and build"
bun run --cwd dashboard typecheck
bun run build:dashboard

echo "[verify] typecheck"
bun run typecheck

echo "[verify] biome check"
bunx biome check .
bun run --cwd dashboard lint

echo "[verify] vitest run"
bunx vitest run
bun run --cwd dashboard test

echo "[verify] wrangler deploy --dry-run"
bunx wrangler deploy --dry-run --outdir dist

echo "[verify] secret-leak guard"
leaks="$(git ls-files | grep -E '(^|/)(\.env(\..*)?|.*\.kdbx|.*\.p8|.*\.keystore)$' | grep -vE '\.env\.example$|\.dev\.vars\.example$' || true)"
if [ -n "$leaks" ]; then
  echo "[verify] ERROR: tracked secret files:" >&2
  echo "$leaks" >&2
  exit 1
fi
if git grep -nE 'BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY' -- ':!test/**' ':!dashboard/tests/**' ':!src/github/app-auth.ts' ':!scripts/github-app/manifest.ts' ':!**/*.md'; then
  echo "[verify] ERROR: private key material found in tracked source" >&2
  exit 1
fi

echo "[verify] all checks passed"
