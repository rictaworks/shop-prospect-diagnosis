-- 0004_invitations: Owner invitations to a workspace (requirements 2, 11.4).
-- Only the SHA-256 hash (hex) of the random token is stored; the token itself is shown once and never saved.
-- A row is used once (used_at and used_by are set together) and expires at expires_at (JST, ISO 8601).
CREATE TABLE invitations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  role TEXT NOT NULL CHECK (role IN ('Rep')),
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  created_by TEXT NOT NULL REFERENCES users (sub),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  used_by TEXT REFERENCES users (sub),
  CHECK ((used_at IS NULL) = (used_by IS NULL))
);

CREATE INDEX invitations_workspace ON invitations (workspace_id);
