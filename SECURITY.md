# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in SubLine, please **do not** open a public GitHub issue. Instead, report it privately via **GitHub Security Advisories** ("Report a vulnerability" under the repository's **Security** tab) so we can investigate and patch it responsibly before public disclosure.

## Security Architecture & Invariants

SubLine is designed for safe public hosting on Cloudflare Pages + D1:

- **Fail-closed Admin Gate:** `/api/admin/*` denies all requests unless `ADMIN_EMAILS` is configured and verified via either **Cloudflare Zero Trust Access** (RS256 JWT validated against `iss`, `aud`, `exp`, `nbf`, and live JWKS) or **Google OAuth 2.0 + PKCE (`S256`)** with HMAC-SHA256 signed `HttpOnly` session cookies.
- **No Plaintext Team Passwords:** Team passwords are hashed with salted **PBKDF2-SHA256** (100,000 iterations, length-bounded to prevent CPU DoS) and stored only in `teams.password_hash` — never in `state_json`.
- **Instant Revocation:** Rotating a team password increments `teams.token_version`, immediately invalidating all previously issued 30-day team tokens.
- **Enumeration & Brute-Force Protection:** Uniform `401` responses, timing-equalized dummy PBKDF2 checks, and a D1 sliding-window rate limiter (`429 Too Many Requests` after 8 failures / 15 minutes per IP + team code).
- **Tenant Isolation:** `game_logs` upserts enforce `WHERE game_logs.team_code = excluded.team_code` to prevent cross-team overwrites.
- **Input & Transport Hardening:** Bounded JSON body reads (`413` on oversized payloads), recursive prototype-pollution stripping, same-origin CSRF enforcement on mutating `/api/*` requests, strict CSP in `public/_headers`, `X-Frame-Options: DENY`, and `Cache-Control: no-store` on all API responses.

## Self-Hosting Recommendations

1. Keep `wrangler.toml` and `.dev.vars` out of version control (both are gitignored).
2. Store production runtime configuration (`SESSION_SECRET`, `ADMIN_EMAILS`, and auth credentials) as encrypted secrets in your Cloudflare Pages **production** environment only.
3. Disable automatic **Preview** deployments (or keep production D1 bindings and secrets off the preview environment) when hosting from a public repository.
