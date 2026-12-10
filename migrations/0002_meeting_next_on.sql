-- 0002_meeting_next_on: per-meeting next date for a 'continued' outcome (requirements 8).
-- Nullable; when set it is a YYYY-MM-DD (JST calendar day).
ALTER TABLE meetings ADD COLUMN next_on TEXT
  CHECK (next_on IS NULL OR next_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');
