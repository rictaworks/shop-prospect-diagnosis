-- Owner-added banned phrases (requirements 5.3, 11.5 Settings). Defaults stay in config/banned-phrases.json.
-- Phrases are plain text; the workspace owner who added a phrase is kept for audit.
CREATE TABLE workspace_banned_phrases (
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  phrase TEXT NOT NULL CHECK (length(phrase) BETWEEN 1 AND 200),
  created_by TEXT NOT NULL REFERENCES users (sub),
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, phrase)
);

-- Requirements 4.5: a changed service definition invalidates unsent drafts. They are kept and marked
-- voided (not deleted) so the history stays; sent drafts are never touched.
ALTER TABLE drafts ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'voided'));
