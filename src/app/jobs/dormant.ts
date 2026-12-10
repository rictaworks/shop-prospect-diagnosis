// Dormant judgement (requirements 6.2, 16). Two cases, both decided by Core's transitionLead:
//  - FollowedUp2 with no reply for 14 days (next_due_on reached): no_reply_timeout.
//  - Contacted whose initial channel was Instagram DM with no other follow-up channel, 14 days after
//    the initial contact with no reply: no_follow_up_possible. The initial channel and date come
//    from contact_events.
// The second Dormant is terminal. Idempotent: a Dormant lead is no longer selected.
import type { LeadEvent } from '../../core/types';
import { calendarDaysBetween, addCalendarDays, transitionLead } from '../../core/lead-state';
import { D1LeadRepository } from '../adapters/d1/leads';
import { loadContactHistory } from './contact-history';
import { type LeadRef, runLeadJob, scanLeadRefs } from './runner';
import type { JobContext, JobOutcome } from './types';

async function applyDormant(
  ctx: JobContext,
  leads: D1LeadRepository,
  ref: LeadRef,
  event: LeadEvent,
  history?: Awaited<ReturnType<typeof loadContactHistory>>,
): Promise<'changed'> {
  const lead = await leads.getLead(ref.workspaceId, ref.id);
  if (lead === null) throw new Error('lead_missing');
  const { lead: next } = transitionLead(lead, event, { now: ctx.now, rules: ctx.rules, history });
  await leads.updateLeadStatus(ref.workspaceId, ref.id, {
    state: next.state,
    lockUntil: next.lockUntil,
    nextDueOn: next.nextDueOn,
    dormantCount: next.dormantCount,
  });
  return 'changed';
}

export async function markDormantLeads(ctx: JobContext): Promise<JobOutcome> {
  const leads = new D1LeadRepository(ctx.db);
  const followedUp2 = await scanLeadRefs(
    ctx.db,
    ctx,
    "SELECT id, workspace_id FROM leads WHERE state = 'FollowedUp2' AND next_due_on IS NOT NULL AND next_due_on <= ?",
    [ctx.today],
  );
  const dmCutoff = addCalendarDays(ctx.today, -ctx.rules.dormant.noReplyDays);
  const initialDm = await scanLeadRefs(
    ctx.db,
    ctx,
    `SELECT id, workspace_id FROM leads WHERE state = 'Contacted' AND EXISTS (
       SELECT 1 FROM contact_events c
       WHERE c.lead_id = leads.id AND c.channel = 'instagram_dm' AND c.occurred_on <= ?
         AND c.id = (SELECT n.id FROM contact_events n WHERE n.lead_id = leads.id AND n.kind = 'sent_initial'
                     ORDER BY n.occurred_on DESC, n.id DESC LIMIT 1)
     )`,
    [dmCutoff],
  );

  const first = await runLeadJob('dormant', ctx, followedUp2, (ref) =>
    applyDormant(ctx, leads, ref, { type: 'no_reply_timeout' }),
  );
  const second = await runLeadJob('dormant', ctx, initialDm, async (ref) => {
    const history = await loadContactHistory(ctx.db, ref.workspaceId, ref.id);
    if (history.initialChannel !== 'instagram_dm' || history.otherFollowUpChannelAvailable) return 'unchanged';
    if (
      history.initialSentOn === null ||
      calendarDaysBetween(history.initialSentOn, ctx.today) < ctx.rules.dormant.noReplyDays
    ) {
      return 'unchanged';
    }
    return applyDormant(ctx, leads, ref, { type: 'no_follow_up_possible' }, history);
  });
  return {
    job: 'dormant',
    scanned: first.scanned + second.scanned,
    changed: first.changed + second.changed,
    flagged: first.flagged + second.flagged,
    failures: [...first.failures, ...second.failures],
    truncated: first.truncated || second.truncated,
  };
}
