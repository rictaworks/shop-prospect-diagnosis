// Duplicate lock release (requirements 6.2): a lock ends when the lead reaches a terminal state
// (or a second Dormant), or stays Candidate/OnHold/NotFit for 30 days. Core decides; this job
// only persists the release. Idempotent: a released lead is no longer selected.
import { CONTACTED_OR_LATER, isDuplicateLockActive } from '../../core/lead-state';
import { TERMINAL_LEAD_STATES } from '../../core/types';
import { D1LeadRepository } from '../adapters/d1/leads';
import { runLeadJob, scanLeadRefs } from './runner';
import type { JobContext, JobOutcome } from './types';

function placeholders(values: readonly string[]): string {
  return values.map(() => '?').join(', ');
}

// Only leads whose lock needs releasing are read, so the scan stays bounded: a terminal state, a second
// Dormant, or a pre-contact lead whose lock day has passed. Contacted-or-later leads keep their lock.
function releasableLocksSelect(): string {
  return `SELECT id, workspace_id FROM leads WHERE lock_until IS NOT NULL AND (
    state IN (${placeholders(TERMINAL_LEAD_STATES)})
    OR (state = ? AND dormant_count = 2)
    OR (state NOT IN (${placeholders(CONTACTED_OR_LATER)}) AND lock_until < ?)
  )`;
}

export async function releaseDuplicateLocks(ctx: JobContext): Promise<JobOutcome> {
  const scan = await scanLeadRefs(ctx.db, ctx, releasableLocksSelect(), [
    ...TERMINAL_LEAD_STATES,
    'Dormant',
    ...CONTACTED_OR_LATER,
    ctx.today,
  ]);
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
