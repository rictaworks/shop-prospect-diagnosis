// In-app notifications (requirements 6.2, 4.5, 10, 6.3). A row is a closed kind, the lead it
// concerns, the recipient and a due date. There is no free text and no personal data (11.4);
// screen text is rendered from i18n by kind. All reads and writes are scoped to a workspace (2).
// UNIQUE (lead_id, kind, due_on, user_sub) makes repeated daily runs idempotent and allows one row per recipient.
import type { CalendarDate, Instant } from '../../../core/types';
import { type D1Like, type D1Statement, NotInWorkspaceError, assertCalendarDate, assertJstInstant, isNotActiveMember } from './database';
import { D1WorkspaceRepository } from './workspaces';

/**
 * A follow_up_due notice is still live only while its lead is in a follow-up state and the follow-up is due on the
 * notice's date (6.2: a reply, a stop or a decline cancels the follow-up). SQL for the notice `n` joined to the lead `l`.
 */
export const LIVE_NOTICE_SQL = `
  (n.kind <> 'follow_up_due' OR (l.state IN ('Contacted', 'FollowedUp1') AND l.next_due_on = n.due_on))`;

/**
 * Marks the lead's unread follow_up_due notices read once they are no longer live. Run AFTER the lead write, as its own
 * statement, so the check sees the new lead state and a failure here never undoes the stop (6.3). Idempotent: it only
 * touches unread stale notices of this lead.
 */
export function sweepCancelledFollowUpNotices(db: D1Like, workspaceId: string, leadId: string, readAt: Instant): D1Statement {
  return db
    .prepare(
      `UPDATE notifications SET read_at = ?
       WHERE workspace_id = ? AND lead_id = ? AND kind = 'follow_up_due' AND read_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM leads l
            WHERE l.id = notifications.lead_id AND l.workspace_id = notifications.workspace_id
              AND l.state IN ('Contacted', 'FollowedUp1') AND l.next_due_on = notifications.due_on
         )`,
    )
    .bind(assertJstInstant(readAt, 'readAt'), workspaceId, leadId);
}

export const NOTIFICATION_KINDS = [
  'follow_up_due',
  'diagnosis_expired',
  'opt_out_received',
  'meeting_cancel_required',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface NewNotification {
  readonly id: string;
  readonly workspaceId: string;
  /** Recipient (users.sub). */
  readonly userSub: string;
  readonly kind: NotificationKind;
  readonly leadId: string;
  readonly dueOn: CalendarDate;
  readonly createdAt: Instant;
}

export interface NotificationRecord {
  readonly id: string;
  readonly kind: NotificationKind;
  readonly leadId: string;
  readonly dueOn: CalendarDate;
  readonly createdAt: Instant;
}

interface NotificationRow {
  id: string;
  kind: NotificationKind;
  lead_id: string;
  due_on: string;
  created_at: string;
}

export class D1NotificationRepository {
  constructor(private readonly db: D1Like) {}

  /**
   * Creates a notification. Returns false when the same (lead, kind, due date, recipient) already exists.
   * The lead must belong to the workspace and the recipient must be an active member of it; otherwise the write is refused.
   */
  async create(input: NewNotification): Promise<boolean> {
    if (!(NOTIFICATION_KINDS as readonly string[]).includes(input.kind)) {
      throw new TypeError('unknown_notification_kind');
    }
    const dueOn = assertCalendarDate(input.dueOn, 'dueOn');
    const createdAt = assertJstInstant(input.createdAt, 'createdAt');
    const lead = await this.db
      .prepare('SELECT id FROM leads WHERE id = ? AND workspace_id = ?')
      .bind(input.leadId, input.workspaceId)
      .first<{ id: string }>();
    if (lead === null) throw new NotInWorkspaceError('lead', input.leadId);
    const member = await this.db
      .prepare('SELECT id FROM memberships WHERE workspace_id = ? AND user_sub = ? AND left_at IS NULL')
      .bind(input.workspaceId, input.userSub)
      .first<{ id: string }>();
    if (member === null) throw new NotInWorkspaceError('member', input.userSub);
    const inserted = await this.db
      .prepare(
        `INSERT INTO notifications (id, workspace_id, user_sub, kind, lead_id, due_on, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (lead_id, kind, due_on, user_sub) DO NOTHING
         RETURNING id`,
      )
      .bind(input.id, input.workspaceId, input.userSub, input.kind, input.leadId, dueOn, createdAt)
      .first<{ id: string }>();
    return inserted !== null;
  }

  /**
   * Notifies the lead's assigned Rep. When the Rep is no longer an active member (left the workspace), the active
   * Owners are notified instead: the owner's responsibility, the same rule as the opt-out notice. `rerouted` tells the
   * caller to log it. A workspace with no active Owner has nobody to notify: the original refusal is thrown.
   */
  async createForAssignedRep(input: NewNotification): Promise<{ created: boolean; rerouted: boolean }> {
    try {
      return { created: await this.create(input), rerouted: false };
    } catch (error) {
      if (!isNotActiveMember(error)) throw error;
      const owners = await new D1WorkspaceRepository(this.db).listOwnerSubs(input.workspaceId);
      if (owners.length === 0) throw error;
      let created = false;
      for (const userSub of owners) {
        if (await this.create({ ...input, id: crypto.randomUUID(), userSub })) created = true;
      }
      return { created, rerouted: true };
    }
  }

  async listUnread(workspaceId: string, userSub: string): Promise<NotificationRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT id, kind, lead_id, due_on, created_at FROM notifications
         WHERE workspace_id = ? AND user_sub = ? AND read_at IS NULL
         ORDER BY created_at, id`,
      )
      .bind(workspaceId, userSub)
      .all<NotificationRow>();
    return results.map((row) => ({
      id: row.id,
      kind: row.kind,
      leadId: row.lead_id,
      dueOn: row.due_on,
      createdAt: row.created_at,
    }));
  }

  /** Marks one unread notification of the user as read. Returns false when nothing matched. */
  async markRead(workspaceId: string, userSub: string, id: string, readAt: Instant): Promise<boolean> {
    const updated = await this.db
      .prepare(
        `UPDATE notifications SET read_at = ?
         WHERE id = ? AND workspace_id = ? AND user_sub = ? AND read_at IS NULL
         RETURNING id`,
      )
      .bind(assertJstInstant(readAt, 'readAt'), id, workspaceId, userSub)
      .first<{ id: string }>();
    return updated !== null;
  }
}
