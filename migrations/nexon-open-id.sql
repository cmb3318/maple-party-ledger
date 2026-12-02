CREATE TABLE IF NOT EXISTS nexon_login_states (
  id TEXT PRIMARY KEY,
  flow TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS nexon_login_expiry ON nexon_login_states (expires_at);

CREATE TABLE IF NOT EXISTS nexon_sessions (
  id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  access_until INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  refresh_lock INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS nexon_session_expiry ON nexon_sessions (expires_at);
