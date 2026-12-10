-- 0003_notifications: in-app notifications (requirements 6.2, 4.5, 10, 6.3).
-- No free text and no personal data: a notification is a closed kind, the lead it concerns, the
-- recipient and a due date. The screen text is rendered from i18n by kind.
-- UNIQUE (lead_id, kind, due_on) makes the daily Cron idempotent (INSERT ... ON CONFLICT DO NOTHING).
CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  user_sub TEXT NOT NULL REFERENCES users (sub),
  kind TEXT NOT NULL CHECK (kind IN (
    'follow_up_due', 'diagnosis_expired', 'opt_out_received', 'meeting_cancel_required'
  )),
  lead_id TEXT NOT NULL REFERENCES leads (id),
  due_on TEXT NOT NULL CHECK (due_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  created_at TEXT NOT NULL,
  read_at TEXT,
  UNIQUE (lead_id, kind, due_on)
);

CREATE INDEX notifications_unread ON notifications (workspace_id, user_sub) WHERE read_at IS NULL;
