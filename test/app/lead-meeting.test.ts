import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import en from '../../src/app/i18n/en.json';
import {
  OWNER,
  REP_A,
  REP_B,
  OUTSIDER,
  createFixture,
  detailPath,
  getAs,
  leadRow,
  postFormAs,
  rowsOf,
  seedDiagnosis,
  type Fixture,
} from './lead-flow-harness';

// Requirements 6.1, 6.2, 8, 11.5 (issue 18): first-meeting brief and selection-only meeting records.

let fx: Fixture;
beforeEach(() => {
  fx = createFixture();
});
afterEach(() => {
  fx.db.close();
});

const path = (leadId: string, action: string): string => `${detailPath(leadId)}/meeting/${action}`;

describe('meeting brief (F8, requirements 8)', () => {
  it('shows the store, the primary axis, its evidence, the check items and the other axes', async () => {
    const leadId = fx.seedLead({ state: 'Engaged' });
    seedDiagnosis(fx, leadId);
    const html = await (await getAs(fx, detailPath(leadId), REP_A)).text();
    expect(html).toContain(en['meeting.brief.heading']);
    expect(html).toContain('Hair salon');
    expect(html).toContain('Setagaya');
    expect(html).toContain('Discovery');
    expect(html).toContain(en['meeting.check.decision_maker']);
    expect(html).toContain(en['meeting.check.owner_sees_issue']);
    // Evidence: D2 value 6 with its observation date; D1 "no" is shown as the localized answer.
    expect(html).toContain('2026-12-08');
    expect(html).toContain(en['meeting.brief.serviceable']);
  });

  it('says so when no diagnosis exists, with nothing made up', async () => {
    const leadId = fx.seedLead({ state: 'Engaged', diagnosed: false });
    const html = await (await getAs(fx, detailPath(leadId), REP_A)).text();
    expect(html).toContain(en['meeting.brief.unavailable']);
  });

  it('has no free-text field in the meeting section', async () => {
    const leadId = fx.seedLead({ state: 'MeetingDone' });
    seedDiagnosis(fx, leadId);
    const html = await (await getAs(fx, detailPath(leadId), REP_A)).text();
    const start = html.indexOf('id="meeting-heading"');
    const section = html.slice(start);
    expect(section).not.toMatch(/<textarea/);
    expect(section).not.toMatch(/<input[^>]*type="text"/);
    expect(section).toContain('type="date"');
    expect(section).not.toMatch(/\sstyle=/);
  });

  it('an Owner sees the brief but no forms', async () => {
    const leadId = fx.seedLead({ state: 'Engaged' });
    seedDiagnosis(fx, leadId);
    const html = await (await getAs(fx, detailPath(leadId), OWNER)).text();
    expect(html).toContain(en['meeting.brief.heading']);
    expect(html).not.toContain(`action="${path(leadId, 'schedule')}"`);
  });
});

describe('set the meeting date', () => {
  it('moves Engaged to MeetingSet and stores the date', async () => {
    const leadId = fx.seedLead({ state: 'Engaged', nextDueOn: null });
    const res = await postFormAs(fx, path(leadId, 'schedule'), REP_A, { date: '2026-12-15' });
    expect(res.status).toBe(303);
    expect(leadRow(fx, leadId).state).toBe('MeetingSet');
    expect(rowsOf(fx, 'meetings')).toMatchObject([{ lead_id: leadId, scheduled_on: '2026-12-15', outcome: null }]);
  });

  it('refuses a past date, a malformed date and a wrong state', async () => {
    const leadId = fx.seedLead({ state: 'Engaged', nextDueOn: null });
    expect((await postFormAs(fx, path(leadId, 'schedule'), REP_A, { date: '2026-12-09' })).status).toBe(400);
    expect((await postFormAs(fx, path(leadId, 'schedule'), REP_A, { date: '2026-02-31' })).status).toBe(400);
    expect((await postFormAs(fx, path(leadId, 'schedule'), REP_A, { date: 'tomorrow' })).status).toBe(400);
    expect((await postFormAs(fx, path(leadId, 'schedule'), REP_A, {})).status).toBe(400);
    expect(leadRow(fx, leadId).state).toBe('Engaged');
    const contacted = fx.seedLead({ state: 'Contacted' });
    expect((await postFormAs(fx, path(contacted, 'schedule'), REP_A, { date: '2026-12-15' })).status).toBe(409);
    expect(rowsOf(fx, 'meetings')).toHaveLength(0);
  });

  it('refuses a second meeting while one is still open for the lead and keeps the first', async () => {
    const leadId = fx.seedLead({ state: 'Engaged', nextDueOn: null });
    fx.db.prepare("INSERT INTO meetings (id, lead_id, scheduled_on) VALUES ('m-open', ?, '2026-12-15')").run(leadId);
    const res = await postFormAs(fx, path(leadId, 'schedule'), REP_A, { date: '2026-12-18' });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain(en['status.conflict.title']);
    expect(rowsOf(fx, 'meetings')).toHaveLength(1);
    expect(leadRow(fx, leadId).state).toBe('Engaged');
  });

  it('guards origin, role and ownership', async () => {
    const leadId = fx.seedLead({ state: 'Engaged', repSub: REP_B });
    const form = { date: '2026-12-15' };
    expect((await postFormAs(fx, path(leadId, 'schedule'), REP_B, form, null)).status).toBe(403);
    expect((await postFormAs(fx, path(leadId, 'schedule'), REP_A, form)).status).toBe(404);
    expect((await postFormAs(fx, path(leadId, 'schedule'), OUTSIDER, form)).status).toBe(404);
    expect((await postFormAs(fx, path(leadId, 'schedule'), OWNER, form)).status).toBe(403);
    expect(leadRow(fx, leadId).state).toBe('Engaged');
  });
});

