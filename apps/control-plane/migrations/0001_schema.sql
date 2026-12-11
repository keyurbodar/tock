-- The control plane's whole schema. Requests never run DDL; `wrangler d1 migrations apply kiko-auth --remote` does.
CREATE TABLE IF NOT EXISTS user_backends (
  clerk_user_id TEXT PRIMARY KEY,
  backend_origin TEXT NOT NULL,
  access_key_enc TEXT NOT NULL,
  cf_account_id TEXT,
  cf_subdomain TEXT,
  worker_name TEXT,
  cf_refresh_token_enc TEXT,
  r2_enabled INTEGER NOT NULL DEFAULT 0,
  max_file_bytes INTEGER NOT NULL DEFAULT 4194304,
  deployed_version TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS deploy_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  clerk_user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  ok INTEGER NOT NULL,
  fault TEXT,
  detail TEXT,
  duration_ms INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS deploy_events_created_at ON deploy_events (created_at);
