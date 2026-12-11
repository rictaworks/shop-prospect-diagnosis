import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../src/app/i18n/en.json';
import { JevReplyClassifier } from '../../src/app/adapters/jev';
import { BYOK_CLIENT_SCRIPT } from '../../src/app/static/byok-client';
import { BYOK_STORAGE_KEYS } from '../../src/app/byok/keys';
import type { ReplyClassifier } from '../../src/core/ports';
import {
  OWNER,
  REP_A,
  REP_B,
  OUTSIDER,
  W1,
  createFixture,
  detailPath,
  getAs,
  leadRow,
  postFormAs,
  postJsonAs,
  rowsOf,
  wholeDatabaseText,
  type Fixture,
} from './lead-flow-harness';

// Requirements 6.2, 6.3, 7, 14.2 (issue 18): reply classification, stop flow and manual choice.
// The reply text is a marker string, so every test can prove it was never stored, logged or echoed.

const SECRET_REPLY = 'ZZ-REPLY-MARKER-zz please call me tomorrow';

let fx: Fixture;
beforeEach(() => {
  fx = createFixture();
});
afterEach(() => {
  fx.db.close();
  vi.restoreAllMocks();
});

function jevAnswer(intent: string, confidence: number, noul: number): Response {
  return new Response(
    JSON.stringify({
      model: 'jev-1.13.0',
      answers: { intent: { type: 'choice', choice: intent, confidence }, stop_request: { type: 'noul', noul } },
    }),
    { status: 200 },
  );
}

function classifierReturning(response: () => Response): { classifier: ReplyClassifier; calls: Request[] | unknown[] } {
  const calls: unknown[] = [];
  const classifier = new JevReplyClassifier({
    fetch: ((url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(response());
    }) as unknown as typeof fetch,
    timeoutMs: 1000,
  });
  return { classifier, calls };
}

const classifyPath = (leadId: string): string => `${detailPath(leadId)}/reply/classify`;
const resolvePath = (leadId: string): string => `${detailPath(leadId)}/reply/resolve`;
const stopPath = (leadId: string): string => `${detailPath(leadId)}/stop`;

/** Contact history kinds of one lead, reply entries only (the seeded first message is not a reply). */
function replyEvents(leadId: string): string[] {
  return rowsOf(fx, 'contact_events')
    .filter((r) => r.lead_id === leadId && String(r.kind).startsWith('reply'))
    .map((r) => String(r.kind));
}

async function classify(
  leadId: string,
  sub: string,
  response: () => Response,
  body: unknown = { replyText: SECRET_REPLY },
  key: string | null = 'jev-key-123',
): Promise<Response> {
  const { classifier } = classifierReturning(response);
  return postJsonAs(fx, classifyPath(leadId), sub, body, { classifier, key });
}

