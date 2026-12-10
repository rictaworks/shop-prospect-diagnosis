// Follow-up due notification (requirements 6.2): a Contacted or FollowedUp1 lead whose follow-up
// date (next_due_on) has come gets one in-app notification for its assigned rep. The lead state is
// not changed: the rep sends the follow-up. A lead whose only channel was the initial Instagram DM
// cannot be followed up (4.6), so it gets no notification; the dormant job handles it.
// Idempotent: UNIQUE (lead_id, kind, due_on) in notifications.
import { D1LeadRepository } from '../adapters/d1/leads';
import { D1NotificationRepository } from '../adapters/d1/notifications';
import { loadContactHistory } from './contact-history';
import { runLeadJob, scanLeadRefs } from './runner';
import type { JobContext, JobOutcome } from './types';

export async function notifyFollowUpsDue(ctx: JobContext): Promise<JobOutcome> {
  const scan = await scanLeadRefs(
    ctx.db,
    ctx,
    "SELECT id, workspace_id FROM leads WHERE state IN ('Contacted', 'FollowedUp1') AND next_due_on IS NOT NULL AND next_due_on <= ?",
    [ctx.today],
  );
  const leads = new D1LeadRepository(ctx.db);
  const notifications = new D1NotificationRepository(ctx.db);
  return runLeadJob('follow_up_due', ctx, scan, async (ref) => {
    const lead = await leads.getLead(ref.workspaceId, ref.id);
    if (lead === null || lead.nextDueOn === null) throw new Error('lead_missing');
    if (lead.state === 'Contacted') {
      const history = await loadContactHistory(ctx.db, ref.workspaceId, ref.id);
      if (history.initialChannel === 'instagram_dm' && !history.otherFollowUpChannelAvailable) return 'unchanged';
    }
    const { created, rerouted } = await notifications.createForAssignedRep({
      id: crypto.randomUUID(),
      workspaceId: ref.workspaceId,
      userSub: lead.repId,
      kind: 'follow_up_due',
      leadId: ref.id,
      dueOn: lead.nextDueOn,
      createdAt: ctx.now,
    });
    // The assigned Rep left the workspace: the Owners were notified instead (owner's responsibility). Id only.
    if (rerouted) ctx.log.warn('assigned_rep_not_member', { job: 'follow_up_due', leadId: ref.id });
    return created ? 'flagged' : 'unchanged';
  });
}
