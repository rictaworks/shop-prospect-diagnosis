import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import en from '../../src/app/i18n/en.json';
import rawRules from '../../config/rules.json';
import { loadRules, type Rules } from '../../src/core/config';
import { LeadTransitionError, transitionLead, type LeadTransitionContext } from '../../src/core/lead-state';
import type { Lead, LeadState } from '../../src/core/types';
import {
  OUTSIDER,
  OWNER,
  REP_A,
  REP_B,
  createFixture,
  detailPath,
  getAs,
  leadRow,
  postFormAs,
  rowsOf,
  seedDiagnosis,
  type Fixture,
} from './lead-flow-harness';

// Issue 55: phone or visit contact (requirements 4.6, 6.1, 8). The brief and talk points are shown without a message,
// and a phone or visit contact is recorded by date only. Contact moves Candidate or Ready to Contacted.

const rules: Rules = loadRules(rawRules);

let fx: Fixture;
beforeEach(() => {
  fx = createFixture();
});
afterEach(() => {
  fx.db.close();
});

const path = (leadId: string): string => `${detailPath(leadId)}/contact/phone-visit`;

/** E1, E2 and E3 answered "no": the store is eligible, so the phone or visit channel is usable (4.2, 4.6). */
function seedEligible(f: Fixture, leadId: string): void {
  for (const item of ['E1', 'E2', 'E3']) {
    f.db
      .prepare('INSERT INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES (?, ?, ?, ?, ?, ?)')
      .run(`${leadId}:${item}`, leadId, item, '"no"', 'https://maps.google.com/?cid=1', '2026-12-08');
  }
}

/** An eligible lead with a valid stored diagnosis: the state the phone or visit contact needs. */
function seedEligibleDiagnosis(f: Fixture, leadId: string): void {
  seedEligible(f, leadId);
  seedDiagnosis(f, leadId);
}

/** Eligible, with observations that confirm no issue on any axis: the diagnosis is valid but not a fit (no primary axis). */
function seedNotFit(f: Fixture, leadId: string): void {
  seedEligible(f, leadId);
  f.db
    .prepare('INSERT INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES (?, ?, ?, ?, ?, ?)')
    .run(`${leadId}:D1`, leadId, 'D1', '"yes"', 'https://maps.google.com/?cid=1', '2026-12-08');
}

function lead(state: LeadState, overrides: Partial<Lead> = {}): Lead {
  return {
    id: 'lead-1',
    workspaceId: 'ws-1',
    storeUrl: 'https://example.com/shop',
    repId: 'rep-1',
    state,
    lockUntil: null,
    nextDueOn: null,
    dormantCount: 0,
    ...overrides,
  };
}

function context(now: string, validUntil = '2026-12-31'): LeadTransitionContext {
  return { now, rules, draft: { diagnosisValidUntil: validUntil, invalidated: false } };
}

function expectCode(fn: () => unknown, code: string): void {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(LeadTransitionError);
  expect((caught as LeadTransitionError).code).toBe(code);
}

describe('phone or visit contact rules (4.6, 6.1)', () => {
  it('moves Candidate and Ready to Contacted, with the first follow-up due after firstMinDays', () => {
    for (const state of ['Candidate', 'Ready'] as const) {
      const result = transitionLead(
        lead(state),
        { type: 'phone_visit_contacted', contactedOn: '2026-12-10' },
        context('2026-12-10T10:00:00+09:00'),
      );
      expect(result.lead.state).toBe('Contacted');
      expect(result.lead.nextDueOn).toBe('2026-12-17');
    }
  });

  it('refuses any other state, a future date, an expired diagnosis and missing context', () => {
    expectCode(
      () =>
        transitionLead(lead('Engaged'), { type: 'phone_visit_contacted', contactedOn: '2026-12-10' }, context('2026-12-10T10:00:00+09:00')),
      'invalid_transition',
    );
    expectCode(
      () =>
        transitionLead(lead('Contacted'), { type: 'phone_visit_contacted', contactedOn: '2026-12-10' }, context('2026-12-10T10:00:00+09:00')),
      'invalid_transition',
    );
    expectCode(
      () =>
        transitionLead(lead('Candidate'), { type: 'phone_visit_contacted', contactedOn: '2026-12-11' }, context('2026-12-10T10:00:00+09:00')),
      'invalid_date',
    );
    expectCode(
      () =>
        transitionLead(
          lead('Candidate'),
          { type: 'phone_visit_contacted', contactedOn: '2026-12-10' },
          context('2026-12-10T10:00:00+09:00', '2026-12-09'),
        ),
      'diagnosis_expired',
    );
    expectCode(
      () =>
        transitionLead(lead('Candidate'), { type: 'phone_visit_contacted', contactedOn: '2026-12-10' }, {
          now: '2026-12-10T10:00:00+09:00',
          rules,
        }),
      'context_missing',
    );
  });
});

