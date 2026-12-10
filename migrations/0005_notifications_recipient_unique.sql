-- 0005_notifications_recipient_unique: one notification per recipient (requirements 6.3, 10).
-- 0003 made (lead_id, kind, due_on) unique, which allows only one recipient per lead, kind and day,
-- so the rep and every Owner could not all be notified of a stop request. The key now includes
-- user_sub. SQLite cannot alter a constraint, so the table is rebuilt: create the new table, copy
-- every row, drop the old table, rename, recreate the index. Nothing references notifications.
CREATE TABLE notifications_new (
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
  UNIQUE (lead_id, kind, due_on, user_sub)
);

INSERT INTO notifications_new (id, workspace_id, user_sub, kind, lead_id, due_on, created_at, read_at)
  SELECT id, workspace_id, user_sub, kind, lead_id, due_on, created_at, read_at FROM notifications;

DROP TABLE notifications;

ALTER TABLE notifications_new RENAME TO notifications;

CREATE INDEX notifications_unread ON notifications (workspace_id, user_sub) WHERE read_at IS NULL;
