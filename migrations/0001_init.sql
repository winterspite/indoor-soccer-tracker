-- SubLine Indoor Soccer Tracker — Cloudflare D1 Schema
-- Apply locally:  npx wrangler d1 migrations apply indoor-soccer-db --local
-- Apply remotely: npx wrangler d1 migrations apply indoor-soccer-db --remote

CREATE TABLE IF NOT EXISTS teams (
  team_code TEXT PRIMARY KEY,
  team_name TEXT NOT NULL,
  pin_hash TEXT,
  state_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS game_logs (
  game_id TEXT PRIMARY KEY,
  team_code TEXT NOT NULL,
  opponent TEXT NOT NULL,
  date_iso TEXT NOT NULL,
  score_us INTEGER NOT NULL DEFAULT 0,
  score_them INTEGER NOT NULL DEFAULT 0,
  total_game_ms INTEGER NOT NULL DEFAULT 0,
  summary_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (team_code) REFERENCES teams(team_code) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_game_logs_team_date
  ON game_logs (team_code, date_iso DESC);