describe('classification: the reply text is used for the Jev call only (requirements 7, 11.4)', () => {
  it('sends the text and the header key to Jev, and stores nothing but the classification fields', async () => {
    const leadId = fx.seedLead({ state: 'Contacted' });
    const { classifier, calls } = classifierReturning(() => jevAnswer('question', 0.82, 0.04));
    const res = await postJsonAs(
      fx,
      classifyPath(leadId),
      REP_A,
      { replyText: SECRET_REPLY },
      {
        classifier,
        key: 'jev-key-123',
      },
    );
    expect(res.status).toBe(200);
    const sent = calls[0] as { init: { body: string; headers: Record<string, string> } };
    expect(sent.init.body).toContain('ZZ-REPLY-MARKER-zz');
    expect(sent.init.headers.Authorization).toBe('Bearer jev-key-123');

    const body = await res.text();
    expect(body).not.toContain('ZZ-REPLY-MARKER');
    expect(body).not.toContain('jev-key-123');
    expect(wholeDatabaseText(fx)).not.toContain('ZZ-REPLY-MARKER');
    expect(wholeDatabaseText(fx)).not.toContain('jev-key-123');

    const rows = rowsOf(fx, 'reply_classifications');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      lead_id: leadId,
      intent: 'question',
      confidence: 0.82,
      stop_probability: 0.04,
      model: 'jev-1.13.0',
      human_confirmed: 0,
    });
    expect(String(rows[0]?.classified_at)).toMatch(/^2026-12-10T09:00:00\+09:00$/);
  });

  it('never writes the reply text or the key to the log', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => void lines.push(String(line)));
    vi.spyOn(console, 'error').mockImplementation((line: unknown) => void lines.push(String(line)));
    const leadId = fx.seedLead();
    await classify(leadId, REP_A, () => jevAnswer('question', 0.9, 0.01));
    await classify(leadId, REP_A, () => new Response('{}', { status: 401 }));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toContain('ZZ-REPLY-MARKER');
    expect(lines.join('\n')).not.toContain('jev-key-123');
  });

  it('rejects an empty text and a text over the configured cap without calling Jev', async () => {
    const leadId = fx.seedLead();
    const unused: ReplyClassifier = { classify: () => Promise.reject(new Error('must not be called')) };
    const empty = await postJsonAs(fx, classifyPath(leadId), REP_A, { replyText: '   ' }, { classifier: unused });
    expect(empty.status).toBe(400);
    const tooLong = await postJsonAs(
      fx,
      classifyPath(leadId),
      REP_A,
      { replyText: 'a'.repeat(20000) },
      { classifier: unused },
    );
    expect(tooLong.status).toBe(400);
    expect((await tooLong.json()) as { status: string }).toMatchObject({ status: 'too_long' });
    expect(leadRow(fx, leadId).state).toBe('Contacted');
  });
});

describe('branch table (requirements 7)', () => {
  it('stop probability at the threshold halts follow-ups and waits for the rep (state Replied)', async () => {
    const leadId = fx.seedLead({ state: 'FollowedUp1', nextDueOn: '2026-12-20' });
    const res = await classify(leadId, REP_A, () => jevAnswer('interested', 0.95, 0.3));
    expect(await res.json()).toMatchObject({ status: 'ok', action: 'halt_followups_confirm_stop' });
    expect(leadRow(fx, leadId)).toEqual({ state: 'Replied', next_due_on: null });
    expect(replyEvents(leadId)).toEqual(['reply_recorded']);
    expect(rowsOf(fx, 'opt_outs')).toHaveLength(0);
  });

  it('intent stop also halts and waits', async () => {
    const leadId = fx.seedLead();
    const res = await classify(leadId, REP_A, () => jevAnswer('stop', 0.9, 0.1));
    expect(await res.json()).toMatchObject({ action: 'halt_followups_confirm_stop' });
    expect(leadRow(fx, leadId).state).toBe('Replied');
  });

  it('low confidence stays Replied and asks the rep to classify', async () => {
    const leadId = fx.seedLead();
    const res = await classify(leadId, REP_A, () => jevAnswer('interested', 0.69, 0.01));
    expect(await res.json()).toMatchObject({ action: 'classify_manually' });
    expect(leadRow(fx, leadId).state).toBe('Replied');
  });

  it('other asks the rep to classify', async () => {
    const leadId = fx.seedLead();
    const res = await classify(leadId, REP_A, () => jevAnswer('other', 0.95, 0.01));
    expect(await res.json()).toMatchObject({ action: 'classify_manually' });
    expect(leadRow(fx, leadId).state).toBe('Replied');
  });

  it('decline waits for the rep (Replied, not yet Declined, ledger untouched)', async () => {
    const leadId = fx.seedLead();
    const res = await classify(leadId, REP_A, () => jevAnswer('decline', 0.9, 0.05));
    expect(await res.json()).toMatchObject({ action: 'confirm_decline' });
    expect(leadRow(fx, leadId).state).toBe('Replied');
    expect(rowsOf(fx, 'opt_outs')).toHaveLength(0);
  });

  it('interested, question and considering move to Engaged and cancel the follow-up', async () => {
    for (const intent of ['interested', 'question', 'considering']) {
      const leadId = fx.seedLead({ state: 'Contacted', nextDueOn: '2026-12-14' });
      const res = await classify(leadId, REP_A, () => jevAnswer(intent, 0.8, 0.02));
      expect(await res.json()).toMatchObject({ action: 'mark_engaged' });
      expect(leadRow(fx, leadId)).toEqual({ state: 'Engaged', next_due_on: null });
    }
  });

  it('auto_reply keeps the state and the follow-up schedule and records no reply', async () => {
    const leadId = fx.seedLead({ state: 'Contacted', nextDueOn: '2026-12-14' });
    const res = await classify(leadId, REP_A, () => jevAnswer('auto_reply', 0.9, 0.0));
    expect(await res.json()).toMatchObject({ action: 'keep_followups' });
    expect(leadRow(fx, leadId)).toEqual({ state: 'Contacted', next_due_on: '2026-12-14' });
    expect(replyEvents(leadId)).toHaveLength(0);
    expect(rowsOf(fx, 'reply_classifications')).toHaveLength(1);
  });
});

