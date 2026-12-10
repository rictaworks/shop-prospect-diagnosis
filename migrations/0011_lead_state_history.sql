-- 0011: lead state history (requirements 9: 状態別リード数は対象週の日曜24時（JST）時点の状態で数える).
-- One row per lead state change. The writers insert it in the same D1 batch as the lead UPDATE, right after
-- it, and only when that UPDATE changed a row. changed_at is the UTC instant (ISO 8601, Z) of the change.
-- The state of a lead at an instant is the latest row changed before that instant.
CREATE TABLE lead_state_history (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads (id),
  state TEXT NOT NULL CHECK (state IN (
    'Candidate', 'OnHold', 'Excluded', 'HQRoute', 'NotFit', 'Ready',
    'Contacted', 'FollowedUp1', 'FollowedUp2', 'Dormant', 'Replied', 'Engaged',
    'MeetingSet', 'MeetingDone', 'Won', 'Lost', 'Declined', 'Stopped'
  )),
  changed_at TEXT NOT NULL
);

CREATE INDEX lead_state_history_lead ON lead_state_history (lead_id, changed_at);

-- Leads that exist when this migration runs have no recorded history. Their current state becomes a baseline
-- dated at the epoch: it is the state up to the first change recorded after this migration. Weeks reported
-- before this migration keep their stored values (no earlier state is known).
INSERT INTO lead_state_history (id, lead_id, state, changed_at)
  SELECT 'baseline-' || id, id, state, '1970-01-01T00:00:00.000Z' FROM leads;
