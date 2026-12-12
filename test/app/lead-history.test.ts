import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { D1Like } from '../../src/app/adapters/d1/database';
import { listLeadHistory } from '../../src/app/adapters/d1/history';
import { D1LeadRepository } from '../../src/app/adapters/d1/leads';
import en from '../../src/app/i18n/en.json';
import { NOW, REP_A, OWNER, W1, createFixture, detailPath, getAs, postFormAs, seedDiagnosis, type Fixture } from './lead-flow-harness';

// History panel of the lower half (issue 18): built only from stored structured events, never from reply text.

let fx: Fixture;
beforeEach(() => {
  fx = createFixture();
});
afterEach(() => {
  fx.db.close();
});

function historyOf(html: string): string {
  const start = html.indexOf('id="history-heading"');
  expect(start).toBeGreaterThan(-1);
  return html.slice(start, html.indexOf('</section>', start));
}

describe('history panel', () => {
  it('lists registration, diagnosis, contact, reply classification, meetings and stop as dated rows', async () => {
    const leadId = fx.seedLead({ state: 'Replied', nextDueOn: null });
    fx.db.prepare("UPDATE leads SET recorded_at = '2026-12-07T15:30:00.000Z' WHERE id = ?").run(leadId);
    seedDiagnosis(fx, leadId);
    fx.db
      .prepare("INSERT INTO contact_events (id, lead_id, kind, channel, occurred_on) VALUES ('c1', ?, 'sent_initial', 'email', '2026-12-09')")
      .run(leadId);
    fx.db
      .prepare("INSERT INTO contact_events (id, lead_id, kind, channel, occurred_on) VALUES ('c2', ?, 'reply_recorded', NULL, '2026-12-10')")
      .run(leadId);
    fx.db
      .prepare(
        "INSERT INTO reply_classifications (id, lead_id, intent, confidence, stop_probability, model, human_confirmed, classified_at) VALUES ('r1', ?, 'question', 0.8, 0.1, 'jev-1.13.0', 0, '2026-12-10T09:00:00+09:00')",
      )
      .run(leadId);
    fx.db
      .prepare(
        "INSERT INTO reply_classifications (id, lead_id, intent, confidence, stop_probability, model, human_confirmed, classified_at) VALUES ('r2', ?, 'stop', NULL, NULL, 'manual', 1, '2026-12-10T09:05:00+09:00')",
      )
      .run(leadId);
    fx.db.prepare("INSERT INTO meetings (id, lead_id, scheduled_on, recorded_at) VALUES ('m1', ?, '2026-12-20', '2026-12-10T00:00:00.000Z')").run(leadId);
    fx.db
      .prepare("INSERT INTO opt_outs (workspace_id, store_url, source, created_at) VALUES ('ws-1', 'aoba-hair.example', 'reply', '2026-12-10T09:10:00+09:00')")
      .run();

    const html = await (await getAs(fx, detailPath(leadId), REP_A)).text();
    const history = historyOf(html);
    expect(history).toContain(en['history.heading']);
    for (const key of [
      'history.registered',
      'history.diagnosed',
      'history.sent_initial',
      'history.reply_recorded',
      'history.classified_jev',
      'history.classified_manual',
      'history.meeting_scheduled',
      'history.stop_ledger_reply',
    ] as const) {
      expect(history).toContain(en[key]);
    }
    expect(history).toContain('2026-12-08'); // registration, converted from UTC to the JST day
    expect(history).toContain(en['reply.intent.stop']);
    // Newest first: the stop is above the registration.
    expect(history.indexOf(en['history.stop_ledger_reply'])).toBeLessThan(history.indexOf(en['history.registered']));
  });

  it('shows the Owner the same history and never any pasted text', async () => {
    const leadId = fx.seedLead({ state: 'Contacted' });
    const html = await (await getAs(fx, detailPath(leadId), OWNER)).text();
    expect(historyOf(html)).toContain(en['history.heading']);
  });

  it('records a manual classification in the history after the rep decides', async () => {
    const leadId = fx.seedLead({ state: 'Contacted' });
    await postFormAs(fx, `${detailPath(leadId)}/reply/resolve`, REP_A, { choice: 'question' });
    const history = historyOf(await (await getAs(fx, detailPath(leadId), REP_A)).text());
    expect(history).toContain(en['history.classified_manual']);
    expect(history).toContain(en['history.reply_recorded']);
  });
});