describe('Jev errors stop on screen, with no other classifier (requirements 7, 11.3)', () => {
  it('a missing key is reported as key_missing and nothing is stored', async () => {
    const leadId = fx.seedLead();
    const fetchSpy = vi.fn();
    const classifier = new JevReplyClassifier({ fetch: fetchSpy as unknown as typeof fetch, timeoutMs: 1000 });
    const res = await postJsonAs(
      fx,
      classifyPath(leadId),
      REP_A,
      { replyText: SECRET_REPLY },
      { classifier, key: null },
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ status: 'error', reason: 'key_missing' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(leadRow(fx, leadId).state).toBe('Contacted');
    expect(rowsOf(fx, 'reply_classifications')).toHaveLength(0);
  });

  it('auth and quota failures are explicit and leave the lead unchanged', async () => {
    const leadId = fx.seedLead();
    const auth = await classify(leadId, REP_A, () => new Response('{}', { status: 401 }));
    expect(auth.status).toBe(401);
    expect(await auth.json()).toEqual({ status: 'error', reason: 'auth_failed' });
    const quota = await classify(leadId, REP_A, () => new Response('{}', { status: 429 }));
    expect(quota.status).toBe(429);
    expect(await quota.json()).toEqual({ status: 'error', reason: 'quota_exceeded' });
    expect(leadRow(fx, leadId).state).toBe('Contacted');
    expect(rowsOf(fx, 'reply_classifications')).toHaveLength(0);
  });
});

describe('guards: same origin, role, workspace, state', () => {
  it('refuses a POST without the same-origin header', async () => {
    const leadId = fx.seedLead();
    const { classifier } = classifierReturning(() => jevAnswer('question', 0.9, 0));
    const res = await postJsonAs(fx, classifyPath(leadId), REP_A, { replyText: 'x' }, { classifier, origin: null });
    expect(res.status).toBe(403);
    expect(leadRow(fx, leadId).state).toBe('Contacted');
  });

  it('a Rep cannot act on another rep lead; a non-member sees 404; an Owner is read-only (403)', async () => {
    const leadId = fx.seedLead({ repSub: REP_B });
    expect((await classify(leadId, REP_A, () => jevAnswer('question', 0.9, 0))).status).toBe(404);
    expect((await classify(leadId, OUTSIDER, () => jevAnswer('question', 0.9, 0))).status).toBe(404);
    expect((await classify(leadId, OWNER, () => jevAnswer('question', 0.9, 0))).status).toBe(403);
    expect((await postFormAs(fx, resolvePath(leadId), REP_A, { choice: 'interested' })).status).toBe(404);
    expect((await postFormAs(fx, resolvePath(leadId), OWNER, { choice: 'interested' })).status).toBe(403);
    expect((await postFormAs(fx, stopPath(leadId), OWNER, { confirm: 'yes' })).status).toBe(403);
    expect(leadRow(fx, leadId).state).toBe('Contacted');
  });

  it('production without SITE_BASE_URL: the JSON classify endpoint still answers in JSON (it renders no page link)', async () => {
    const leadId = fx.seedLead();
    delete fx.env.SITE_BASE_URL;
    const res = await classify(leadId, REP_A, () => jevAnswer('question', 0.9, 0));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    const refused = await classify(leadId, OWNER, () => jevAnswer('question', 0.9, 0));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ status: 'forbidden' });
  });

  it('a lead that has not been contacted cannot be classified (409)', async () => {
    const leadId = fx.seedLead({ state: 'Ready' });
    expect((await classify(leadId, REP_A, () => jevAnswer('question', 0.9, 0))).status).toBe(409);
    expect((await postFormAs(fx, resolvePath(leadId), REP_A, { choice: 'interested' })).status).toBe(409);
  });
});