describe('record the meeting held and its outcome', () => {
  it('held moves MeetingSet to MeetingDone and only from MeetingSet', async () => {
    const leadId = fx.seedLead({ state: 'MeetingSet', nextDueOn: null });
    fx.db.prepare("INSERT INTO meetings (id, lead_id, scheduled_on) VALUES ('m1', ?, '2026-12-15')").run(leadId);
    expect((await postFormAs(fx, path(leadId, 'held'), REP_A, {})).status).toBe(303);
    expect(leadRow(fx, leadId).state).toBe('MeetingDone');
    expect((await postFormAs(fx, path(leadId, 'held'), REP_A, {})).status).toBe(409);
  });

  function meetingDone(): string {
    const leadId = fx.seedLead({ state: 'MeetingDone', nextDueOn: null });
    fx.db.prepare("INSERT INTO meetings (id, lead_id, scheduled_on) VALUES ('m1', ?, '2026-12-09')").run(leadId);
    return leadId;
  }

  it('won ends in Won and stores the outcome', async () => {
    const leadId = meetingDone();
    expect((await postFormAs(fx, path(leadId, 'outcome'), REP_A, { result: 'won' })).status).toBe(303);
    expect(leadRow(fx, leadId).state).toBe('Won');
    expect(rowsOf(fx, 'meetings')).toMatchObject([{ outcome: 'won', lost_reason: null }]);
  });

  it('lost needs one reason from the list and ends in Lost', async () => {
    const leadId = meetingDone();
    expect((await postFormAs(fx, path(leadId, 'outcome'), REP_A, { result: 'lost' })).status).toBe(400);
    expect((await postFormAs(fx, path(leadId, 'outcome'), REP_A, { result: 'lost', reason: 'free text' })).status).toBe(
      400,
    );
    expect(leadRow(fx, leadId).state).toBe('MeetingDone');
    expect((await postFormAs(fx, path(leadId, 'outcome'), REP_A, { result: 'lost', reason: 'budget' })).status).toBe(
      303,
    );
    expect(leadRow(fx, leadId).state).toBe('Lost');
    expect(rowsOf(fx, 'meetings')).toMatchObject([{ outcome: 'lost', lost_reason: 'budget' }]);
  });

  it('continue needs a next date, returns to MeetingSet and opens the next meeting', async () => {
    const leadId = meetingDone();
    expect((await postFormAs(fx, path(leadId, 'outcome'), REP_A, { result: 'continued' })).status).toBe(400);
    expect(
      (await postFormAs(fx, path(leadId, 'outcome'), REP_A, { result: 'continued', nextOn: '2026-12-01' })).status,
    ).toBe(400);
    expect(
      (await postFormAs(fx, path(leadId, 'outcome'), REP_A, { result: 'continued', nextOn: '2026-12-20' })).status,
    ).toBe(303);
    expect(leadRow(fx, leadId)).toMatchObject({ state: 'MeetingSet', next_due_on: '2026-12-20' });
    const meetings = rowsOf(fx, 'meetings');
    expect(meetings).toHaveLength(2);
    expect(meetings.find((m) => m.id === 'm1')).toMatchObject({ outcome: 'continued', next_on: '2026-12-20' });
    expect(meetings.find((m) => m.id !== 'm1')).toMatchObject({ scheduled_on: '2026-12-20', outcome: null });
  });

  it('an unknown result and a wrong state are refused', async () => {
    const leadId = meetingDone();
    expect((await postFormAs(fx, path(leadId, 'outcome'), REP_A, { result: 'maybe' })).status).toBe(400);
    const engaged = fx.seedLead({ state: 'Engaged' });
    expect((await postFormAs(fx, path(engaged, 'outcome'), REP_A, { result: 'won' })).status).toBe(409);
  });

  it('the page lists the recorded meetings', async () => {
    const leadId = meetingDone();
    await postFormAs(fx, path(leadId, 'outcome'), REP_A, { result: 'lost', reason: 'timing' });
    const html = await (await getAs(fx, detailPath(leadId), REP_A)).text();
    expect(html).toContain(en['meeting.lostReason.timing']);
    expect(html).toContain('2026-12-09');
  });
});
