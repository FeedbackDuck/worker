# AGENTS.md — Feedback Duck Worker

A zero-dependency TypeScript Cloudflare Worker for in-app feedback reports.

## Commands

- `./scripts/verify.sh` — Run install, typecheck, Biome check, Vitest, and Wrangler dry run.
- `bun run test` — Run Vitest unit tests.
- `bun run check` — Run Biome lint and format checks.
- `bun run setup:github-app` — Register a self-hosted GitHub App via manifest flow.

## Rules

- Write documentation and comments in ASD-STE100 style (active voice, short sentences, no semicolons).
- Keep zero runtime dependencies in `src/`.
- Never commit `apps.json`, `.dev.vars`, or private key `.pem` files.
- Never log request bodies, headers, IP addresses, or secrets.
- Keep the v2 request/response contract and the `<!-- feedback-relay report:<id> v1 -->` issue marker unchanged.
- Run `./scripts/verify.sh` before every commit.