describe('human choice: never defaulted (requirements 7)', () => {
  it('an absent or unknown choice is refused and changes nothing', async () => {
    const leadId = fx.seedLead({ state: 'Replied', nextDueOn: null });
    expect((await postFormAs(fx, resolvePath(leadId), REP_A, {})).status).toBe(400);
    expect((await postFormAs(fx, resolvePath(leadId), REP_A, { choice: 'whatever' })).status).toBe(400);
    expect(leadRow(fx, leadId).state).toBe('Replied');
  });

  it('confirming a stop writes Stopped, the stop ledger and marks the classification as human confirmed', async () => {
    const leadId = fx.seedLead();
    await classify(leadId, REP_A, () => jevAnswer('stop', 0.9, 0.9));
    const res = await postFormAs(fx, resolvePath(leadId), REP_A, { choice: 'stop' });
    expect(res.status).toBe(303);
    expect(leadRow(fx, leadId)).toEqual({ state: 'Stopped', next_due_on: null });
    expect(rowsOf(fx, 'opt_outs')).toMatchObject([
      { workspace_id: W1, store_url: 'aoba-hair.example', source: 'reply' },
    ]);
    expect(rowsOf(fx, 'reply_classifications')).toMatchObject([{ human_confirmed: 1 }]);
  });

  it('a stop probability that the rep says is not a stop keeps Replied; the rep handles the reply', async () => {
    const leadId = fx.seedLead();
    await classify(leadId, REP_A, () => jevAnswer('question', 0.9, 0.5));
    const res = await postFormAs(fx, resolvePath(leadId), REP_A, { choice: 'handle_myself' });
    expect(res.status).toBe(303);
    expect(leadRow(fx, leadId).state).toBe('Replied');
    expect(rowsOf(fx, 'opt_outs')).toHaveLength(0);
    // The rep's own decision ("other": not a stop request) is stored as a confirmed manual row; Jev's row stays as it was.
    expect(rowsOf(fx, 'reply_classifications')).toMatchObject([
      { model: 'jev-1.13.0', intent: 'question', human_confirmed: 0 },
      { model: 'manual', intent: 'other', human_confirmed: 1, confidence: null, stop_probability: null },
    ]);
  });

  it('confirming a decline writes Declined and the stop ledger', async () => {
    const leadId = fx.seedLead();
    await classify(leadId, REP_A, () => jevAnswer('decline', 0.9, 0.05));
    await postFormAs(fx, resolvePath(leadId), REP_A, { choice: 'decline' });
    expect(leadRow(fx, leadId).state).toBe('Declined');
    expect(rowsOf(fx, 'opt_outs')).toMatchObject([{ source: 'reply' }]);
  });

  it('a positive choice moves Replied to Engaged', async () => {
    const leadId = fx.seedLead();
    await classify(leadId, REP_A, () => jevAnswer('other', 0.9, 0.0));
    await postFormAs(fx, resolvePath(leadId), REP_A, { choice: 'considering' });
    expect(leadRow(fx, leadId).state).toBe('Engaged');
  });

  it('classifying by hand without Jev records the reply and cancels the follow-up', async () => {
    const leadId = fx.seedLead({ state: 'FollowedUp2', nextDueOn: '2026-12-30' });
    const res = await postFormAs(fx, resolvePath(leadId), REP_A, { choice: 'question' });
    expect(res.status).toBe(303);
    expect(leadRow(fx, leadId)).toEqual({ state: 'Engaged', next_due_on: null });
    expect(replyEvents(leadId)).toEqual(['reply_recorded']);
    // A manual classification is recorded, so reply counts do not lose it.
    expect(rowsOf(fx, 'reply_classifications')).toMatchObject([
      {
        lead_id: leadId,
        intent: 'question',
        model: 'manual',
        confidence: null,
        stop_probability: null,
        human_confirmed: 1,
        classified_at: '2026-12-10T09:00:00+09:00',
      },
    ]);
  });

  it('a decision that matches the Jev classification confirms that row instead of adding another', async () => {
    const leadId = fx.seedLead();
    await classify(leadId, REP_A, () => jevAnswer('decline', 0.9, 0.05));
    await postFormAs(fx, resolvePath(leadId), REP_A, { choice: 'decline' });
    expect(rowsOf(fx, 'reply_classifications')).toMatchObject([{ model: 'jev-1.13.0', human_confirmed: 1 }]);
  });

  it('a different decision is stored as a manual row with the chosen intent', async () => {
    const leadId = fx.seedLead();
    await classify(leadId, REP_A, () => jevAnswer('other', 0.9, 0.0));
    await postFormAs(fx, resolvePath(leadId), REP_A, { choice: 'considering' });
    const rows = rowsOf(fx, 'reply_classifications');
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ model: 'manual', intent: 'considering', human_confirmed: 1 });
  });

  it('an auto reply by hand keeps the state; it is not offered once the lead is Replied (409)', async () => {
    const contacted = fx.seedLead({ state: 'Contacted', nextDueOn: '2026-12-14' });
    expect((await postFormAs(fx, resolvePath(contacted), REP_A, { choice: 'auto_reply' })).status).toBe(303);
    expect(leadRow(fx, contacted)).toEqual({ state: 'Contacted', next_due_on: '2026-12-14' });
    const replied = fx.seedLead({ state: 'Replied', nextDueOn: null });
    expect((await postFormAs(fx, resolvePath(replied), REP_A, { choice: 'auto_reply' })).status).toBe(409);
  });
});

