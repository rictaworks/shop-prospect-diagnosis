-- Screenshot-only seed for the LOCAL D1 used by `npm run screenshots` (issue #124). Never run against production
-- and never a substitute for scripts/dev-seed.sql. Every name, store, municipality and URL is fictional
-- (example.com only). No personal names, phone numbers, e-mail addresses or real stores.
-- Idempotent: fixed ids, INSERT OR IGNORE for rows and an upsert for leads, so running it again changes nothing.
-- Dates are fixed. The two due leads and the meeting are set to the run day by scripts/screenshots.mjs (runDaySql).
-- Apply the migrations first (the script does this). Parents are written before children (D1 enforces foreign keys).

INSERT OR IGNORE INTO users (sub, display_name) VALUES ('development-user', 'Development user');
INSERT OR IGNORE INTO users (sub, display_name) VALUES ('sample-rep-1', 'Sample Rep 1');
INSERT OR IGNORE INTO users (sub, display_name) VALUES ('sample-rep-2', 'Sample Rep 2');

INSERT OR IGNORE INTO workspaces (id, name, created_at)
VALUES ('sample-workspace', 'Sample Agency', '2026-10-01T09:00:00+09:00');

INSERT OR IGNORE INTO memberships (id, workspace_id, user_sub, role, joined_at)
VALUES ('sample-membership-owner', 'sample-workspace', 'development-user', 'Owner', '2026-10-01T09:00:00+09:00');
INSERT OR IGNORE INTO memberships (id, workspace_id, user_sub, role, joined_at)
VALUES ('sample-membership-rep-1', 'sample-workspace', 'sample-rep-1', 'Rep', '2026-10-01T09:00:00+09:00');
INSERT OR IGNORE INTO memberships (id, workspace_id, user_sub, role, joined_at)
VALUES ('sample-membership-rep-2', 'sample-workspace', 'sample-rep-2', 'Rep', '2026-10-01T09:00:00+09:00');

INSERT OR IGNORE INTO service_offerings (id, workspace_id, axis, priority, description)
VALUES ('sample-offering-discovery', 'sample-workspace', 'discovery', 1, 'Sample: help nearby customers find the store online.');
INSERT OR IGNORE INTO service_offerings (id, workspace_id, axis, priority, description)
VALUES ('sample-offering-selection', 'sample-workspace', 'selection', 2, 'Sample: make menus and prices easy to compare.');
INSERT OR IGNORE INTO service_offerings (id, workspace_id, axis, priority, description)
VALUES ('sample-offering-action', 'sample-workspace', 'action', 3, 'Sample: make booking and contact one tap away.');
INSERT OR IGNORE INTO service_offerings (id, workspace_id, axis, priority, description)
VALUES ('sample-offering-repeat', 'sample-workspace', 'repeat', 4, 'Sample: bring past customers back with reminders.');

INSERT OR IGNORE INTO sender_profiles (workspace_id, business_name, address_or_url, contact_url)
VALUES ('sample-workspace', 'Sample Web Studio', 'https://studio.example.com', 'https://studio.example.com/contact');

-- Stores and their per-workspace profile (migration 0010). One store per lead.
INSERT OR IGNORE INTO stores (normalized_url) VALUES ('sample-salon-1.example.com');
INSERT OR IGNORE INTO stores (normalized_url) VALUES ('sample-salon-2.example.com');
INSERT OR IGNORE INTO stores (normalized_url) VALUES ('sample-cafe-3.example.com');
INSERT OR IGNORE INTO stores (normalized_url) VALUES ('sample-esthetic-4.example.com');
INSERT OR IGNORE INTO stores (normalized_url) VALUES ('sample-cafe-5.example.com');
INSERT OR IGNORE INTO stores (normalized_url) VALUES ('sample-salon-6.example.com');
INSERT OR IGNORE INTO stores (normalized_url) VALUES ('sample-cafe-7.example.com');
INSERT OR IGNORE INTO stores (normalized_url) VALUES ('sample-esthetic-8.example.com');
INSERT OR IGNORE INTO stores (normalized_url) VALUES ('sample-salon-9.example.com');
INSERT OR IGNORE INTO stores (normalized_url) VALUES ('sample-cafe-10.example.com');
INSERT OR IGNORE INTO stores (normalized_url) VALUES ('sample-salon-11.example.com');
INSERT OR IGNORE INTO stores (normalized_url) VALUES ('sample-esthetic-12.example.com');

INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES ('sample-workspace', 'sample-salon-1.example.com', 'Sample Hair Salon 1', 'hair_salon', 'Sample City North');
INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES ('sample-workspace', 'sample-salon-2.example.com', 'Sample Hair Salon 2', 'hair_salon', 'Sample City East');
INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES ('sample-workspace', 'sample-cafe-3.example.com', 'Sample Cafe 3', 'restaurant', 'Sample City North');
INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES ('sample-workspace', 'sample-esthetic-4.example.com', 'Sample Esthetic 4', 'esthetic_salon', 'Sample Town West');
INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES ('sample-workspace', 'sample-cafe-5.example.com', 'Sample Cafe 5', 'restaurant', 'Sample City East');
INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES ('sample-workspace', 'sample-salon-6.example.com', 'Sample Hair Salon 6', 'hair_salon', 'Sample Town West');
INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES ('sample-workspace', 'sample-cafe-7.example.com', 'Sample Cafe 7', 'restaurant', 'Sample City North');
INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES ('sample-workspace', 'sample-esthetic-8.example.com', 'Sample Esthetic 8', 'esthetic_salon', 'Sample City East');
INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES ('sample-workspace', 'sample-salon-9.example.com', 'Sample Hair Salon 9', 'hair_salon', 'Sample Town West');
INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES ('sample-workspace', 'sample-cafe-10.example.com', 'Sample Cafe 10', 'restaurant', 'Sample City North');
INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES ('sample-workspace', 'sample-salon-11.example.com', 'Sample Hair Salon 11', 'hair_salon', 'Sample City East');
INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES ('sample-workspace', 'sample-esthetic-12.example.com', 'Sample Esthetic 12', 'esthetic_salon', 'Sample Town West');

-- Leads. Upserted so a re-run puts each lead back to its seeded state.
INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, eligibility, eligibility_at, lock_until, next_due_on, dormant_count, optout_token_hash, recorded_at)
VALUES ('sample-lead-showcase', 'sample-workspace', 'sample-salon-1.example.com', 'sample-rep-1', 'Contacted', 'eligible', '2026-11-02T10:00:00+09:00', NULL, '2026-11-16', 0, 'sample-hash-01', '2026-11-02T10:00:00+09:00')
ON CONFLICT (id) DO UPDATE SET state = excluded.state, eligibility = excluded.eligibility, eligibility_at = excluded.eligibility_at, next_due_on = excluded.next_due_on, dormant_count = 0, recorded_at = excluded.recorded_at;
INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, eligibility, eligibility_at, lock_until, next_due_on, dormant_count, optout_token_hash, recorded_at)
VALUES ('sample-lead-due-1', 'sample-workspace', 'sample-salon-2.example.com', 'sample-rep-2', 'Contacted', 'eligible', '2026-11-02T10:00:00+09:00', NULL, '2026-11-30', 0, 'sample-hash-02', '2026-11-02T10:00:00+09:00')
ON CONFLICT (id) DO UPDATE SET state = excluded.state, eligibility = excluded.eligibility, eligibility_at = excluded.eligibility_at, next_due_on = excluded.next_due_on, dormant_count = 0, recorded_at = excluded.recorded_at;
INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, eligibility, eligibility_at, lock_until, next_due_on, dormant_count, optout_token_hash, recorded_at)
VALUES ('sample-lead-due-2', 'sample-workspace', 'sample-cafe-3.example.com', 'sample-rep-1', 'FollowedUp1', 'eligible', '2026-11-02T10:00:00+09:00', NULL, '2026-11-30', 0, 'sample-hash-03', '2026-11-02T10:00:00+09:00')
ON CONFLICT (id) DO UPDATE SET state = excluded.state, eligibility = excluded.eligibility, eligibility_at = excluded.eligibility_at, next_due_on = excluded.next_due_on, dormant_count = 0, recorded_at = excluded.recorded_at;
INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, eligibility, eligibility_at, lock_until, next_due_on, dormant_count, optout_token_hash, recorded_at)
VALUES ('sample-lead-reply-1', 'sample-workspace', 'sample-esthetic-4.example.com', 'sample-rep-1', 'Replied', 'eligible', '2026-11-02T10:00:00+09:00', NULL, NULL, 0, 'sample-hash-04', '2026-11-02T10:00:00+09:00')
ON CONFLICT (id) DO UPDATE SET state = excluded.state, eligibility = excluded.eligibility, eligibility_at = excluded.eligibility_at, next_due_on = excluded.next_due_on, dormant_count = 0, recorded_at = excluded.recorded_at;
INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, eligibility, eligibility_at, lock_until, next_due_on, dormant_count, optout_token_hash, recorded_at)
VALUES ('sample-lead-reply-2', 'sample-workspace', 'sample-cafe-5.example.com', 'sample-rep-2', 'Replied', 'eligible', '2026-11-02T10:00:00+09:00', NULL, NULL, 0, 'sample-hash-05', '2026-11-02T10:00:00+09:00')
ON CONFLICT (id) DO UPDATE SET state = excluded.state, eligibility = excluded.eligibility, eligibility_at = excluded.eligibility_at, next_due_on = excluded.next_due_on, dormant_count = 0, recorded_at = excluded.recorded_at;
INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, eligibility, eligibility_at, lock_until, next_due_on, dormant_count, optout_token_hash, recorded_at)
VALUES ('sample-lead-ready', 'sample-workspace', 'sample-salon-6.example.com', 'sample-rep-1', 'Ready', 'eligible', '2026-11-02T10:00:00+09:00', NULL, NULL, 0, 'sample-hash-06', '2026-11-02T10:00:00+09:00')
ON CONFLICT (id) DO UPDATE SET state = excluded.state, eligibility = excluded.eligibility, eligibility_at = excluded.eligibility_at, next_due_on = excluded.next_due_on, dormant_count = 0, recorded_at = excluded.recorded_at;
INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, eligibility, eligibility_at, lock_until, next_due_on, dormant_count, optout_token_hash, recorded_at)
VALUES ('sample-lead-candidate', 'sample-workspace', 'sample-cafe-7.example.com', 'sample-rep-2', 'Candidate', NULL, NULL, NULL, NULL, 0, 'sample-hash-07', '2026-11-02T10:00:00+09:00')
ON CONFLICT (id) DO UPDATE SET state = excluded.state, eligibility = excluded.eligibility, eligibility_at = excluded.eligibility_at, next_due_on = excluded.next_due_on, dormant_count = 0, recorded_at = excluded.recorded_at;
INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, eligibility, eligibility_at, lock_until, next_due_on, dormant_count, optout_token_hash, recorded_at)
VALUES ('sample-lead-notfit', 'sample-workspace', 'sample-esthetic-8.example.com', 'sample-rep-1', 'NotFit', 'eligible', '2026-11-02T10:00:00+09:00', NULL, NULL, 0, 'sample-hash-08', '2026-11-02T10:00:00+09:00')
ON CONFLICT (id) DO UPDATE SET state = excluded.state, eligibility = excluded.eligibility, eligibility_at = excluded.eligibility_at, next_due_on = excluded.next_due_on, dormant_count = 0, recorded_at = excluded.recorded_at;
INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, eligibility, eligibility_at, lock_until, next_due_on, dormant_count, optout_token_hash, recorded_at)
VALUES ('sample-lead-meeting', 'sample-workspace', 'sample-salon-9.example.com', 'sample-rep-2', 'MeetingSet', 'eligible', '2026-11-02T10:00:00+09:00', NULL, NULL, 0, 'sample-hash-09', '2026-11-02T10:00:00+09:00')
ON CONFLICT (id) DO UPDATE SET state = excluded.state, eligibility = excluded.eligibility, eligibility_at = excluded.eligibility_at, next_due_on = excluded.next_due_on, dormant_count = 0, recorded_at = excluded.recorded_at;
INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, eligibility, eligibility_at, lock_until, next_due_on, dormant_count, optout_token_hash, recorded_at)
VALUES ('sample-lead-won', 'sample-workspace', 'sample-cafe-10.example.com', 'sample-rep-1', 'Won', 'eligible', '2026-11-02T10:00:00+09:00', NULL, NULL, 0, 'sample-hash-10', '2026-11-02T10:00:00+09:00')
ON CONFLICT (id) DO UPDATE SET state = excluded.state, eligibility = excluded.eligibility, eligibility_at = excluded.eligibility_at, next_due_on = excluded.next_due_on, dormant_count = 0, recorded_at = excluded.recorded_at;
INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, eligibility, eligibility_at, lock_until, next_due_on, dormant_count, optout_token_hash, recorded_at)
VALUES ('sample-lead-lost', 'sample-workspace', 'sample-salon-11.example.com', 'sample-rep-2', 'Lost', 'eligible', '2026-11-02T10:00:00+09:00', NULL, NULL, 0, 'sample-hash-11', '2026-11-02T10:00:00+09:00')
ON CONFLICT (id) DO UPDATE SET state = excluded.state, eligibility = excluded.eligibility, eligibility_at = excluded.eligibility_at, next_due_on = excluded.next_due_on, dormant_count = 0, recorded_at = excluded.recorded_at;
INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, eligibility, eligibility_at, lock_until, next_due_on, dormant_count, optout_token_hash, recorded_at)
VALUES ('sample-lead-dormant', 'sample-workspace', 'sample-esthetic-12.example.com', 'sample-rep-1', 'Dormant', 'eligible', '2026-11-02T10:00:00+09:00', NULL, NULL, 1, 'sample-hash-12', '2026-11-02T10:00:00+09:00')
ON CONFLICT (id) DO UPDATE SET state = excluded.state, eligibility = excluded.eligibility, eligibility_at = excluded.eligibility_at, next_due_on = excluded.next_due_on, dormant_count = 1, recorded_at = excluded.recorded_at;

