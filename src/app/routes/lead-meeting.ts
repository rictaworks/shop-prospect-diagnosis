// Lead detail, meeting records (requirements 6.1, 6.2, 8). Everything is a selection: a date picked from a date
// input, a held flag, a result and a lost reason from closed lists. There is no free-text field (no personal data).
//  - POST .../meeting/schedule  Engaged -> MeetingSet, creates the meeting with its date
//  - POST .../meeting/held      MeetingSet -> MeetingDone
//  - POST .../meeting/outcome   MeetingDone -> Won / Lost (with a reason) / MeetingSet again (with the next date)
//  - POST .../meeting/no-progress  Engaged -> Lost (no progress, with a reason from the same list)
import { Hono } from 'hono';
import rawRules from '../../../config/rules.json';
import { loadRules, type Rules } from '../../core/config';
import { addCalendarDays, transitionLead } from '../../core/lead-state';
import {
  LOST_REASONS,
  type Lead,
  MEETING_RESULTS,
  type Axis,
  type CalendarDate,
  type LostReason,
  type MeetingOutcome,
} from '../../core/types';
import type { D1Like } from '../adapters/d1/database';
import { D1LeadRepository } from '../adapters/d1/leads';
import { recordMetricEvent, type MetricEvent } from '../adapters/d1/metrics';
import type { AuthEnvironment } from '../auth/bindings';
import { detailUrl, guardRepAction, pageFailure, transitionFailure } from './lead-flow';
import { type AuthDeps, nowJst, sessionWithSidebar } from './shared';

const RULES: Rules = loadRules(rawRules);
const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A real YYYY-MM-DD day, or null. */
function parseDay(value: unknown): CalendarDate | null {
  if (typeof value !== 'string' || !CALENDAR_DAY.test(value)) return null;
  try {
    return addCalendarDays(value, 0) === value ? value : null;
  } catch {
    return null;
  }
}

function parseReason(value: unknown): LostReason | null {
  return typeof value === 'string' && (LOST_REASONS as readonly string[]).includes(value) ? (value as LostReason) : null;
}

/** The outcome chosen on the form, or null when it is incomplete or outside the closed lists. */
function parseOutcome(form: Record<string, unknown>): MeetingOutcome | null {
  const result = form.result;
  if (typeof result !== 'string' || !(MEETING_RESULTS as readonly string[]).includes(result)) return null;
  if (result === 'won') return { result: 'won' };
  if (result === 'lost') {
    const reason = parseReason(form.reason);
    return reason === null ? null : { result: 'lost', reason };
  }
  const nextOn = parseDay(form.nextOn);
  return nextOn === null ? null : { result: 'continued', nextOn };
}