describe('stop contact (requirements 6.3)', () => {
  it('needs an explicit confirmation and then writes Stopped and the ledger', async () => {
    const leadId = fx.seedLead({ state: 'Engaged', nextDueOn: null });
    expect((await postFormAs(fx, stopPath(leadId), REP_A, {})).status).toBe(400);
    expect(leadRow(fx, leadId).state).toBe('Engaged');
    expect((await postFormAs(fx, stopPath(leadId), REP_A, { confirm: 'yes' })).status).toBe(303);
    expect(leadRow(fx, leadId).state).toBe('Stopped');
    expect(rowsOf(fx, 'opt_outs')).toHaveLength(1);
    expect(rowsOf(fx, 'notifications')).toHaveLength(0);
  });

  it('from MeetingSet it notifies the rep and every Owner to cancel the meeting, then stops', async () => {
    const leadId = fx.seedLead({ state: 'MeetingSet', nextDueOn: null });
    await postFormAs(fx, stopPath(leadId), REP_A, { confirm: 'yes' });
    expect(leadRow(fx, leadId).state).toBe('Stopped');
    const notices = rowsOf(fx, 'notifications');
    expect(notices.map((n) => n.kind)).toEqual(['meeting_cancel_required', 'meeting_cancel_required']);
    expect(notices.map((n) => n.user_sub).sort()).toEqual([OWNER, REP_A].sort());
    expect(rowsOf(fx, 'opt_outs')).toHaveLength(1);
  });

  it('a lead already in a terminal state keeps its state but the stop ledger is still written', async () => {
    const leadId = fx.seedLead({ state: 'Lost', nextDueOn: null });
    expect((await postFormAs(fx, stopPath(leadId), REP_A, { confirm: 'yes' })).status).toBe(303);
    expect(leadRow(fx, leadId).state).toBe('Lost');
    expect(rowsOf(fx, 'opt_outs')).toMatchObject([{ store_url: 'aoba-hair.example', source: 'reply' }]);
  });

  it('refuses a cross-site POST', async () => {
    const leadId = fx.seedLead({ state: 'Engaged' });
    expect((await postFormAs(fx, stopPath(leadId), REP_A, { confirm: 'yes' }, 'https://evil.example')).status).toBe(
      403,
    );
    expect(leadRow(fx, leadId).state).toBe('Engaged');
  });
});

