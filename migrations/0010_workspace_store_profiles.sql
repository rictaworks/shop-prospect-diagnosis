-- 0010: store identity (trade name, industry, municipality) is kept per workspace (issue #53).
-- Before this, stores was keyed only by normalized_url and shared by every workspace, so the first
-- registrant's details were shown to and used for other workspaces. From now on the details live in
-- workspace_store_profiles, keyed by (workspace_id, store_url). stores keeps only the URL identity.
-- Requirements 2 (workspaces share no leads, observations or stop requests), 11.4 (store fields only).

CREATE TABLE workspace_store_profiles (
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  store_url TEXT NOT NULL REFERENCES stores (normalized_url),
  trade_name TEXT NOT NULL,
  industry TEXT NOT NULL CHECK (industry IN ('hair_salon', 'esthetic_salon', 'restaurant')),
  municipality TEXT NOT NULL,
  PRIMARY KEY (workspace_id, store_url)
);

-- Existing leads keep the details that were stored for their store. For a store shared by more than one
-- workspace this is the single value recorded before this migration; it cannot be split per workspace.
INSERT INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality)
SELECT DISTINCT l.workspace_id, s.normalized_url, s.trade_name, s.industry, s.municipality
  FROM leads l
  JOIN stores s ON s.normalized_url = l.store_url
 WHERE s.trade_name IS NOT NULL AND s.industry IS NOT NULL AND s.municipality IS NOT NULL;

-- The shared columns are no longer read or written, so the first registrant's values are removed.
UPDATE stores SET trade_name = NULL, industry = NULL, municipality = NULL;