-- State history: one baseline row per lead (the weekly report reads a lead's state from its newest row).
INSERT OR IGNORE INTO lead_state_history (id, lead_id, state, changed_at) VALUES ('sample-hist-showcase', 'sample-lead-showcase', 'Contacted', '2026-11-09T10:30:00+09:00');
INSERT OR IGNORE INTO lead_state_history (id, lead_id, state, changed_at) VALUES ('sample-hist-due-1', 'sample-lead-due-1', 'Contacted', '2026-11-09T10:30:00+09:00');
INSERT OR IGNORE INTO lead_state_history (id, lead_id, state, changed_at) VALUES ('sample-hist-due-2', 'sample-lead-due-2', 'FollowedUp1', '2026-11-16T10:30:00+09:00');
INSERT OR IGNORE INTO lead_state_history (id, lead_id, state, changed_at) VALUES ('sample-hist-reply-1', 'sample-lead-reply-1', 'Replied', '2026-11-12T10:30:00+09:00');
INSERT OR IGNORE INTO lead_state_history (id, lead_id, state, changed_at) VALUES ('sample-hist-reply-2', 'sample-lead-reply-2', 'Replied', '2026-11-13T10:30:00+09:00');
INSERT OR IGNORE INTO lead_state_history (id, lead_id, state, changed_at) VALUES ('sample-hist-ready', 'sample-lead-ready', 'Ready', '2026-11-02T10:30:00+09:00');
INSERT OR IGNORE INTO lead_state_history (id, lead_id, state, changed_at) VALUES ('sample-hist-candidate', 'sample-lead-candidate', 'Candidate', '2026-11-02T10:30:00+09:00');
INSERT OR IGNORE INTO lead_state_history (id, lead_id, state, changed_at) VALUES ('sample-hist-notfit', 'sample-lead-notfit', 'NotFit', '2026-11-02T10:30:00+09:00');
INSERT OR IGNORE INTO lead_state_history (id, lead_id, state, changed_at) VALUES ('sample-hist-meeting', 'sample-lead-meeting', 'MeetingSet', '2026-11-20T10:30:00+09:00');
INSERT OR IGNORE INTO lead_state_history (id, lead_id, state, changed_at) VALUES ('sample-hist-won', 'sample-lead-won', 'Won', '2026-11-25T10:30:00+09:00');
INSERT OR IGNORE INTO lead_state_history (id, lead_id, state, changed_at) VALUES ('sample-hist-lost', 'sample-lead-lost', 'Lost', '2026-11-26T10:30:00+09:00');
INSERT OR IGNORE INTO lead_state_history (id, lead_id, state, changed_at) VALUES ('sample-hist-dormant', 'sample-lead-dormant', 'Dormant', '2026-11-27T10:30:00+09:00');

-- Observations of the showcase lead (migration 0001 item values are JSON text). Eligible, fit, discovery is the main issue.
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES ('sample-obs-showcase-E1', 'sample-lead-showcase', 'E1', '"no"', 'https://maps.example.com/sample-salon-1', '2026-11-02');
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES ('sample-obs-showcase-E2', 'sample-lead-showcase', 'E2', '"no"', 'https://maps.example.com/sample-salon-1', '2026-11-02');
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES ('sample-obs-showcase-E3', 'sample-lead-showcase', 'E3', '"no"', 'https://maps.example.com/sample-salon-1', '2026-11-02');
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES ('sample-obs-showcase-M1', 'sample-lead-showcase', 'M1', '"store_site"', 'https://sample-salon-1.example.com/', '2026-11-02');
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES ('sample-obs-showcase-M2', 'sample-lead-showcase', 'M2', '"yes"', 'https://sample-salon-1.example.com/contact', '2026-11-02');
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES ('sample-obs-showcase-M3', 'sample-lead-showcase', 'M3', '"no"', 'https://sample-salon-1.example.com/', '2026-11-02');
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES ('sample-obs-showcase-D1', 'sample-lead-showcase', 'D1', '"no"', 'https://maps.example.com/sample-salon-1', '2026-11-02');
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES ('sample-obs-showcase-D2', 'sample-lead-showcase', 'D2', '6', 'https://maps.example.com/sample-salon-1', '2026-11-02');
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES ('sample-obs-showcase-D3', 'sample-lead-showcase', 'D3', '"yes"', 'https://maps.example.com/sample-salon-1', '2026-11-02');
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES ('sample-obs-showcase-C1', 'sample-lead-showcase', 'C1', '38', 'https://maps.example.com/sample-salon-1', '2026-11-03');
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES ('sample-obs-showcase-C2', 'sample-lead-showcase', 'C2', '2', 'https://maps.example.com/sample-salon-1', '2026-11-03');
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES ('sample-obs-showcase-C3', 'sample-lead-showcase', 'C3', '[60,45,52,70]', 'https://maps.example.com/sample-salon-1', '2026-11-03');
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES ('sample-obs-showcase-A1', 'sample-lead-showcase', 'A1', '"no"', 'https://sample-salon-1.example.com/', '2026-11-04');
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES ('sample-obs-showcase-A2', 'sample-lead-showcase', 'A2', '"yes"', 'https://sample-salon-1.example.com/', '2026-11-04');
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES ('sample-obs-showcase-A3', 'sample-lead-showcase', 'A3', '"no"', 'https://sample-salon-1.example.com/', '2026-11-04');
INSERT OR IGNORE INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES ('sample-obs-showcase-R1', 'sample-lead-showcase', 'R1', '"yes"', 'https://sample-salon-1.example.com/', '2026-11-04');

INSERT OR IGNORE INTO diagnoses (id, lead_id, axis_severities, primary_axis, fit, valid_until, created_at)
VALUES (
  'sample-diagnosis-showcase', 'sample-lead-showcase',
  '{"industry":"hair_salon","diagnosedOn":"2026-11-09","axes":{"discovery":{"axis":"discovery","severity":"high","evidence":["D1","D2","D3"]},"selection":{"axis":"selection","severity":"medium","evidence":["C1","C2","C3"]},"action":{"axis":"action","severity":"high","evidence":["A1"]},"return":{"axis":"return","severity":"none","evidence":[]}}}',
  'discovery', 'fit', '2026-12-02', '2026-11-09T10:00:00+09:00'
);

-- Contact history. The showcase draft was sent on 2026-11-09 by e-mail.
INSERT OR IGNORE INTO contact_events (id, lead_id, kind, channel, occurred_on, recorded_at) VALUES ('sample-contact-showcase', 'sample-lead-showcase', 'sent_initial', 'email', '2026-11-09', '2026-11-09T10:30:00+09:00');
INSERT OR IGNORE INTO contact_events (id, lead_id, kind, channel, occurred_on, recorded_at) VALUES ('sample-contact-due-1', 'sample-lead-due-1', 'sent_initial', 'email', '2026-11-09', '2026-11-09T10:30:00+09:00');
INSERT OR IGNORE INTO contact_events (id, lead_id, kind, channel, occurred_on, recorded_at) VALUES ('sample-contact-due-2', 'sample-lead-due-2', 'sent_initial', 'contact_form', '2026-11-09', '2026-11-09T11:00:00+09:00');
INSERT OR IGNORE INTO contact_events (id, lead_id, kind, channel, occurred_on, recorded_at) VALUES ('sample-contact-reply-1', 'sample-lead-reply-1', 'sent_initial', 'email', '2026-11-05', '2026-11-05T10:30:00+09:00');
INSERT OR IGNORE INTO contact_events (id, lead_id, kind, channel, occurred_on, recorded_at) VALUES ('sample-contact-reply-1-in', 'sample-lead-reply-1', 'reply_recorded', 'email', '2026-11-12', '2026-11-12T10:30:00+09:00');
INSERT OR IGNORE INTO contact_events (id, lead_id, kind, channel, occurred_on, recorded_at) VALUES ('sample-contact-reply-2', 'sample-lead-reply-2', 'sent_initial', 'contact_form', '2026-11-06', '2026-11-06T10:30:00+09:00');
INSERT OR IGNORE INTO contact_events (id, lead_id, kind, channel, occurred_on, recorded_at) VALUES ('sample-contact-reply-2-in', 'sample-lead-reply-2', 'reply_recorded', 'contact_form', '2026-11-13', '2026-11-13T10:30:00+09:00');
INSERT OR IGNORE INTO contact_events (id, lead_id, kind, channel, occurred_on, recorded_at) VALUES ('sample-contact-meeting', 'sample-lead-meeting', 'sent_initial', 'email', '2026-11-16', '2026-11-16T10:30:00+09:00');
INSERT OR IGNORE INTO contact_events (id, lead_id, kind, channel, occurred_on, recorded_at) VALUES ('sample-contact-won', 'sample-lead-won', 'sent_initial', 'email', '2026-11-10', '2026-11-10T10:30:00+09:00');
INSERT OR IGNORE INTO contact_events (id, lead_id, kind, channel, occurred_on, recorded_at) VALUES ('sample-contact-lost', 'sample-lead-lost', 'sent_initial', 'contact_form', '2026-11-11', '2026-11-11T10:30:00+09:00');

-- Draft of the showcase lead: sent, sendable, and every claim sentence appears verbatim in the body (fixed elements of
-- config/rules.json: addressee line, 15 to 30 minute request, the optional-reply phrase).
INSERT OR IGNORE INTO drafts (id, lead_id, channel, body, claims, validation, edit_ratio, sent_at, status, ai_body)
VALUES (
  'sample-draft-showcase', 'sample-lead-showcase', 'email',
  'Sample Hair Salon 1 ご担当者様

はじめまして。Sample Web Studio です。
公開されている情報を確認したところ、Google マップに掲載されている写真は6枚でした。
地域の同業店と比べると、写真の掲載数が少ない状況です。

15分から30分ほどで、改善の方向性をご説明できればと考えております。
返信は任意です。

Sample Web Studio
https://studio.example.com',
  '[{"sentence":"公開されている情報を確認したところ、Google マップに掲載されている写真は6枚でした。","itemId":"D2","figure":6},{"sentence":"地域の同業店と比べると、写真の掲載数が少ない状況です。","itemId":"C1","figure":null}]',
  '{"sendable":true}', 0.12, '2026-11-09T10:30:00+09:00', 'active', NULL
);

-- Notifications of the Owner (fixed dates). No follow_up_due notice: that one depends on the run day.
INSERT OR IGNORE INTO notifications (id, workspace_id, user_sub, kind, lead_id, due_on, created_at, read_at)
VALUES ('sample-notice-expired', 'sample-workspace', 'development-user', 'diagnosis_expired', 'sample-lead-ready', '2026-11-20', '2026-11-20T09:00:00+09:00', NULL);
INSERT OR IGNORE INTO notifications (id, workspace_id, user_sub, kind, lead_id, due_on, created_at, read_at)
VALUES ('sample-notice-optout', 'sample-workspace', 'development-user', 'opt_out_received', 'sample-lead-lost', '2026-11-25', '2026-11-25T09:00:00+09:00', NULL);
INSERT OR IGNORE INTO notifications (id, workspace_id, user_sub, kind, lead_id, due_on, created_at, read_at)
VALUES ('sample-notice-cancel', 'sample-workspace', 'development-user', 'meeting_cancel_required', 'sample-lead-meeting', '2026-11-28', '2026-11-28T09:00:00+09:00', NULL);

-- Reply classifications: one awaiting a decision (low confidence), one without a classification yet.
INSERT OR IGNORE INTO reply_classifications (id, lead_id, intent, confidence, stop_probability, model, human_confirmed, classified_at)
VALUES ('sample-classification-reply-1', 'sample-lead-reply-1', 'question', 0.55, 0.05, 'sample-classifier', 0, '2026-11-12T10:45:00+09:00');

-- Meeting of the MeetingSet lead. The script sets scheduled_on to the run day (runDaySql).
INSERT OR IGNORE INTO meetings (id, lead_id, scheduled_on, recorded_at) VALUES ('sample-meeting-set', 'sample-lead-meeting', '2026-11-30', '2026-11-20T10:00:00+09:00');

-- Weekly report of sample-rep-1 for the week of 2026-11-30 (confirmed). Every key of WeeklyAggregates is present.
-- The narrative's figures (12, 9, 5, 2, 1) all occur in the aggregates, and it has three sentences (weekly-report.ts).
INSERT OR IGNORE INTO weekly_reports (id, workspace_id, rep_sub, week_start, aggregates, narrative, status, confirmed_at, retroactive_recorded)
VALUES (
  'sample-weekly-rep1-2026-11-30', 'sample-workspace', 'sample-rep-1', '2026-11-30',
  '{"newLeads":12,"eligible":9,"fit":5,"excludedByReason":{"stop_requested":1,"refused":0,"closed_or_long_leave":1,"solicitation_refused":0,"duplicate":2},"hqRoute":1,"notFitByReason":{"minor_issue":2,"no_candidate":1},"sentByChannel":{"email":6,"contact_form":2,"instagram_dm":0,"phone_visit":0},"followUps":4,"repliesByIntent":{"interested":1,"question":2,"considering":0,"decline":0,"stop":0,"auto_reply":0,"other":0},"meetingsSet":1,"meetingsHeld":0,"outcomes":{"won":0,"lost":0,"continued":0},"lostByReason":{"budget":1,"timing":0,"doubt_about_effect":0,"existing_vendor":0,"not_seen_as_issue":0,"other":0},"stopRequests":1,"declines":0,"leadsByState":{"Candidate":1,"OnHold":0,"Excluded":2,"HQRoute":1,"NotFit":1,"Ready":1,"Contacted":2,"FollowedUp1":1,"FollowedUp2":0,"Dormant":1,"Replied":2,"Engaged":0,"MeetingSet":1,"MeetingDone":0,"Won":1,"Lost":1,"Declined":0,"Stopped":1},"primaryAxisCounts":{"discovery":3,"selection":1,"action":1,"return":0}}',
  '今週の新規リードは12件でした。適格と判定されたのは9件、そのうち適合は5件です。返信は2件あり、そのうち1件は興味ありとの返信でした。',
  'confirmed', '2026-12-07T09:15:00+09:00', 0
);
