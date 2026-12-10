-- 0001_init: D1 (SQLite) schema for requirements.md section 12 (ER).
-- Personal data rules (11.4): no email, phone, reply body or free-text columns.
-- Timestamps are ISO 8601 text in JST (e.g. 2026-12-10T09:00:00+09:00); dates are YYYY-MM-DD (JST calendar days).

CREATE TABLE users (
  sub TEXT PRIMARY KEY,
  display_name TEXT NOT NULL
);

CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE memberships (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  user_sub TEXT NOT NULL REFERENCES users (sub),
  role TEXT NOT NULL CHECK (role IN ('Owner', 'Rep')),
  joined_at TEXT NOT NULL,
  left_at TEXT
);

-- A user may rejoin after leaving, so uniqueness applies only to active memberships.
CREATE UNIQUE INDEX memberships_active_unique
  ON memberships (workspace_id, user_sub) WHERE left_at IS NULL;

CREATE TABLE service_offerings (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  axis TEXT NOT NULL CHECK (axis IN ('discovery', 'selection', 'action', 'repeat')),
  priority INTEGER NOT NULL,
  description TEXT,
  UNIQUE (workspace_id, axis)
);

CREATE TABLE sender_profiles (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces (id),
  business_name TEXT NOT NULL,
  address_or_url TEXT NOT NULL,
  contact_url TEXT NOT NULL
);

CREATE TABLE stores (
  normalized_url TEXT PRIMARY KEY,
  trade_name TEXT,
  industry TEXT,
  municipality TEXT
);

CREATE TABLE leads (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  store_url TEXT NOT NULL REFERENCES stores (normalized_url),
  rep_sub TEXT NOT NULL REFERENCES users (sub),
  state TEXT NOT NULL CHECK (state IN (
    'Candidate', 'OnHold', 'Excluded', 'HQRoute', 'NotFit', 'Ready',
    'Contacted', 'FollowedUp1', 'FollowedUp2', 'Dormant', 'Replied', 'Engaged',
    'MeetingSet', 'MeetingDone', 'Won', 'Lost', 'Declined', 'Stopped'
  )),
  eligibility TEXT CHECK (eligibility IS NULL OR eligibility IN ('eligible', 'on_hold', 'excluded', 'hq_route')),
  lock_until TEXT,
  next_due_on TEXT,
  dormant_count INTEGER NOT NULL DEFAULT 0 CHECK (dormant_count BETWEEN 0 AND 2),
  optout_token_hash TEXT NOT NULL UNIQUE
);

CREATE TABLE observations (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads (id),
  item_id TEXT NOT NULL CHECK (item_id IN (
    'E1', 'E2', 'E3', 'M1', 'M2', 'M3', 'D1', 'D2', 'D3', 'D4',
    'C1', 'C2', 'C3', 'A1', 'A2', 'A3', 'R1'
  )),
  value TEXT NOT NULL,
  evidence_url TEXT,
  observed_on TEXT,
  UNIQUE (lead_id, item_id)
);

CREATE TABLE diagnoses (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads (id),
  axis_severities TEXT NOT NULL,
  primary_axis TEXT CHECK (primary_axis IS NULL OR primary_axis IN ('discovery', 'selection', 'action', 'repeat')),
  fit TEXT NOT NULL CHECK (fit IN ('fit', 'not_fit_low', 'not_fit_unresolvable')),
  valid_until TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE drafts (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads (id),
  channel TEXT NOT NULL CHECK (channel IN ('email', 'contact_form', 'instagram_dm', 'phone_visit')),
  body TEXT NOT NULL,
  claims TEXT,
  validation TEXT,
  edit_ratio REAL CHECK (edit_ratio IS NULL OR (edit_ratio >= 0 AND edit_ratio <= 1)),
  sent_at TEXT
);

CREATE TABLE contact_events (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads (id),
  kind TEXT NOT NULL CHECK (kind IN ('sent_initial', 'sent_follow_up', 'reply_recorded')),
  channel TEXT CHECK (channel IS NULL OR channel IN ('email', 'contact_form', 'instagram_dm', 'phone_visit')),
  occurred_on TEXT NOT NULL
);

CREATE TABLE reply_classifications (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads (id),
  intent TEXT NOT NULL CHECK (intent IN (
    'interested', 'question', 'considering', 'decline', 'stop', 'auto_reply', 'other'
  )),
  confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  stop_probability REAL NOT NULL CHECK (stop_probability >= 0 AND stop_probability <= 1),
  model TEXT NOT NULL,
  human_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (human_confirmed IN (0, 1)),
  classified_at TEXT NOT NULL
);

CREATE TABLE meetings (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads (id),
  scheduled_on TEXT,
  outcome TEXT CHECK (outcome IS NULL OR outcome IN ('won', 'lost', 'continued')),
  lost_reason TEXT CHECK (lost_reason IS NULL OR lost_reason IN (
    'budget', 'timing', 'doubts_on_effect', 'existing_vendor', 'no_issue_felt', 'other'
  ))
);

-- Stop ledger (10, 6.3): one entry per workspace and store.
CREATE TABLE opt_outs (
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  store_url TEXT NOT NULL REFERENCES stores (normalized_url),
  source TEXT NOT NULL CHECK (source IN ('opt_out_page', 'reply')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, store_url)
);

CREATE TABLE weekly_reports (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  rep_sub TEXT NOT NULL REFERENCES users (sub),
  week_start TEXT NOT NULL,
  aggregates TEXT NOT NULL,
  narrative TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft', 'confirmed')),
  UNIQUE (workspace_id, rep_sub, week_start)
);

CREATE TABLE metric_events (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads (id),
  name TEXT NOT NULL,
  payload TEXT,
  occurred_at TEXT NOT NULL
);