export function createLeadMeetingRoutes(deps: AuthDeps): Hono<AuthEnvironment> {
  const router = new Hono<AuthEnvironment>();
  const session = sessionWithSidebar(deps);

  /** Primary axis of the stored diagnosis, for the measurement events. Null when there is none to cite. */
  async function primaryAxisOf(repo: D1LeadRepository, workspaceId: string, leadId: string): Promise<Axis | null> {
    const fit = (await repo.latestDiagnosis(workspaceId, leadId))?.fit;
    return fit !== undefined && 'primaryAxis' in fit ? fit.primaryAxis : null;
  }

  async function measure(
    db: D1Like,
    workspaceId: string,
    leadId: string,
    now: string,
    name: 'meeting_set' | 'meeting_held' | 'won',
  ): Promise<void> {
    const axis = await primaryAxisOf(new D1LeadRepository(db), workspaceId, leadId);
    if (axis === null) return;
    const event: MetricEvent = { name, payload: { primaryAxis: axis } };
    await recordMetricEvent(db, { id: crypto.randomUUID(), workspaceId, leadId, event, occurredAt: now });
  }

  router.post('/workspaces/:id/leads/:leadId/meeting/schedule', session, async (c) => {
    const guarded = await guardRepAction(c, (shell) => pageFailure(c, shell));
    if (guarded instanceof Response) return guarded;
    const { access, workspaceId, shell } = guarded;
    const failure = pageFailure(c, shell);
    const form = await c.req.parseBody();
    const scheduledOn = parseDay(form.date);
    if (scheduledOn === null) return failure('badRequest');
    const now = nowJst(deps);
    const { lead } = access;
    let next: Lead;
    try {
      next = transitionLead(lead, { type: 'meeting_scheduled', scheduledOn }, { now, rules: RULES }).lead;
    } catch (error) {
      return transitionFailure(error, failure);
    }
    const db = c.env.DB as unknown as D1Like;
    const repo = new D1LeadRepository(db);
    // One meeting open at a time: a double submit is refused here instead of creating a second open meeting.
    if (!(await repo.createMeeting(workspaceId, lead.id, { id: crypto.randomUUID(), scheduledOn }))) return failure('conflict');
    await repo.updateLeadStatus(workspaceId, lead.id, {
      state: next.state,
      lockUntil: next.lockUntil,
      nextDueOn: next.nextDueOn,
      dormantCount: next.dormantCount,
    });
    await measure(db, workspaceId, lead.id, now, 'meeting_set');
    return c.redirect(detailUrl(workspaceId, lead.id, 'scheduled'), 303);
  });

  router.post('/workspaces/:id/leads/:leadId/meeting/held', session, async (c) => {
    const guarded = await guardRepAction(c, (shell) => pageFailure(c, shell));
    if (guarded instanceof Response) return guarded;
    const { access, workspaceId, shell } = guarded;
    const failure = pageFailure(c, shell);
    const now = nowJst(deps);
    const { lead } = access;
    let next: Lead;
    try {
      next = transitionLead(lead, { type: 'meeting_held' }, { now, rules: RULES }).lead;
    } catch (error) {
      return transitionFailure(error, failure);
    }
    const db = c.env.DB as unknown as D1Like;
    // Guarded write: only while the lead is still in the state that was read, so a concurrent move
    // (for example a meeting scheduled in another tab) is never overwritten.
    const moved = await new D1LeadRepository(db).updateLeadStatusIfState(workspaceId, lead.id, lead.state, {
      state: next.state,
      lockUntil: next.lockUntil,
      nextDueOn: next.nextDueOn,
      dormantCount: next.dormantCount,
    });
    if (!moved) return failure('conflict');
    await measure(db, workspaceId, lead.id, now, 'meeting_held');
    return c.redirect(detailUrl(workspaceId, lead.id, 'held'), 303);
  });

  router.post('/workspaces/:id/leads/:leadId/meeting/outcome', session, async (c) => {
    const guarded = await guardRepAction(c, (shell) => pageFailure(c, shell));
    if (guarded instanceof Response) return guarded;
    const { access, workspaceId, shell } = guarded;
    const failure = pageFailure(c, shell);
    const form = (await c.req.parseBody()) as Record<string, unknown>;
    const outcome = parseOutcome(form);
    if (outcome === null) return failure('badRequest');
    const now = nowJst(deps);
    const { lead } = access;
    let next: Lead;
    try {
      next = transitionLead(lead, { type: 'meeting_outcome', outcome }, { now, rules: RULES }).lead;
    } catch (error) {
      return transitionFailure(error, failure);
    }
    const db = c.env.DB as unknown as D1Like;
    const repo = new D1LeadRepository(db);
    // The meeting that was held is the newest one without an outcome. None means the data is broken: stop.
    const open = (await repo.listMeetings(workspaceId, lead.id)).filter((meeting) => meeting.outcome === null);
    const held = open[open.length - 1];
    if (held === undefined) return failure('conflict');

    // One batch: the outcome, the next meeting and the lead move are all written or none is. A failed guard
    // (already decided, or the lead moved on) writes nothing and is refused as a conflict.
    const recorded = await repo.recordMeetingOutcome(workspaceId, lead.id, held.id, {
      expectedState: lead.state,
      outcome,
      nextMeetingId: outcome.result === 'continued' ? crypto.randomUUID() : null,
      status: {
        state: next.state,
        lockUntil: next.lockUntil,
        nextDueOn: next.nextDueOn,
        dormantCount: next.dormantCount,
      },
    });
    if (!recorded) return failure('conflict');
    if (outcome.result === 'won') await measure(db, workspaceId, lead.id, now, 'won');
    return c.redirect(detailUrl(workspaceId, lead.id, 'outcome'), 303);
  });

  router.post('/workspaces/:id/leads/:leadId/meeting/no-progress', session, async (c) => {
    const guarded = await guardRepAction(c, (shell) => pageFailure(c, shell));
    if (guarded instanceof Response) return guarded;
    const { access, workspaceId, shell } = guarded;
    const failure = pageFailure(c, shell);
    const form = (await c.req.parseBody()) as Record<string, unknown>;
    // A reason from the closed list is required: no free text (8).
    const reason = parseReason(form.reason);
    if (reason === null) return failure('badRequest');
    const now = nowJst(deps);
    const { lead } = access;
    let next: Lead;
    try {
      next = transitionLead(lead, { type: 'no_progress_lost', reason }, { now, rules: RULES }).lead;
    } catch (error) {
      return transitionFailure(error, failure);
    }
    const db = c.env.DB as unknown as D1Like;
    // Guarded write: only while the lead is still in the state that was read, so a concurrent move
    // (for example a meeting scheduled in another tab) is never overwritten.
    const moved = await new D1LeadRepository(db).updateLeadStatusIfState(workspaceId, lead.id, lead.state, {
      state: next.state,
      lockUntil: next.lockUntil,
      nextDueOn: next.nextDueOn,
      dormantCount: next.dormantCount,
    });
    if (!moved) return failure('conflict');
    // The reason is kept for the weekly lost-by-reason count (9) and the lead page; there is no meeting row to hold it.
    await recordMetricEvent(db, {
      id: crypto.randomUUID(),
      workspaceId,
      leadId: lead.id,
      event: { name: 'no_progress_lost', payload: { reason } },
      occurredAt: now,
    });
    return c.redirect(`/workspaces/${workspaceId}/leads/${lead.id}`, 303);
  });

  return router;
}
