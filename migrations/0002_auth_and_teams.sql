-- Migration 0002: Team passwords (PBKDF2-SHA256), token revocation version, admin metadata, and unlock rate limiting
-- Apply locally:  npx wrangler d1 migrations apply indoor-soccer-db --local
-- Apply remotely: npx wrangler d1 migrations apply indoor-soccer-db --remote

ALTER TABLE teams ADD COLUMN age_bracket TEXT NOT NULL DEFAULT '';
ALTER TABLE teams ADD COLUMN facility TEXT NOT NULL DEFAULT 'Indoor Soccer Arena';
ALTER TABLE teams ADD COLUMN created_by TEXT;
ALTER TABLE teams ADD COLUMN password_hash TEXT;
ALTER TABLE teams ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS auth_rate_limits (
  key_hash TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  blocked_until INTEGER NOT NULL DEFAULT 0
);
