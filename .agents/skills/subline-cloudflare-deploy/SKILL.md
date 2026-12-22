---
name: subline-cloudflare-deploy
description: >-
  Use this skill when deploying SubLine to Cloudflare Pages, configuring D1
  bindings or secrets/env vars, checking Pages deployment status/logs, or
  verifying production health and admin auth configuration.
---

# SubLine Cloudflare Pages Deployment

SubLine deploys as a **Cloudflare Pages** project (`indoor-soccer-tracker`) with **Pages Functions** (`functions/api/*`) and a **D1** database (`indoor-soccer-db`, binding `DB`).

## Standard Deploy Workflow (GitHub Auto-Deploy)

1. Run the local verification gate:
   ```bash
   npm run lint && npm test && npm run build
   ```
2. Apply any new D1 migrations to your remote `indoor-soccer-db` *before* pushing schema-dependent code (see `subline-d1-migrations`).
3. Push or merge to `main`. Cloudflare Pages automatically builds with `npm run build` and deploys `dist/` + `functions/` using your private Cloudflare Dashboard/API production bindings.

## Keeping Public Repo Deployments Secure

- Keep `wrangler.toml` gitignored (commit only `wrangler.example.toml` with placeholder IDs) so production D1 bindings and secrets live solely in your Cloudflare account.
- Keep **Preview deployments** disabled (`preview_deployment_setting: "none"`) or stripped of production D1 bindings and secrets on public repositories.
- Store all production env vars as encrypted `secret_text` on the **production** Pages environment.

## Inspecting Deployments & Bindings via Cloudflare MCP

When the Cloudflare MCP server is connected, use `execute` to inspect or manage your project:

- **Latest deployments:** `GET /accounts/${accountId}/pages/projects/indoor-soccer-tracker/deployments`
- **Build logs:** `GET /accounts/${accountId}/pages/projects/indoor-soccer-tracker/deployments/${deploymentId}/history/logs`
- **Project config & bindings:** `GET /accounts/${accountId}/pages/projects/indoor-soccer-tracker`
- **Update env vars / secrets:** `PATCH /accounts/${accountId}/pages/projects/indoor-soccer-tracker` with `deployment_configs.production.env_vars` using `{ type: "secret_text", value: "..." }`. Never print secret values in chat or commit them to git.

## Required Production Bindings & Secrets

| Variable | Type | Purpose |
| --- | --- | --- |
| `DB` | D1 binding | Bound to your `indoor-soccer-db` D1 database |
| `SESSION_SECRET` | Secret (`secret_text`) | 32+ char random hex for HMAC signing cookies & team tokens |
| `ADMIN_EMAILS` | Secret (`secret_text`) | Comma-separated allowlisted admin emails (fail-closed) |
| `CF_ACCESS_TEAM_DOMAIN` | Secret (`secret_text`) | Optional: Cloudflare Zero Trust team domain (`<team>.cloudflareaccess.com`) |
| `CF_ACCESS_AUD` | Secret (`secret_text`) | Optional: Cloudflare Zero Trust Access application AUD |
| `GOOGLE_CLIENT_ID` | Secret (`secret_text`) | Optional: Google OAuth Web Client ID |
| `GOOGLE_CLIENT_SECRET` | Secret (`secret_text`) | Optional: Google OAuth Web Client Secret |

Google OAuth redirect URI (if enabled): `https://<your-domain>/api/auth/google/callback`.

## Post-Deploy Verification

1. Fetch `https://<your-domain>/api/health` and verify:
   - `ok: true`
   - `d1Bound: true`
   - `d1Healthy: true`
   - `sessionSecretConfigured: true`
   - At least one of `cloudflareAccessConfigured: true` or `googleAuthConfigured: true`.
2. Confirm response headers include `X-Frame-Options: DENY`, `Content-Security-Policy`, and `Cache-Control: no-store` on `/api/*`.
3. Verify Demo Mode (`/?demo=reset`) loads cleanly with zero console errors.
