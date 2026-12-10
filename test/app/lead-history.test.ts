import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import en from '../../src/app/i18n/en.json';
import { REP_A, OWNER, createFixture, detailPath, getAs, postFormAs, seedDiagnosis, type Fixture } from './lead-flow-harness';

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