describe('reply section of the lead detail page', () => {
  it('shows the paste box, the Jev button and the manual choices to the Rep', async () => {
    const leadId = fx.seedLead({ state: 'Contacted' });
    const html = await (await getAs(fx, detailPath(leadId), REP_A)).text();
    expect(html).toContain(en['reply.heading']);
    expect(html).toContain('id="reply-text"');
    expect(html).toContain('id="reply-classify"');
    expect(html).toContain(`action="${resolvePath(leadId)}"`);
    expect(html).toContain('src="/assets/byok-client.js"');
    expect(html).not.toMatch(/\sstyle=/);
    // The paste box has no name, so it can never be submitted with a form.
    expect(html).not.toMatch(/<textarea[^>]*name=/);
  });

  it('after a halting classification the page asks for an explicit choice with nothing preselected', async () => {
    const leadId = fx.seedLead();
    await classify(leadId, REP_A, () => jevAnswer('question', 0.9, 0.5));
    const html = await (await getAs(fx, detailPath(leadId), REP_A)).text();
    expect(html).toContain(en['reply.pending.halt']);
    expect(html).toContain('jev-1.13.0');
    expect(html).not.toMatch(/<input[^>]*name="choice"[^>]*checked/);
    expect(html).not.toContain('ZZ-REPLY-MARKER');
    expect(html).not.toMatch(/\$\s?\d|JPY|per 1,?000/);
  });

  it('shows the Owner the classification but no forms', async () => {
    const leadId = fx.seedLead();
    await classify(leadId, REP_A, () => jevAnswer('question', 0.9, 0.5));
    const html = await (await getAs(fx, detailPath(leadId), OWNER)).text();
    expect(html).toContain(en['reply.heading']);
    expect(html).not.toContain('id="reply-classify"');
    expect(html).not.toContain(`action="${resolvePath(leadId)}"`);
    expect(html).not.toContain(`action="${stopPath(leadId)}"`);
  });

  // Requirements 7: only "a person checked this" is stored, so the page must not say who checked it. The Owner
  // reads the same lead and must not see "Confirmed by you" (issue 61).
  it('a classification the Rep confirmed reads as a person check for the Rep and the Owner alike', async () => {
    const leadId = fx.seedLead();
    await classify(leadId, REP_A, () => jevAnswer('decline', 0.9, 0.05));
    await postFormAs(fx, resolvePath(leadId), REP_A, { choice: 'decline' });
    const repHtml = await (await getAs(fx, detailPath(leadId), REP_A)).text();
    const ownerHtml = await (await getAs(fx, detailPath(leadId), OWNER)).text();
    for (const html of [repHtml, ownerHtml]) {
      expect(html).toContain(en['reply.result.confirmed']);
      expect(html).toContain(en['reply.result.status']);
      expect(html).not.toContain('Confirmed by you');
      expect(html).not.toContain('Your confirmation');
    }
    expect(en['reply.result.confirmed']).not.toMatch(/\byou\b|\byour\b/i);
    expect(en['reply.result.status']).not.toMatch(/\byou\b|\byour\b/i);
  });

  it('the browser script sends the Jev key only in a header of one same-origin request', () => {
    expect(BYOK_CLIENT_SCRIPT).toContain('X-Jev-Key');
    expect(BYOK_CLIENT_SCRIPT).toContain(BYOK_STORAGE_KEYS.jevKey);
    expect(BYOK_CLIENT_SCRIPT).toContain('reply-classify');
  });
});
