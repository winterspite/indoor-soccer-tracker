# SubLine — Indoor Soccer Sub & Playtime Tracker

Mobile-first PWA built for fast-paced indoor soccer sidelines. Runs offline on your phone, lets anyone test an **Interactive Public Demo** with zero password, and supports **password-protected teams** managed through an **Admin Portal** powered by **Cloudflare Pages + Pages Functions + D1**.

## Access Modes

1. **Public Interactive Demo (No Password):** Visit the site (or `/?demo=1`, or `/?demo=reset` for a fresh slate) and tap **Try Interactive Demo** to test a pre-loaded 12-player squad with live subs, GK tracking, blue cards, halftime handoff, and season history — sandboxed 100% in your browser with zero access to real teams.
2. **Team Password Access (Coaches & Parents):** Share a direct invite link (`https://<your-domain>/?team=TEAM-U13`) + Team Password with coaches and parents. They unlock once per phone (30-day revocable signed token) and sync rosters, live games, and post-game reports via Cloudflare D1.
3. **Admin Portal (`/admin` or `/?admin=1`):** Protected by **Cloudflare Zero Trust Access** and/or **Google OAuth 2.0 (PKCE)** against a fail-closed `ADMIN_EMAILS` allowlist. Create teams, bulk-paste rosters, set/rotate team passwords (instantly revoking old tokens), copy ready-to-text parent invite messages, or jump directly into coaching any team.

---

## Sideline Features

- **Free-Form Hockey-Style Subs:** Single-screen split view (**On Field** vs **Bench**), large one-handed tap targets, live headcount guardrail (`6/6 ON`), and tabular timers. Tap any players coming **OFF** and going **ON** in any order, then tap **Make Subs** (or **Clear**).
- **Fairness + Fatigue Sorting:** Tracks **Field Time**, **Current Shift**, **Bench Time**, and **GK Time** separately; auto-sorts Bench by least playing time and highlights overdue shifts with haptic vibration.
- **Goalkeeper Control:** Dedicated pinned GK slot, fast **Swap GK**, and a toggle for whether GK minutes count toward field-time fairness.
- **Indoor Essentials:** Position balance (`2D · 2M · 1F`) with zero-DEF warning, **2:00 Blue Card** penalty timer, compact **US + / THEM +** scoreboard with scorer logging, **Screen Wake Lock**, arena clock sync nudges (`-1m / -10s / +10s / +1m / exact`), **1-Tap Undo**, **Halftime Handoff**, and **Late Arrival / Injured** drawer.
- **Season History & Share:** Cumulative season fairness table + 1-tap share/copy summary for texting the head coach.

---

## Security Architecture

- **Admin Auth (Fail-Closed):** Supports **Cloudflare Zero Trust Access** (RS256 JWT pinned against `iss`, `aud`, `exp`, `nbf`, and live JWKS) and **Google OAuth 2.0 with PKCE (`S256`)** + signed `state` cookie, verified against `ADMIN_EMAILS`.
- **Salted PBKDF2-SHA256 (100k iterations):** Length-bounded team password hashing — never stored in plaintext or inside `state_json`.
- **Instant Token Revocation (`token_version`):** Rotating a team's password in Admin immediately invalidates all previously issued 30-day team tokens.
- **D1 Sliding-Window Brute-Force Rate Limiting:** Locks `/api/teams/:code/unlock` per IP+team after 8 failed attempts per 15 minutes (`429 Too Many Requests`), with uniform `401` errors and timing-equalized dummy PBKDF2 checks to prevent team code enumeration.
- **Tenant Isolation & Hardening:** `game_logs` upserts enforce `WHERE team_code = excluded.team_code`; bounded JSON reads with recursive prototype-pollution stripping; same-origin CSRF checks on all mutating `/api/*` requests; strict CSP in `public/_headers`; `X-Frame-Options: DENY`; `Referrer-Policy: no-referrer`; and `Cache-Control: no-store` on APIs.

---

## Self-Hosting on Cloudflare Pages + D1

### 1. Create the D1 Database & Run Migrations

```bash
cp wrangler.example.toml wrangler.toml   # gitignored
npx wrangler login
npx wrangler d1 create indoor-soccer-db
```

Paste the returned `database_id` into your local `wrangler.toml`, then run migrations:

```bash
npm run cf:migrate:remote
```

### 2. Connect Repo & Set Cloudflare Pages Bindings / Secrets

1. In **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**, select your fork (`npm run build` → `dist`).
   - *Tip for public forks:* Set **Preview deployments** to **None** (or omit D1/secrets from Preview) so only your protected `main` branch deploys with production bindings.
2. Add **D1 Binding** (Production): Variable name `DB` → `indoor-soccer-db`.
3. Add **Encrypted Secrets** (Production):
   - `SESSION_SECRET` — generate with `openssl rand -hex 32`
   - `ADMIN_EMAILS` — comma-separated list of allowed admin email addresses (e.g. `coach@example.com`)
4. **Configure at least one Admin Auth provider:**
   - **Option A — Cloudflare Zero Trust Access (Recommended):** Create a Self-Hosted Access app protecting `<your-domain>/admin` and `<your-domain>/api/admin`, then add `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` as secrets in Cloudflare Pages.
   - **Option B — Google OAuth 2.0:** Create a Web OAuth Client ID with redirect URI `https://<your-domain>/api/auth/google/callback`, then add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` as secrets in Cloudflare Pages.
5. Deploy and visit `/api/health` to verify `d1Healthy: true`, `sessionSecretConfigured: true`, and your chosen admin provider (`cloudflareAccessConfigured: true` or `googleAuthConfigured: true`).

---

## Local Development

```bash
npm ci           # Clean dependency install
npm run lint     # Run oxlint across src/ and functions/
npm test         # Run engine + security unit tests
npm run build    # Type-check (tsc -b) + production bundle
npm run dev      # Frontend local dev (Demo Mode works standalone)
```

For full-stack local dev with Cloudflare Pages Functions + local D1:

```bash
cp wrangler.example.toml wrangler.toml
npm run cf:migrate:local
npm run cf:dev
```

## License

[BSD-3-Clause](./LICENSE)