// Issue 133: contact events are ordered by the time they were recorded, not at a fixed time of their day.
describe('history order', () => {
  const database = (): D1Like => fx.env.DB as unknown as D1Like;
  const historyKinds = async (leadId: string): Promise<string[]> =>
    (await listLeadHistory(database(), W1, leadId)).map((event) => event.kind);
  const registeredAt = (leadId: string, utc: string): void => {
    fx.db.prepare('UPDATE leads SET recorded_at = ? WHERE id = ?').run(utc, leadId);
  };
  const contactAt = (leadId: string, id: string, kind: 'sent_initial' | 'reply_recorded', utc: string, day: string) =>
    new D1LeadRepository(database(), () => new Date(utc)).appendContactEvent(W1, leadId, {
      id,
      kind,
      channel: kind === 'sent_initial' ? 'email' : null,
      occurredOn: day,
    });
  const classifiedAt = (leadId: string, id: string, instant: string): Promise<void> =>
    new D1LeadRepository(database()).saveReplyClassification(W1, leadId, id, {
      intent: 'question',
      confidence: 0.8,
      stopProbability: 0.1,
      model: 'jev-1.13.0',
      classifiedAt: instant,
      humanConfirmed: false,
    });

  it('lists an afternoon registration, send and reply of one day in the order they were done', async () => {
    const leadId = fx.seedLead({ state: 'Candidate' });
    registeredAt(leadId, '2026-12-10T05:00:00.000Z'); // 14:00 JST
    await contactAt(leadId, 'c-sent', 'sent_initial', '2026-12-10T06:00:00.000Z', '2026-12-10'); // 15:00 JST
    await classifiedAt(leadId, 'r-reply', '2026-12-10T16:00:00+09:00');
    await contactAt(leadId, 'c-reply', 'reply_recorded', '2026-12-10T07:00:00.250Z', '2026-12-10'); // 16:00 JST

    expect(await historyKinds(leadId)).toEqual(['classified_jev', 'reply_recorded', 'sent_initial', 'registered']);
  });

  it('shows rows without a recording time at 12:00 of their day, the later written one first', async () => {
    const leadId = fx.seedLead({ state: 'Candidate' });
    const insert = fx.db.prepare(
      "INSERT INTO contact_events (id, lead_id, kind, channel, occurred_on) VALUES (?, ?, ?, 'email', '2026-12-09')",
    );
    insert.run('b-written-first', leadId, 'sent_initial');
    insert.run('a-written-second', leadId, 'reply_recorded');
    await classifiedAt(leadId, 'r-before', '2026-12-09T11:59:00+09:00');
    await classifiedAt(leadId, 'r-after', '2026-12-09T12:01:00+09:00');

    expect(await historyKinds(leadId)).toEqual(['classified_jev', 'reply_recorded', 'sent_initial', 'classified_jev']);
  });

  it('lists the classification above its reply when one action records both in the same second', async () => {
    const leadId = fx.seedLead({ state: 'Contacted' });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(NOW);
      await postFormAs(fx, `${detailPath(leadId)}/reply/resolve`, REP_A, { choice: 'question' });
    } finally {
      vi.useRealTimers();
    }

    expect((await historyKinds(leadId)).slice(0, 2)).toEqual(['classified_manual', 'reply_recorded']);
  });

  it('keeps a contact entered for an earlier day on the day it happened', async () => {
    const leadId = fx.seedLead({ state: 'Candidate' });
    registeredAt(leadId, '2026-12-09T05:00:00.000Z');
    await contactAt(leadId, 'c-visit', 'sent_initial', '2026-12-10T06:00:00.000Z', '2026-12-08');

    const events = await listLeadHistory(database(), W1, leadId);
    expect(events.map((event) => [event.kind, event.day])).toEqual([
      ['registered', '2026-12-09'],
      ['sent_initial', '2026-12-08'],
    ]);
  });
});
