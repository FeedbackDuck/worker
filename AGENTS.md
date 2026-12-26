# AGENTS.md — Feedback Duck Worker

A TypeScript Cloudflare Worker for in-app feedback reports. `aws4fetch` is the only runtime dependency.

## Commands

- `./scripts/verify.sh` — Run install, Dashboard typecheck and build, TypeScript, Biome, Worker and Dashboard tests, the secret-leak guard, and a Wrangler dry run.
- `bun run test` — Run Worker and Dashboard Vitest suites.
- `bun run check` — Run Biome lint and format checks in the Worker and Dashboard.
- `bun run dev:dashboard` — Start the Dashboard Vite dev server with the API proxy.
- `bun run build:dashboard` — Build the Dashboard SPA into `dist/dashboard`.
- `bun run setup:github-app` — Register a self-hosted GitHub App via manifest flow.

## Rules

- Write documentation and comments in ASD-STE100 style (active voice, short sentences, no semicolons).
- Keep `aws4fetch` as the only runtime dependency. Add no other package to `dependencies`.
- Never commit `apps.json`, `.dev.vars`, or private key `.pem` files.
- Never log request bodies, headers, IP addresses, or secrets.
- Keep the v2 request/response contract and the `<!-- feedback-relay report:<id> v1 -->` issue marker unchanged.
- Keep `dashboard/` on the `web-dashboard` stack: React 19, TanStack Router and Query, TanStack Table, shadcn/ui, Tailwind v4, and Vite. Do not add Preact back.
- Route Dashboard user text through `dashboard/src/i18n/` and add a stable `data-testid` to every control.
- Keep `/api/*` cookie-auth mutations behind the same-origin guard in `src/auth/csrf.ts`.
- Run `./scripts/verify.sh` before every commit.
