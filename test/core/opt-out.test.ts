import { describe, expect, it } from 'vitest';
import rulesJson from '../../config/rules.json';
import {
  generateOptOutToken,
  hashOptOutToken,
  isWellFormedOptOutToken,
  processOptOut,
} from '../../src/core/opt-out';
import { ConfigError, type Rules, loadRules } from '../../src/core/config';
import type { Lead, LeadState } from '../../src/core/types';

// Requirements 6.3 (stop from any state, MeetingSet cancellation notice, stop ledger),
// 10 (F10: 128-bit tokens, only the hash is stored, idempotent handling).
const rules = loadRules(rulesJson);
const NOW = '2026-12-10T10:00:00+09:00';

function leadIn(state: LeadState, storeUrl = 'example-shop.jp/menu'): Lead {
  return {
    id: 'lead-1',
    workspaceId: 'ws-1',
    storeUrl,
    repId: 'rep-sub',
    state,
    lockUntil: null,
    nextDueOn: null,
    dormantCount: 0,
  };
}

const NON_TERMINAL: readonly LeadState[] = [
  'Candidate', 'OnHold', 'NotFit', 'Ready', 'Contacted', 'FollowedUp1', 'FollowedUp2',
  'Dormant', 'Replied', 'Engaged', 'MeetingSet', 'MeetingDone',
];
const TERMINAL: readonly LeadState[] = ['Excluded', 'HQRoute', 'Won', 'Lost', 'Declined', 'Stopped'];

describe('token generation (10: 128-bit minimum, only the hash is stored)', () => {
  it('encodes the injected random bytes as 22 base64url characters (128 bits)', () => {
    const token = generateOptOutToken(rules, (n) => new Uint8Array(n).fill(0xff));
    expect(token).toHaveLength(22);
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(isWellFormedOptOutToken(token, rules)).toBe(true);
  });

  it('asks the random source for exactly tokenMinBytes (16) bytes', () => {
    let requested = 0;
    generateOptOutToken(rules, (n) => {
      requested = n;
      return new Uint8Array(n);
    });
    expect(requested).toBe(16);
  });

  it('config rejects a token size below 128 bits', () => {
    expect(() => loadRules({ ...rulesJson, optOut: { tokenMinBytes: 8 } })).toThrow(ConfigError);
  });

  it('refuses to generate a token shorter than 128 bits even if the rules object is hand-built', () => {
    const weak = { ...rules, optOut: { tokenMinBytes: 8 } } as Rules;
    expect(() => generateOptOutToken(weak, (n) => new Uint8Array(n))).toThrow(RangeError);
  });

  it('rejects malformed tokens without revealing why', () => {
    expect(isWellFormedOptOutToken('', rules)).toBe(false);
    expect(isWellFormedOptOutToken('short', rules)).toBe(false);
    expect(isWellFormedOptOutToken('a'.repeat(23), rules)).toBe(false);
    expect(isWellFormedOptOutToken(`${'a'.repeat(21)}+`, rules)).toBe(false);
    expect(isWellFormedOptOutToken(`${'a'.repeat(21)} `, rules)).toBe(false);
  });

  it('hashes a token with SHA-256 hex, deterministically, and never returns the token', async () => {
    const token = 'abcdefghijklmnopqrstuv';
    const hash = await hashOptOutToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(await hashOptOutToken(token));
    expect(hash).not.toContain(token);
    expect(await hashOptOutToken('abcdefghijklmnopqrstuw')).not.toBe(hash);
  });
});

type Notice = { kind: string; leadId: string; userIds: readonly string[] };

function run(lead: Lead, ownerSubs: readonly string[] = []) {
  const notices: Notice[] = [];
  const promise = processOptOut({ lead, now: NOW, rules, ownerSubs }).then((outcome) => {
    for (const notice of outcome.notices) notices.push({ kind: notice.kind, leadId: lead.id, userIds: [notice.userSub] });
    return outcome;
  });
  return { notices, promise };
}

describe('processOptOut (F10, 6.3)', () => {
  it.each(NON_TERMINAL)('stops a lead from %s and writes the stop ledger', async (state) => {
    const { promise, notices } = run(leadIn(state));
    const outcome = await promise;
    expect(outcome.outcome).toBe('stopped');
    expect(outcome.lead.state).toBe('Stopped');
    expect(outcome.lead.nextDueOn).toBeNull();
    expect(outcome.cancelFollowUp).toBe(true);
    expect(outcome.ledger).toEqual({
      workspaceId: 'ws-1',
      storeUrl: 'example-shop.jp/menu',
      source: 'opt_out_page',
      createdAt: NOW,
    });
    expect(notices).toContainEqual({ kind: 'opt_out_received', leadId: 'lead-1', userIds: ['rep-sub'] });
  });

  it('plans opt_out_received for the rep and every Owner, with no free text', async () => {
    const { promise } = run(leadIn('Engaged'), ['owner-a', 'owner-b']);
    expect((await promise).notices).toEqual([
      { kind: 'opt_out_received', userSub: 'rep-sub' },
      { kind: 'opt_out_received', userSub: 'owner-a' },
      { kind: 'opt_out_received', userSub: 'owner-b' },
    ]);
  });

  it('does not notify twice when the rep is also an Owner', async () => {
    const { promise } = run(leadIn('Engaged'), ['rep-sub', 'owner-a', 'owner-a']);
    expect((await promise).notices.map((n) => n.userSub)).toEqual(['rep-sub', 'owner-a']);
  });

  it('cancels the meeting and sends a meeting_cancel_required notice to the rep when stopped from MeetingSet (6.3)', async () => {
    const { promise, notices } = run(leadIn('MeetingSet'));
    const outcome = await promise;
    expect(outcome.notifyMeetingCancellation).toBe(true);
    expect(notices).toContainEqual({ kind: 'meeting_cancel_required', leadId: 'lead-1', userIds: ['rep-sub'] });
  });

  it('sends no meeting cancellation notice from Engaged', async () => {
    const { promise, notices } = run(leadIn('Engaged'));
    expect((await promise).notifyMeetingCancellation).toBe(false);
    expect(notices.map((n) => n.kind)).not.toContain('meeting_cancel_required');
  });

  it('writes the stored store identity as is, even when its path contains "://"', async () => {
    const { promise } = run(leadIn('Contacted', 'example.com/r/http://x'));
    expect((await promise).ledger.storeUrl).toBe('example.com/r/http://x');
  });

  it.each(TERMINAL)('still writes the stop ledger by normalized store URL when the lead is %s, with no notice', async (state) => {
    const lead = leadIn(state);
    const { promise, notices } = run(lead);
    const outcome = await promise;
    expect(outcome.outcome).toBe('already_terminal');
    expect(outcome.ledger.storeUrl).toBe('example-shop.jp/menu');
    expect(outcome.ledger.source).toBe('opt_out_page');
    expect(outcome.lead).toEqual(lead);
    expect(outcome.notifyMeetingCancellation).toBe(false);
    expect(notices).toEqual([]);
  });

  it('does not mutate the input lead', async () => {
    const lead = leadIn('Engaged');
    await run(lead).promise;
    expect(lead.state).toBe('Engaged');
  });
});
