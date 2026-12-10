-- Development-only seed for the LOCAL D1 (npm run dev:seed). Not part of src/ and never run against production.
-- Creates one workspace with the development Owner and Rep as members, plus sample service definition and sender info.
-- Idempotent: fixed ids and INSERT OR IGNORE, so running it again changes nothing.
-- Apply migrations first: npx wrangler d1 migrations apply shop-prospect-diagnosis --local
-- Subs and display names match config/auth.json (devUsers) and src/app/i18n/en.json.

INSERT OR IGNORE INTO users (sub, display_name) VALUES ('development-user', 'Development user');
INSERT OR IGNORE INTO users (sub, display_name) VALUES ('development-rep', 'Development rep');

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
