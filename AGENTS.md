# SubLine — Agent Instructions (`AGENTS.md`)

SubLine (`indoor-soccer-tracker`) is a mobile-first indoor soccer substitution and playtime tracker PWA built with **React 19 + TypeScript + Vite 8** on the frontend and **Cloudflare Pages Functions + Cloudflare D1** on the backend.

## Architecture Map

- **Frontend (`src/`):**
  - `src/App.tsx`: Mode routing (`welcome`, `demo`, `team`, `admin`), URL bootstrap (`/?demo=1`, `/?demo=reset`, `/?team=CODE`, `/?admin=1`, `/admin`), and cloud sync orchestration.
  - `src/lib/engine.ts` (+ `engine.test.ts`): Pure match/timer/substitution/fairness/blue-card state machine (`executeBatchSubs`, `getPositionBalance`, etc.). Keep core soccer timing and fairness math pure and unit-tested here.
  - `src/lib/storage.ts`: `localStorage` persistence, demo squad bootstrap, bulk roster parser/formatter.
  - `src/lib/sync.ts`: API client for `/api/auth/*`, `/api/admin/*`, and `/api/teams/*` plus offline/cloud state merge.
  - `src/components/`: `WelcomeView`, `AdminView`, `RosterView`, `GameSetupView`, `LiveGameView`, `HistoryView`.
- **Cloudflare Pages Functions (`functions/api/`):**
  - `_middleware.ts`: Same-origin CSRF enforcement on mutating methods, fail-closed `/api/admin/*` gate, `Cache-Control: no-store`, and `X-Content-Type-Options: nosniff`.
  - `_auth.ts` (+ `_auth.test.ts`): Length-bounded PBKDF2-SHA256 (100k iterations) password hashing, timing-equalized verification, HMAC-SHA256 signed cookies/tokens, PKCE helpers, D1 sliding-window rate limiting, and RS256-pinned Cloudflare Zero Trust Access JWT verification.
  - `_helpers.ts`: Shared bounded JSON parser (`readBoundedJson`), DRY roster normalizer (`sanitizeRosterInput`), CSPRNG team code generator, and generic `503` responses.
  - `health.ts`: `GET /api/health` returning D1 and auth configuration status.
  - `auth/google/*`, `auth/me.ts`, `auth/logout.ts`: Admin OAuth + session lifecycle.
  - `admin/teams/*`: Admin-only CRUD for teams, rosters, and password rotation.
  - `teams/[code].ts`, `teams/[code]/unlock.ts`: Team password unlock (30-day revocable token) and tenant-isolated state sync.
- **Database (`migrations/`):**
  - `0001_init.sql`: `teams` and `game_logs` tables.
  - `0002_auth_and_teams.sql`: Team metadata, `password_hash`, `token_version`, and `auth_rate_limits`.
- **Static & Security Headers (`public/`):**
  - `_headers`: Strict CSP, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, HSTS, and no-cache on `/sw.js`.

## Non-Negotiable Security Invariants

1. **Fail closed on admin auth:** Never allow admin access if `ADMIN_EMAILS` or `SESSION_SECRET` is missing.
2. **Never store passwords in `state_json` or plaintext:** Team passwords must only be stored as salted PBKDF2-SHA256 hashes in `teams.password_hash`.
3. **Preserve token revocation:** Rotating a team password must increment `teams.token_version` so existing 30-day team tokens are immediately rejected.
4. **Prevent team enumeration & cross-team IDOR:** Keep uniform `401` responses, timing-equalized dummy PBKDF2 checks, and `WHERE game_logs.team_code = excluded.team_code` on `game_logs` upserts.
5. **No secrets or personal infra IDs in git:** Never commit `wrangler.toml`, `.dev.vars`, `SESSION_SECRET`, `ADMIN_EMAILS`, `GOOGLE_CLIENT_SECRET`, personal domains, or D1 UUIDs. Use `wrangler.example.toml` as the tracked template.
6. **Preserve CSP & middleware hardening:** Do not weaken `public/_headers` or the same-origin checks in `functions/api/_middleware.ts`.

## Standard Commands

```bash
npm ci                     # Clean dependency install
npm run lint               # Run strict oxlint across the repo
npm test                   # Run Vitest unit tests (engine + auth/security)
npm run build              # Type-check (tsc -b) + Vite production build -> dist/
npm run dev                # Local Vite dev server (Demo Mode works standalone)
npm run cf:migrate:local   # Apply D1 migrations to local Wrangler state (requires local wrangler.toml)
npm run cf:dev             # Build + local Cloudflare Pages Functions + D1 dev
npm run cf:migrate:remote  # Apply D1 migrations to remote Cloudflare D1
```

## Repo Skills (`.agents/skills/`)

Activate the matching skill before executing specialized workflows:
- `subline-dev-and-test`: Verification gates, local dev, and unit/security test guidelines.
- `subline-d1-migrations`: Creating, testing, and applying Cloudflare D1 SQL migrations safely.
- `subline-cloudflare-deploy`: Deploying, configuring bindings/secrets, and verifying `/api/health` on Cloudflare Pages.
- `subline-ui-preview`: Mobile sideline UX checks (390×844), Demo/Admin/Team flows, and PWA verification.
