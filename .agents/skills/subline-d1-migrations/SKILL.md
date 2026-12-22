---
name: subline-d1-migrations
description: >-
  Use this skill when changing the SubLine SQLite schema, adding a new migration
  under migrations/, testing migrations against local D1, or applying migrations
  to a remote Cloudflare D1 database (indoor-soccer-db).
---

# SubLine Cloudflare D1 Migrations

SubLine persists teams, game logs, and unlock rate-limit counters in Cloudflare D1 (`indoor-soccer-db`, binding `DB`). Keep your local `wrangler.toml` gitignored (copied from `wrangler.example.toml`).

## Schema Overview

- `migrations/0001_init.sql`: Creates `teams` and `game_logs` (with `idx_game_logs_team_date`).
- `migrations/0002_auth_and_teams.sql`: Adds `age_bracket`, `facility`, `created_by`, `password_hash`, `token_version` to `teams`, and creates `auth_rate_limits`.

## Authoring a New Migration

1. Create a sequentially numbered SQL file in `migrations/`, e.g. `migrations/0003_<short_description>.sql`.
2. Keep statements SQLite/D1 compatible and safe for existing rows (provide `DEFAULT` values on `NOT NULL` `ALTER TABLE ... ADD COLUMN` statements; use `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`).
3. Never store plaintext team passwords or raw OAuth tokens in any column or inside `teams.state_json`.

## Testing & Applying

1. **Test locally first** (using a local gitignored `wrangler.toml` copied from `wrangler.example.toml`):
   ```bash
   npm run cf:migrate:local
   ```
2. **Apply to remote D1 (`indoor-soccer-db`):**
   - Via Wrangler CLI:
     ```bash
     npm run cf:migrate:remote
     ```
   - Or via the **Cloudflare MCP `execute` tool**: look up the `indoor-soccer-db` UUID via `GET /accounts/${accountId}/d1/database`, run the migration SQL against `/accounts/${accountId}/d1/database/${dbId}/query`, and record the applied filename in `d1_migrations` (`INSERT OR IGNORE INTO d1_migrations (name) VALUES ('0003_...');`) so Wrangler stays in sync.

## Validation

Verify the live schema after migrating:

```sql
SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;
SELECT id, name, applied_at FROM d1_migrations ORDER BY id;
```

Confirm `GET /api/health` on the deployed site returns `"d1Bound": true` and `"d1Healthy": true`.
