-- 0012: revoked sessions (issue 135: signing out ends the session on the server, not only in the browser).
-- One row per signed-out session, keyed by the sid inside the signed session cookie. expires_at is the exp
-- claim of that token (seconds since the Unix epoch): the row is needed only until then, and expired rows
-- are deleted when the next sign-out is recorded. Additive: no existing table changes.
CREATE TABLE revoked_sessions (
  sid TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE INDEX revoked_sessions_expires_at ON revoked_sessions (expires_at);
