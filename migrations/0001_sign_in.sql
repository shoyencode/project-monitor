CREATE TABLE passkeys (id TEXT PRIMARY KEY, public_key TEXT NOT NULL, algorithm INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE challenges (value TEXT PRIMARY KEY, purpose TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