describe('phone or visit contact screens (4.6, 8)', () => {
  it('shows the brief and the talk points to the Rep on a Candidate lead, with a date-only contact form', async () => {
    const leadId = fx.seedLead({ state: 'Candidate' });
    seedEligibleDiagnosis(fx, leadId);
    const html = await (await getAs(fx, detailPath(leadId), REP_A)).text();
    expect(html).toContain(en['meeting.brief.heading']);
    expect(html).toContain('Hair salon');
    expect(html).toContain(en['meeting.talk.heading']);
    expect(html).toContain(en['meeting.talk.opening']);
    expect(html).toContain(en['leads.detail.channel.note.brief_not_message']);
    expect(html).toContain(`action="${path(leadId)}"`);
    const section = html.slice(html.indexOf('id="meeting-heading"'));
    expect(section).not.toMatch(/<textarea/);
    expect(section).not.toMatch(/<input[^>]*type="text"/);
    expect(section).toContain('type="date"');
  });

  it('shows the talk points on a Ready lead too', async () => {
    const leadId = fx.seedLead({ state: 'Ready' });
    seedEligibleDiagnosis(fx, leadId);
    const html = await (await getAs(fx, detailPath(leadId), REP_A)).text();
    expect(html).toContain(en['meeting.talk.heading']);
    expect(html).toContain(`action="${path(leadId)}"`);
  });

  it('shows no contact form on an ineligible Candidate, or one with no diagnosis or an expired one', async () => {
    const yes = fx.seedLead({ state: 'Candidate' });
    seedEligibleDiagnosis(fx, yes);
    fx.db.prepare("UPDATE observations SET value = '\"yes\"' WHERE id = ?").run(`${yes}:E1`);
    const none = fx.seedLead({ state: 'Candidate' });
    const expired = fx.seedLead({ state: 'Candidate' });
    seedEligibleDiagnosis(fx, expired);
    fx.db.prepare("UPDATE observations SET observed_on = '2026-10-01' WHERE lead_id = ?").run(expired);
    for (const leadId of [yes, none, expired]) {
      const html = await (await getAs(fx, detailPath(leadId), REP_A)).text();
      expect(html).not.toContain(`action="${path(leadId)}"`);
    }
  });

  it('shows no contact form when the diagnosis is not a fit, so there is no brief to use', async () => {
    const leadId = fx.seedLead({ state: 'Candidate' });
    seedNotFit(fx, leadId);
    const html = await (await getAs(fx, detailPath(leadId), REP_A)).text();
    expect(html).not.toContain(`action="${path(leadId)}"`);
  });

  it('shows no contact form to an Owner or after the first contact', async () => {
    const candidate = fx.seedLead({ state: 'Candidate' });
    seedEligibleDiagnosis(fx, candidate);
    const owner = await (await getAs(fx, detailPath(candidate), OWNER)).text();
    expect(owner).not.toContain(`action="${path(candidate)}"`);

    const engaged = fx.seedLead({ state: 'Engaged' });
    seedEligibleDiagnosis(fx, engaged);
    const rep = await (await getAs(fx, detailPath(engaged), REP_A)).text();
    expect(rep).not.toContain(`action="${path(engaged)}"`);
  });
});

