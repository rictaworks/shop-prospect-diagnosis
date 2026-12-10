-- Development-only seed for the LOCAL D1 (npm run dev:seed). Not part of src/ and never run against production.
-- Creates one workspace with the development Owner and Rep as members, plus sample service definition and sender info.
-- Idempotent: fixed ids and INSERT OR IGNORE, so running it again changes nothing.
-- Apply migrations first: npx wrangler d1 migrations apply shop-prospect-diagnosis --local
-- Subs and display names match config/auth.json (devUsers) and src/app/i18n/en.json.

INSERT OR IGNORE INTO users (sub, display_name) VALUES ('development-user', 'Development user');
INSERT OR IGNORE INTO users (sub, display_name) VALUES ('development-rep', 'Development sales rep');

INSERT OR IGNORE INTO workspaces (id, name, created_at)
VALUES ('dev-workspace', 'Development workspace', '2026-01-01T00:00:00+09:00');

INSERT OR IGNORE INTO memberships (id, workspace_id, user_sub, role, joined_at)
VALUES ('dev-membership-owner', 'dev-workspace', 'development-user', 'Owner', '2026-01-01T00:00:00+09:00');
INSERT OR IGNORE INTO memberships (id, workspace_id, user_sub, role, joined_at)
VALUES ('dev-membership-rep', 'dev-workspace', 'development-rep', 'Rep', '2026-01-01T00:00:00+09:00');

INSERT OR IGNORE INTO service_offerings (id, workspace_id, axis, priority, description)
VALUES ('dev-offering-discovery', 'dev-workspace', 'discovery', 1, 'Sample: help nearby customers find the store online.');
INSERT OR IGNORE INTO service_offerings (id, workspace_id, axis, priority, description)
VALUES ('dev-offering-selection', 'dev-workspace', 'selection', 2, 'Sample: make menus and prices easy to compare.');
INSERT OR IGNORE INTO service_offerings (id, workspace_id, axis, priority, description)
VALUES ('dev-offering-action', 'dev-workspace', 'action', 3, 'Sample: make booking and contact one tap away.');
INSERT OR IGNORE INTO service_offerings (id, workspace_id, axis, priority, description)
VALUES ('dev-offering-repeat', 'dev-workspace', 'repeat', 4, 'Sample: bring past customers back with reminders.');

INSERT OR IGNORE INTO sender_profiles (workspace_id, business_name, address_or_url, contact_url)
VALUES ('dev-workspace', 'Sample Sender Co.', 'https://sender.example.com', 'https://sender.example.com/contact');

-- Issue 18 (reply, stop flow, meeting brief and record): leads for the Rep to work through. Unlike the rows above,
-- the leads are upserted (and their state history reset) so that running this file again puts them back into their
-- starting state.
-- dev-lead-flow: Contacted, with a stored diagnosis (Discovery is the primary issue) so the meeting brief can be shown.
-- dev-lead-stop: MeetingSet, to try "Stop contact" and the meeting-cancel notice.
INSERT OR IGNORE INTO stores (normalized_url) VALUES ('flow-shop.example.jp');
INSERT OR IGNORE INTO stores (normalized_url) VALUES ('stop-shop.example.jp');
-- Store details are kept per workspace (migration 0010), so the seed writes them for dev-workspace.
INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality)
VALUES ('dev-workspace', 'flow-shop.example.jp', 'Flow Shop', 'hair_salon', 'Setagaya');
INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality)
VALUES ('dev-workspace', 'stop-shop.example.jp', 'Stop Shop', 'restaurant', 'Shibuya');

INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, next_due_on, dormant_count, optout_token_hash, recorded_at)
VALUES ('dev-lead-flow', 'dev-workspace', 'flow-shop.example.jp', 'development-rep', 'Contacted', '2026-12-20', 0, 'dev-seed-hash-flow', '2026-12-01T00:00:00.000Z')
ON CONFLICT (id) DO UPDATE SET state = excluded.state, next_due_on = excluded.next_due_on, dormant_count = 0, recorded_at = excluded.recorded_at;
INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, next_due_on, dormant_count, optout_token_hash, recorded_at)
VALUES ('dev-lead-stop', 'dev-workspace', 'stop-shop.example.jp', 'development-rep', 'MeetingSet', NULL, 0, 'dev-seed-hash-stop', '2026-12-01T00:00:00.000Z')
ON CONFLICT (id) DO UPDATE SET state = excluded.state, next_due_on = excluded.next_due_on, dormant_count = 0, recorded_at = excluded.recorded_at;
-- The state history (migration 0011) holds the seeded state as the lead's baseline. The weekly report reads a lead's
-- state from its newest history row, so on a re-run the rows the app added later for these two leads are removed
-- (only rows of the seeded dev leads) and the baseline is the only history left, matching leads.state again.
DELETE FROM lead_state_history
WHERE lead_id IN ('dev-lead-flow', 'dev-lead-stop') AND id NOT IN ('dev-hist-flow', 'dev-hist-stop');
INSERT INTO lead_state_history (id, lead_id, state, changed_at)
VALUES ('dev-hist-flow', 'dev-lead-flow', 'Contacted', '2026-12-01T00:00:00.000Z')
ON CONFLICT (id) DO UPDATE SET state = excluded.state, changed_at = excluded.changed_at;
INSERT INTO lead_state_history (id, lead_id, state, changed_at)
VALUES ('dev-hist-stop', 'dev-lead-stop', 'MeetingSet', '2026-12-01T00:00:00.000Z')
ON CONFLICT (id) DO UPDATE SET state = excluded.state, changed_at = excluded.changed_at;

INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on)
VALUES ('dev-lead-flow:D1', 'dev-lead-flow', 'D1', '"no"', 'https://maps.google.com/?cid=1', '2026-12-08');
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on)
VALUES ('dev-lead-flow:D2', 'dev-lead-flow', 'D2', '6', 'https://maps.google.com/?cid=1', '2026-12-08');
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on)
VALUES ('dev-lead-flow:C1', 'dev-lead-flow', 'C1', '38', 'https://maps.google.com/?cid=1', '2026-12-08');
INSERT OR IGNORE INTO diagnoses (id, lead_id, axis_severities, primary_axis, fit, valid_until, created_at)
VALUES (
  'dev-diagnosis-flow', 'dev-lead-flow',
  '{"industry":"hair_salon","diagnosedOn":"2026-12-08","axes":{"discovery":{"axis":"discovery","severity":"high","evidence":["D1","D2"]},"selection":{"axis":"selection","severity":"medium","evidence":["C1"]},"action":{"axis":"action","severity":"none","evidence":[]},"return":{"axis":"return","severity":"cannot_assess","evidence":[]}}}',
  'discovery', 'fit', '2027-01-07', '2026-12-08T10:00:00+09:00'
);
INSERT OR IGNORE INTO meetings (id, lead_id, scheduled_on) VALUES ('dev-meeting-stop', 'dev-lead-stop', '2027-01-15');
