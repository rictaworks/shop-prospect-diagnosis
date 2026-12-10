import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JevReplyClassifier } from '../../src/app/adapters/jev';
import type { ReplyClassifier } from '../../src/core/ports';
import { REP_A, createFixture, detailPath, postFormAs, postJsonAs, type Fixture } from './lead-flow-harness';

// Requirements 11.6 (measurement): a reply is recorded as 'replied' with the contact channel and the primary axis,
// and each classification that settles is recorded as 'reply_reviewed' with humanConfirmed true or false.

const REPLY_TEXT = 'ZZ-MEASUREMENT-REPLY-MARKER';

let fx: Fixture;
beforeEach(() => {
  fx = createFixture();
});
afterEach(() => {
  fx.db.close();
});

function jevAnswer(intent: string, confidence: number, stopProbability: number): Response {
  return new Response(
    JSON.stringify({
      model: 'jev-1.13.0',
      answers: {
        intent: { type: 'choice', choice: intent, confidence },
        stop_request: { type: 'noul', noul: stopProbability },
      },
    }),
    { status: 200 },
  );
}

function classifierAnswering(intent: string, confidence: number, stopProbability: number): ReplyClassifier {
  return new JevReplyClassifier({
    fetch: (() => Promise.resolve(jevAnswer(intent, confidence, stopProbability))) as unknown as typeof fetch,
    timeoutMs: 1000,
  });
}

function classify(leadId: string, intent: string, confidence: number, stop: number) {
  return postJsonAs(
    fx,
    `${detailPath(leadId)}/reply/classify`,
    REP_A,
    { replyText: REPLY_TEXT },
    { classifier: classifierAnswering(intent, confidence, stop), key: 'jev-key-123' },
  );
}

function metrics(leadId: string): { name: string; payload: string }[] {
  return fx.db.prepare('SELECT name, payload FROM metric_events WHERE lead_id = ? ORDER BY rowid').all(leadId) as {
    name: string;
    payload: string;
  }[];
}

describe('reply measurement (requirements 11.6)', () => {
  it('a reply settled by the system records replied with the last contact channel and the primary axis, and reply_reviewed false', async () => {
    const leadId = fx.seedLead({ state: 'Contacted', nextDueOn: '2026-12-14' });
    const res = await classify(leadId, 'interested', 0.8, 0.02);
    expect(await res.json()).toMatchObject({ action: 'mark_engaged' });
    expect(metrics(leadId)).toEqual([
      { name: 'replied', payload: '{"channel":"email","primaryAxis":"discovery"}' },
      { name: 'reply_reviewed', payload: '{"humanConfirmed":false}' },
    ]);
  });

  it('a reply that waits for the rep records replied only, and reply_reviewed true once the rep answers', async () => {
    const leadId = fx.seedLead({ state: 'Contacted', nextDueOn: '2026-12-14' });
    await classify(leadId, 'other', 0.95, 0.01);
    expect(metrics(leadId).map((m) => m.name)).toEqual(['replied']);
    const res = await postFormAs(fx, `${detailPath(leadId)}/reply/resolve`, REP_A, { choice: 'question' });
    expect(res.status).toBe(303);
    expect(metrics(leadId)).toEqual([
      { name: 'replied', payload: '{"channel":"email","primaryAxis":"discovery"}' },
      { name: 'reply_reviewed', payload: '{"humanConfirmed":true}' },
    ]);
  });

  it('an auto reply records reply_reviewed false and no replied', async () => {
    const leadId = fx.seedLead({ state: 'Contacted', nextDueOn: '2026-12-14' });
    await classify(leadId, 'auto_reply', 0.9, 0);
    expect(metrics(leadId)).toEqual([{ name: 'reply_reviewed', payload: '{"humanConfirmed":false}' }]);
  });

  it('a second reply on a Replied lead records no second replied event', async () => {
    const leadId = fx.seedLead({ state: 'Contacted', nextDueOn: '2026-12-14' });
    await classify(leadId, 'other', 0.95, 0.01);
    await classify(leadId, 'other', 0.95, 0.01);
    expect(metrics(leadId).filter((m) => m.name === 'replied')).toHaveLength(1);
  });
});