describe('record a phone or visit contact', () => {
  it('moves the lead to Contacted and stores one contact event on the phone channel', async () => {
    const leadId = fx.seedLead({ state: 'Candidate' });
    seedEligibleDiagnosis(fx, leadId);
    const res = await postFormAs(fx, path(leadId), REP_A, { date: '2026-12-10' });
    expect(res.status).toBe(303);
    expect(leadRow(fx, leadId).state).toBe('Contacted');
    expect(rowsOf(fx, 'contact_events')).toMatchObject([
      { lead_id: leadId, kind: 'sent_initial', channel: 'phone_visit', occurred_on: '2026-12-10' },
    ]);
    expect(rowsOf(fx, 'drafts')).toHaveLength(0);
  });

  it('refuses a second contact, which is already recorded as Contacted', async () => {
    const leadId = fx.seedLead({ state: 'Candidate' });
    seedEligibleDiagnosis(fx, leadId);
    expect((await postFormAs(fx, path(leadId), REP_A, { date: '2026-12-10' })).status).toBe(303);
    expect((await postFormAs(fx, path(leadId), REP_A, { date: '2026-12-10' })).status).toBe(409);
    expect(rowsOf(fx, 'contact_events')).toHaveLength(1);
  });

  it('refuses a malformed or future date and writes nothing', async () => {
    const leadId = fx.seedLead({ state: 'Candidate' });
    seedEligibleDiagnosis(fx, leadId);
    expect((await postFormAs(fx, path(leadId), REP_A, { date: '2026-02-31' })).status).toBe(400);
    expect((await postFormAs(fx, path(leadId), REP_A, { date: '2026-12-11' })).status).toBe(400);
    expect((await postFormAs(fx, path(leadId), REP_A, {})).status).toBe(400);
    expect(leadRow(fx, leadId).state).toBe('Candidate');
    expect(rowsOf(fx, 'contact_events')).toHaveLength(0);
  });

  it('refuses a lead without a stored diagnosis, since there is no brief to use', async () => {
    const leadId = fx.seedLead({ state: 'Candidate' });
    expect((await postFormAs(fx, path(leadId), REP_A, { date: '2026-12-10' })).status).toBe(409);
    expect(leadRow(fx, leadId).state).toBe('Candidate');
  });

  it('refuses a lead whose diagnosis is not a fit (no primary axis), and writes nothing', async () => {
    const leadId = fx.seedLead({ state: 'Candidate' });
    seedNotFit(fx, leadId);
    expect((await postFormAs(fx, path(leadId), REP_A, { date: '2026-12-10' })).status).toBe(409);
    expect(leadRow(fx, leadId).state).toBe('Candidate');
    expect(rowsOf(fx, 'contact_events')).toHaveLength(0);
  });

  it('refuses a lead whose E1 is yes or unobserved, and writes nothing (4.6)', async () => {
    const withYes = fx.seedLead({ state: 'Candidate' });
    seedEligibleDiagnosis(fx, withYes);
    fx.db.prepare("UPDATE observations SET value = '\"yes\"' WHERE id = ?").run(`${withYes}:E1`);
    const unobserved = fx.seedLead({ state: 'Candidate' });
    seedEligibleDiagnosis(fx, unobserved);
    fx.db.prepare('DELETE FROM observations WHERE id = ?').run(`${unobserved}:E1`);
    for (const leadId of [withYes, unobserved]) {
      expect((await postFormAs(fx, path(leadId), REP_A, { date: '2026-12-10' })).status).toBe(409);
      expect(leadRow(fx, leadId).state).toBe('Candidate');
    }
    expect(rowsOf(fx, 'contact_events')).toHaveLength(0);
  });

  it('refuses a lead whose stored diagnosis is past validUntil (the oldest observation is over 30 days old), and writes nothing', async () => {
    const leadId = fx.seedLead({ state: 'Candidate' });
    seedEligibleDiagnosis(fx, leadId);
    fx.db.prepare("UPDATE observations SET observed_on = '2026-10-01' WHERE lead_id = ?").run(leadId);
    expect((await postFormAs(fx, path(leadId), REP_A, { date: '2026-12-10' })).status).toBe(409);
    expect(leadRow(fx, leadId).state).toBe('Candidate');
    expect(rowsOf(fx, 'contact_events')).toHaveLength(0);
  });

  it('guards origin, role and ownership', async () => {
    const leadId = fx.seedLead({ state: 'Candidate', repSub: REP_B });
    seedEligibleDiagnosis(fx, leadId);
    const form = { date: '2026-12-10' };
    expect((await postFormAs(fx, path(leadId), REP_B, form, null)).status).toBe(403);
    expect((await postFormAs(fx, path(leadId), REP_A, form)).status).toBe(404);
    expect((await postFormAs(fx, path(leadId), OUTSIDER, form)).status).toBe(404);
    expect((await postFormAs(fx, path(leadId), OWNER, form)).status).toBe(403);
    expect(leadRow(fx, leadId).state).toBe('Candidate');
    expect(rowsOf(fx, 'contact_events')).toHaveLength(0);
  });
});
