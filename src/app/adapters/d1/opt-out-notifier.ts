// Stores the in-app notices planned by the opt-out flow (requirements 6.3, 10) through the D1
// notifications adapter. Workspace-scoped (the adapter refuses a lead of another workspace) and
// free of free text: a closed kind, the recipient and a JST date. Idempotent for a repeated call on
// the same day through UNIQUE (lead_id, kind, due_on).
import type { OptOutNotice } from '../../../core/opt-out';
import type { Instant } from '../../../core/types';
import { type D1Like, NotInWorkspaceError } from './database';
import { D1NotificationRepository } from './notifications';

/** JST calendar date of an instant written as YYYY-MM-DDTHH:mm:ss+09:00. */
function dueOnOf(now: Instant): string {
  return now.slice(0, 10);
}

export class D1OptOutNotifier {
  private readonly notifications: D1NotificationRepository;

  constructor(db: D1Like) {
    this.notifications = new D1NotificationRepository(db);
  }

  /**
   * Writes every notice. A recipient who is no longer a member of the workspace (a Rep who left) cannot be
   * notified: that notice is not written and is counted in `notMembers`, so the caller logs it explicitly and
   * the other recipients (the Owners) are still notified. Any other failure is thrown.
   */
  async notify(workspaceId: string, leadId: string, now: Instant, notices: readonly OptOutNotice[]): Promise<{ notMembers: number }> {
    let notMembers = 0;
    for (const notice of notices) {
      try {
        await this.create(workspaceId, leadId, now, notice);
      } catch (error) {
        if (!(error instanceof NotInWorkspaceError) || error.entity !== 'member') throw error;
        notMembers += 1;
      }
    }
    return { notMembers };
  }

  private async create(workspaceId: string, leadId: string, now: Instant, notice: OptOutNotice): Promise<void> {
    await this.notifications.create({
      id: crypto.randomUUID(),
      workspaceId,
      userSub: notice.userSub,
      kind: notice.kind,
      leadId,
      dueOn: dueOnOf(now),
      createdAt: now,
    });
  }
}
