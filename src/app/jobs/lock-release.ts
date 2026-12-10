// Duplicate lock release (requirements 6.2): a lock ends when the lead reaches a terminal state
// (or a second Dormant), or stays Candidate/OnHold/NotFit for 30 days. Core decides; this job
// only persists the release. Idempotent: a released lead is no longer selected.
import { isDuplicateLockActive } from '../../core/lead-state';
import { D1LeadRepository } from '../adapters/d1/leads';
import { runLeadJob, scanLeadRefs } from './runner';
import type { JobContext, JobOutcome } from './types';

export async function releaseDuplicateLocks(ctx: JobContext): Promise<JobOutcome> {
  const scan = await scanLeadRefs(ctx.db, ctx, 'SELECT id, workspace_id FROM leads WHERE lock_until IS NOT NULL');
  const leads = new D1LeadRepository(ctx.db);
  return runLeadJob('lock_release', ctx, scan, async (ref) => {
    const lead = await leads.getLead(ref.workspaceId, ref.id);
    if (lead === null) throw new Error('lead_missing');
    if (lead.lockUntil === null || isDuplicateLockActive(lead, ctx.now)) return 'unchanged';
    await leads.updateLeadStatus(ref.workspaceId, ref.id, {
      state: lead.state,
      lockUntil: null,
      nextDueOn: lead.nextDueOn,
      dormantCount: lead.dormantCount,
    });
    return 'changed';
  });
}
