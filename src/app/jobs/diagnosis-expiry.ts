// Expired diagnosis detection (requirements 4.5). A diagnosis is valid until valid_until; a lead
// before contact (Candidate or Ready, where a diagnosis is used to draft) whose latest diagnosis
// ended before today (JST) needs re-observation. The rep gets one in-app notification per expired
// diagnosis (UNIQUE (lead_id, kind, due_on), due_on = valid_until). Drafting is already refused
// by the validity check, so no state changes here. A Candidate that has no diagnosis yet is skipped;
// a Ready lead with no diagnosis is inconsistent data and fails explicitly.
import { calendarDaysBetween } from '../../core/lead-state';
import { D1LeadRepository } from '../adapters/d1/leads';
import { D1NotificationRepository } from '../adapters/d1/notifications';
import { runLeadJob, scanLeadRefs } from './runner';
import type { JobContext, JobOutcome } from './types';

export async function detectExpiredDiagnoses(ctx: JobContext): Promise<JobOutcome> {
  const scan = await scanLeadRefs(
    ctx.db,
    ctx,
    "SELECT id, workspace_id FROM leads WHERE state IN ('Candidate', 'Ready')",
  );
  const leads = new D1LeadRepository(ctx.db);
  const notifications = new D1NotificationRepository(ctx.db);
  return runLeadJob('diagnosis_expiry', ctx, scan, async (ref) => {
    const lead = await leads.getLead(ref.workspaceId, ref.id);
    if (lead === null) throw new Error('lead_missing');
    const diagnosis = await leads.latestDiagnosis(ref.workspaceId, ref.id);
    if (diagnosis === null) {
      if (lead.state === 'Ready') throw new Error('diagnosis_missing');
      return 'unchanged';
    }
    if (calendarDaysBetween(ctx.today, diagnosis.validUntil) >= 0) return 'unchanged';
    const { created, rerouted } = await notifications.createForAssignedRep({
      id: crypto.randomUUID(),
      workspaceId: ref.workspaceId,
      userSub: lead.repId,
      kind: 'diagnosis_expired',
      leadId: ref.id,
      dueOn: diagnosis.validUntil,
      createdAt: ctx.now,
    });
    // The assigned Rep left the workspace: the Owners were notified instead (owner's responsibility). Id only.
    if (rerouted) ctx.log.warn('assigned_rep_not_member', { job: 'diagnosis_expiry', leadId: ref.id });
    if (!created) return 'unchanged';
    ctx.log.warn('diagnosis_expired', { job: 'diagnosis_expiry', leadId: ref.id });
    return 'flagged';
  });
}
