-- 0007_weekly_retroactive: record times for retroactive records in the weekly report (requirements 9).
-- recorded_at is the UTC instant (ISO 8601, ending in Z) at which a row was entered. Rows that existed
-- before this migration get the epoch default, so they are never treated as recorded after a confirmation.
ALTER TABLE leads ADD COLUMN recorded_at TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z';
ALTER TABLE leads ADD COLUMN eligibility_at TEXT;
ALTER TABLE contact_events ADD COLUMN recorded_at TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z';
ALTER TABLE meetings ADD COLUMN recorded_at TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z';
ALTER TABLE meetings ADD COLUMN outcome_recorded_at TEXT;
-- confirmed_at is set once, by a conditional write, when the Rep confirms. retroactive_recorded is the
-- number of retroactive records counted in that report (shown as its own row).
ALTER TABLE weekly_reports ADD COLUMN confirmed_at TEXT;
ALTER TABLE weekly_reports ADD COLUMN retroactive_recorded INTEGER NOT NULL DEFAULT 0 CHECK (retroactive_recorded >= 0);
