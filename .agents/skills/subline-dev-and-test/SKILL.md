---
name: subline-dev-and-test
description: >-
  Use this skill when developing features, fixing bugs, or validating changes
  in SubLine (indoor-soccer-tracker), including running Vitest unit/security
  tests, oxlint, TypeScript builds, and local Cloudflare Pages + D1 emulation.
---

# SubLine Local Dev & Verification

Follow this workflow whenever modifying code in `src/` or `functions/`.

## 1. Required Verification Gate (Before Committing)

Run all three checks from the repository root and confirm zero errors/warnings:

```bash
npm test
npm run lint
npm run build
```

- `npm test` runs Vitest on `src/lib/engine.test.ts` (timer/sub/fairness/blue-card logic) and `functions/api/_auth.test.ts` (PBKDF2, token signing/revocation, sanitization, admin fail-closed checks).
- `npm run lint` runs `oxlint` across TypeScript and TSX files.
- `npm run build` runs `tsc -b` (covering both `tsconfig.app.json` and `tsconfig.functions.json`) followed by `vite build` into `dist/`.

## 2. Adding or Changing Logic

- **Soccer timing / fairness / sub queue / blue card rules:** Keep logic pure in `src/lib/engine.ts` and add unit tests in `src/lib/engine.test.ts`.
- **Auth, cookies, rate limiting, CSRF, or D1 queries:** Keep security primitives in `functions/api/_auth.ts` and add tests in `functions/api/_auth.test.ts`.
- **TypeScript coverage:** Remember `functions/` uses `@cloudflare/workers-types` via `tsconfig.functions.json`; verify both app and worker compilation with `npm run build`.

## 3. Running Locally

- **Frontend-only (Demo Mode works with zero backend config):**
  ```bash
  npm run dev
  ```
- **Full-stack with local Cloudflare Pages Functions + D1:**
  1. Ensure local migrations are applied:
     ```bash
     npm run cf:migrate:local
     ```
  2. Create a gitignored `.dev.vars` (never commit it) with at least `SESSION_SECRET` (32+ chars) and `ADMIN_EMAILS=you@example.com` if testing team unlock or admin routes.
  3. Build and start Wrangler Pages dev:
     ```bash
     npm run cf:dev
     ```
  4. Verify `GET http://localhost:8788/api/health` returns `ok: true`, `d1Bound: true`, `d1Healthy: true`.
