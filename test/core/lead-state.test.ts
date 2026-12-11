import { describe, expect, it } from 'vitest';
import rawRules from '../../config/rules.json';
import { loadRules, type Rules } from '../../src/core/config';
import {
  addCalendarDays,
  calendarDaysBetween,
  isDuplicateLockActive,
  LeadTransitionError,
  registrationLockUntil,
  toJstCalendarDate,
  transitionLead,
  type LeadTransitionContext,
} from '../../src/core/lead-state';
import type { CalendarDate, DraftChannel, Lead, LeadEvent, LeadState } from '../../src/core/types';

const rules: Rules = loadRules(rawRules);

function lead(state: LeadState, overrides: Partial<Lead> = {}): Lead {
  return {
    id: 'lead-1',
    workspaceId: 'ws-1',
    storeUrl: 'https://example.com/shop',
    repId: 'rep-1',
    state,
    lockUntil: '2026-06-30',
    nextDueOn: null,
    dormantCount: 0,
    ...overrides,
  };
}

/** JST noon-ish instant for a calendar day, so the calendar day is unambiguous. */
function at(day: CalendarDate, hhmm = '12:00'): string {
  return `${day}T${hhmm}:00+09:00`;
}

function context(now: string, extra: Partial<LeadTransitionContext> = {}): LeadTransitionContext {
  return {
    now,
    rules,
    draft: { diagnosisValidUntil: '2026-12-31', invalidated: false },
    history: {
      initialChannel: 'email',
      initialSentOn: '2026-03-01',
      followUp1SentOn: null,
      otherFollowUpChannelAvailable: true,
    },
    ...extra,
  };
}

function expectError(fn: () => unknown, code: string): void {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(LeadTransitionError);
  expect((caught as LeadTransitionError).code).toBe(code);
}

describe('JST calendar days (6.2)', () => {
  it('maps instants to the Asia/Tokyo calendar day, not the UTC day', () => {
    // 2026-03-01 00:30 JST is 2026-02-28 15:30 UTC: the JST day is 03-01.
    expect(toJstCalendarDate('2026-03-01T00:30:00+09:00')).toBe('2026-03-01');
    expect(toJstCalendarDate('2026-02-28T23:59:59+09:00')).toBe('2026-02-28');
    expect(toJstCalendarDate('2026-12-31T23:59:59+09:00')).toBe('2026-12-31');
    // 2026-12-31 15:00 UTC is 2027-01-01 00:00 JST.
    expect(toJstCalendarDate('2026-12-31T15:00:00Z')).toBe('2027-01-01');
  });

  it('adds and subtracts calendar days across month and year ends', () => {
    expect(addCalendarDays('2026-02-27', 1)).toBe('2026-02-28');
    expect(addCalendarDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addCalendarDays('2026-12-25', 7)).toBe('2027-01-01');
    expect(calendarDaysBetween('2026-03-01', '2026-03-08')).toBe(7);
    expect(calendarDaysBetween('2026-03-08', '2026-03-01')).toBe(-7);
  });

  it('rejects malformed calendar days and instants explicitly', () => {
    expect(() => addCalendarDays('2026-3-1', 1)).toThrow();
    expect(() => addCalendarDays('2026-02-30', 1)).toThrow();
    expect(() => toJstCalendarDate('not-a-date')).toThrow();
  });
});

describe('transitions allowed by 16 (state diagram)', () => {
  it('Candidate evaluations lead to OnHold, Excluded or HQRoute', () => {
    const onHold = transitionLead(lead('Candidate'), {
      type: 'eligibility_evaluated',
      result: { status: 'on_hold', unconfirmedItems: ['E1'] },
    }, context(at('2026-03-01')));
    expect(onHold.lead.state).toBe('OnHold');

    const excluded = transitionLead(lead('Candidate'), {
      type: 'eligibility_evaluated',
      result: { status: 'excluded', reason: 'duplicate' },
    }, context(at('2026-03-01')));
    expect(excluded.lead.state).toBe('Excluded');
    expect(excluded.lead.lockUntil).toBeNull();

    const hq = transitionLead(lead('Candidate'), {
      type: 'eligibility_evaluated',
      result: { status: 'hq_route' },
    }, context(at('2026-03-01')));
    expect(hq.lead.state).toBe('HQRoute');
  });

  it('OnHold and NotFit return to Candidate when observations or catalog change', () => {
    const event: LeadEvent = { type: 'observations_or_catalog_changed' };
    expect(transitionLead(lead('OnHold'), event, context(at('2026-03-01'))).lead.state).toBe('Candidate');
    expect(transitionLead(lead('NotFit'), event, context(at('2026-03-01'))).lead.state).toBe('Candidate');
  });

  it('Candidate becomes NotFit when diagnosed as not fit', () => {
    const result = transitionLead(lead('Candidate'), { type: 'diagnosed', fitStatus: 'not_fit' }, context(at('2026-03-01')));
    expect(result.lead.state).toBe('NotFit');
  });

  it('Candidate becomes Ready only with a sendable draft', () => {
    const result = transitionLead(lead('Candidate'), { type: 'draft_validated' }, context(at('2026-03-01')));
    expect(result.lead.state).toBe('Ready');
  });

  it('Ready goes back to Candidate when its draft fails F5 (issue 99), keeping the lock and no due date', () => {
    const ready = lead('Ready', { lockUntil: '2026-03-30' });
    const result = transitionLead(ready, { type: 'draft_invalidated' }, { now: at('2026-03-01'), rules });
    expect(result.lead.state).toBe('Candidate');
    expect(result.lead.lockUntil).toBe('2026-03-30');
    expect(result.lead.nextDueOn).toBeNull();
    expect(result.cancelFollowUp).toBe(false);
    expect(result.requiresStopLedger).toBe(false);
    expect(ready.state).toBe('Ready');
  });

  it.each([
    'Candidate', 'OnHold', 'NotFit', 'Contacted', 'FollowedUp1', 'FollowedUp2', 'Dormant', 'Replied', 'Engaged',
    'MeetingSet', 'MeetingDone',
  ] as const)('draft_invalidated is refused from %s', (state) => {
    expectError(() => transitionLead(lead(state), { type: 'draft_invalidated' }, context(at('2026-03-01'))), 'invalid_transition');
  });

  it.each(['Excluded', 'HQRoute', 'Won', 'Lost', 'Declined', 'Stopped'] as const)('draft_invalidated is refused from terminal %s', (state) => {
    expectError(() => transitionLead(lead(state), { type: 'draft_invalidated' }, context(at('2026-03-01'))), 'terminal_state');
  });

  it('a lead sent back to Candidate becomes Ready again with a passing draft', () => {
    const back = transitionLead(lead('Ready'), { type: 'draft_invalidated' }, context(at('2026-03-01'))).lead;
    expect(transitionLead(back, { type: 'draft_validated' }, context(at('2026-03-01'))).lead.state).toBe('Ready');
  });

  it('Ready to Contacted sets the first follow-up date seven days after sending', () => {
    const result = transitionLead(
      lead('Ready'),
      { type: 'initial_sent', channel: 'email', sentOn: '2026-03-01' },
      context(at('2026-03-01')),
    );
    expect(result.lead.state).toBe('Contacted');
    expect(result.lead.nextDueOn).toBe('2026-03-08');
  });

  it('follows the full follow-up path Contacted, FollowedUp1, FollowedUp2, then Dormant after 14 days', () => {
    const fu1 = transitionLead(
      lead('Contacted', { nextDueOn: '2026-03-08' }),
      { type: 'follow_up_sent', ordinal: 1, channel: 'email', sentOn: '2026-03-08' },
      context(at('2026-03-08')),
    );
    expect(fu1.lead.state).toBe('FollowedUp1');
    expect(fu1.lead.nextDueOn).toBe('2026-03-22');

    const fu2 = transitionLead(
      fu1.lead,
      { type: 'follow_up_sent', ordinal: 2, channel: 'email', sentOn: '2026-03-22' },
      context(at('2026-03-22'), { history: { initialChannel: 'email', initialSentOn: '2026-03-01', followUp1SentOn: '2026-03-08', otherFollowUpChannelAvailable: true } }),
    );
    expect(fu2.lead.state).toBe('FollowedUp2');
    expect(fu2.lead.nextDueOn).toBe('2026-04-05');

    const dormant = transitionLead(fu2.lead, { type: 'no_reply_timeout' }, context(at('2026-04-05')));
    expect(dormant.lead.state).toBe('Dormant');
    expect(dormant.lead.dormantCount).toBe(1);
    expect(dormant.lead.nextDueOn).toBe('2026-07-04');
  });

  it('reply recording moves Contacted, FollowedUp1 and FollowedUp2 to Replied and cancels follow-ups', () => {
    for (const state of ['Contacted', 'FollowedUp1', 'FollowedUp2'] as const) {
      const result = transitionLead(
        lead(state, { nextDueOn: '2026-03-30' }),
        { type: 'reply_recorded', recordedOn: '2026-03-10' },
        context(at('2026-03-10')),
      );
      expect(result.lead.state).toBe('Replied');
      expect(result.lead.nextDueOn).toBeNull();
      expect(result.cancelFollowUp).toBe(true);
    }
  });

  it('Replied moves to Engaged on a positive intent, then MeetingSet, MeetingDone and an outcome', () => {
    const engaged = transitionLead(lead('Replied'), { type: 'reply_intent_confirmed', intent: 'question' }, context(at('2026-03-11')));
    expect(engaged.lead.state).toBe('Engaged');

    const meeting = transitionLead(engaged.lead, { type: 'meeting_scheduled', scheduledOn: '2026-03-20' }, context(at('2026-03-11')));
    expect(meeting.lead.state).toBe('MeetingSet');

    const done = transitionLead(meeting.lead, { type: 'meeting_held' }, context(at('2026-03-20')));
    expect(done.lead.state).toBe('MeetingDone');

    const won = transitionLead(done.lead, { type: 'meeting_outcome', outcome: { result: 'won' } }, context(at('2026-03-20')));
    expect(won.lead.state).toBe('Won');
    expect(won.lead.lockUntil).toBeNull();

    const lost = transitionLead(done.lead, { type: 'meeting_outcome', outcome: { result: 'lost', reason: 'budget' } }, context(at('2026-03-20')));
    expect(lost.lead.state).toBe('Lost');

    const next = transitionLead(done.lead, { type: 'meeting_outcome', outcome: { result: 'continued', nextOn: '2026-04-01' } }, context(at('2026-03-20')));
    expect(next.lead.state).toBe('MeetingSet');
    expect(next.lead.nextDueOn).toBe('2026-04-01');
  });

  it('Replied moves to Declined after the decline is confirmed, and Engaged moves to Lost without progress', () => {
    const declined = transitionLead(lead('Replied'), { type: 'decline_confirmed' }, context(at('2026-03-11')));
    expect(declined.lead.state).toBe('Declined');

    const lost = transitionLead(lead('Engaged'), { type: 'no_progress_lost', reason: 'timing' }, context(at('2026-03-11')));
    expect(lost.lead.state).toBe('Lost');
  });
});

describe('transitions outside the diagram are rejected', () => {
  it.each([
    ['Replied to Ready', 'Replied', { type: 'draft_validated' }],
    ['Ready to Engaged', 'Ready', { type: 'reply_intent_confirmed', intent: 'interested' }],
    ['Candidate to Contacted', 'Candidate', { type: 'initial_sent', channel: 'email', sentOn: '2026-03-01' }],
    ['Engaged to Ready', 'Engaged', { type: 'draft_validated' }],
    ['Engaged to Dormant', 'Engaged', { type: 'no_reply_timeout' }],
    ['Replied to Dormant', 'Replied', { type: 'no_reply_timeout' }],
    ['Candidate to Ready without draft validation', 'Candidate', { type: 'meeting_held' }],
    ['MeetingDone to Engaged', 'MeetingDone', { type: 'reply_intent_confirmed', intent: 'interested' }],
    ['Ready to NotFit', 'Ready', { type: 'diagnosed', fitStatus: 'not_fit' }],
    ['Candidate fit diagnosis without a draft', 'Candidate', { type: 'diagnosed', fitStatus: 'fit' }],
    ['Replied decline intent without confirmation', 'Replied', { type: 'reply_intent_confirmed', intent: 'decline' }],
  ] as const)('rejects %s', (_label, state, event) => {
    expectError(() => transitionLead(lead(state), event as LeadEvent, context(at('2026-03-20'))), 'invalid_transition');
  });

  it.each(['Excluded', 'HQRoute', 'Won', 'Lost', 'Declined', 'Stopped'] as const)('rejects any event from terminal %s', (state) => {
    expectError(
      () => transitionLead(lead(state), { type: 'observations_or_catalog_changed' }, context(at('2026-03-20'))),
      'terminal_state',
    );
  });
});

describe('follow-up intervals and limits (6.2)', () => {
  const ctx = (now: string) => context(now);

  it('rejects a first follow-up sent 6 days after the initial send and accepts 7 days', () => {
    expectError(
      () => transitionLead(lead('Contacted'), { type: 'follow_up_sent', ordinal: 1, channel: 'email', sentOn: '2026-03-07' }, ctx(at('2026-03-07'))),
      'too_early',
    );
    const ok = transitionLead(lead('Contacted'), { type: 'follow_up_sent', ordinal: 1, channel: 'email', sentOn: '2026-03-08' }, ctx(at('2026-03-08')));
    expect(ok.lead.state).toBe('FollowedUp1');
  });

  it('rejects a second follow-up sent 13 days after the first and accepts 14 days', () => {
    const history = { initialChannel: 'email' as DraftChannel, initialSentOn: '2026-03-01', followUp1SentOn: '2026-03-08', otherFollowUpChannelAvailable: true };
    expectError(
      () => transitionLead(lead('FollowedUp1'), { type: 'follow_up_sent', ordinal: 2, channel: 'email', sentOn: '2026-03-21' }, context(at('2026-03-21'), { history })),
      'too_early',
    );
    const ok = transitionLead(lead('FollowedUp1'), { type: 'follow_up_sent', ordinal: 2, channel: 'email', sentOn: '2026-03-22' }, context(at('2026-03-22'), { history }));
    expect(ok.lead.state).toBe('FollowedUp2');
  });

  it('allows at most two follow-ups: no third follow-up from FollowedUp2', () => {
    expectError(
      () => transitionLead(lead('FollowedUp2'), { type: 'follow_up_sent', ordinal: 2, channel: 'email', sentOn: '2026-04-30' }, ctx(at('2026-04-30'))),
      'invalid_transition',
    );
  });

  it('rejects the second dormant wait when the 14 day no-reply window has not passed', () => {
    expectError(
      () => transitionLead(lead('FollowedUp2', { nextDueOn: '2026-04-05' }), { type: 'no_reply_timeout' }, ctx(at('2026-04-04'))),
      'too_early',
    );
  });

  it('counts the intervals in JST calendar days at the UTC date boundary', () => {
    // Initial send on JST 2026-03-01. Now is JST 2026-03-08 00:10, which is still
    // 2026-03-07 15:10 UTC. The follow-up on JST 2026-03-08 must be accepted.
    const ok = transitionLead(lead('Contacted'), { type: 'follow_up_sent', ordinal: 1, channel: 'email', sentOn: '2026-03-08' }, ctx('2026-03-08T00:10:00+09:00'));
    expect(ok.lead.state).toBe('FollowedUp1');
  });

  it('rejects a send dated after the JST today, at the JST 0:00 boundary', () => {
    // JST is still 2026-03-07 at 23:59, so a send dated 2026-03-08 is in the future.
    expectError(
      () => transitionLead(lead('Contacted'), { type: 'follow_up_sent', ordinal: 1, channel: 'email', sentOn: '2026-03-08' }, ctx('2026-03-07T23:59:00+09:00')),
      'invalid_date',
    );
  });

  it('reads the minimum gaps from config/rules.json values rather than constants', () => {
    const custom = loadRules({ ...rawRules, followUp: { firstMinDays: 3, secondMinDays: 14 } });
    const result = transitionLead(
      lead('Contacted'),
      { type: 'follow_up_sent', ordinal: 1, channel: 'email', sentOn: '2026-03-04' },
      context(at('2026-03-04'), { rules: custom }),
    );
    expect(result.lead.state).toBe('FollowedUp1');
  });
});

describe('reply and Dormant rules (6.2, 16 supplement)', () => {
  it('moves Contacted directly to Dormant only for Instagram DM without another follow-up channel', () => {
    const history = { initialChannel: 'instagram_dm' as DraftChannel, initialSentOn: '2026-03-01', followUp1SentOn: null, otherFollowUpChannelAvailable: false };
    const result = transitionLead(lead('Contacted'), { type: 'no_follow_up_possible' }, context(at('2026-03-15'), { history }));
    expect(result.lead.state).toBe('Dormant');
    expect(result.lead.dormantCount).toBe(1);
  });

  it('rejects direct Dormant when the first channel is not Instagram DM or another channel exists', () => {
    const emailHistory = { initialChannel: 'email' as DraftChannel, initialSentOn: '2026-03-01', followUp1SentOn: null, otherFollowUpChannelAvailable: false };
    expectError(
      () => transitionLead(lead('Contacted'), { type: 'no_follow_up_possible' }, context(at('2026-03-15'), { history: emailHistory })),
      'follow_up_channel_unavailable',
    );
    const otherChannelHistory = { initialChannel: 'instagram_dm' as DraftChannel, initialSentOn: '2026-03-01', followUp1SentOn: null, otherFollowUpChannelAvailable: true };
    expectError(
      () => transitionLead(lead('Contacted'), { type: 'no_follow_up_possible' }, context(at('2026-03-15'), { history: otherChannelHistory })),
      'follow_up_channel_unavailable',
    );
  });

  it('requires 14 days without reply before the direct Dormant move', () => {
    const history = { initialChannel: 'instagram_dm' as DraftChannel, initialSentOn: '2026-03-01', followUp1SentOn: null, otherFollowUpChannelAvailable: false };
    expectError(
      () => transitionLead(lead('Contacted'), { type: 'no_follow_up_possible' }, context(at('2026-03-14'), { history })),
      'too_early',
    );
  });

  it('re-engages Dormant once, 90 JST days after it started, and only with a re-observation (Candidate)', () => {
    const dormant = lead('Dormant', { dormantCount: 1, nextDueOn: '2026-07-04' });
    expectError(
      () => transitionLead(dormant, { type: 'reengage_started' }, context('2026-07-03T23:59:00+09:00')),
      'too_early',
    );
    const again = transitionLead(dormant, { type: 'reengage_started' }, context('2026-07-04T00:10:00+09:00'));
    expect(again.lead.state).toBe('Candidate');
    expect(again.lead.nextDueOn).toBeNull();
    expect(again.lead.dormantCount).toBe(1);
  });

  it('treats a second Dormant as terminal: no re-engagement, only a stop request', () => {
    const second = lead('Dormant', { dormantCount: 2, nextDueOn: null });
    expectError(() => transitionLead(second, { type: 'reengage_started' }, context('2026-12-01T00:10:00+09:00')), 'invalid_transition');
    expectError(() => transitionLead(second, { type: 'reply_recorded', recordedOn: '2026-12-01' }, context('2026-12-01T00:10:00+09:00')), 'invalid_transition');
    expect(transitionLead(second, { type: 'stop_requested', source: 'opt_out_page' }, context('2026-12-01T00:10:00+09:00')).lead.state).toBe('Stopped');
  });

  it('a re-engaged lead that goes Dormant again becomes the second Dormant (count 2)', () => {
    const history = { initialChannel: 'email' as DraftChannel, initialSentOn: '2026-07-10', followUp1SentOn: '2026-07-17', otherFollowUpChannelAvailable: true };
    const second = transitionLead(
      lead('FollowedUp2', { nextDueOn: '2026-07-31', dormantCount: 1 }),
      { type: 'no_reply_timeout' },
      context('2026-07-31T10:00:00+09:00', { history }),
    );
    expect(second.lead.state).toBe('Dormant');
    expect(second.lead.dormantCount).toBe(2);
    expect(second.lead.nextDueOn).toBeNull();
  });
});

describe('stop requests (6.3)', () => {
  const nonTerminal: LeadState[] = [
    'Candidate', 'OnHold', 'NotFit', 'Ready', 'Contacted', 'FollowedUp1', 'FollowedUp2',
    'Dormant', 'Replied', 'Engaged', 'MeetingSet', 'MeetingDone',
  ];

  it.each(nonTerminal)('an opt-out from %s goes to Stopped and requires a stop ledger entry', (state) => {
    const result = transitionLead(lead(state), { type: 'stop_requested', source: 'opt_out_page' }, context('2026-03-20T10:00:00+09:00'));
    expect(result.lead.state).toBe('Stopped');
    expect(result.requiresStopLedger).toBe(true);
    expect(result.cancelFollowUp).toBe(true);
    expect(result.lead.lockUntil).toBeNull();
  });

  it('flags a meeting cancellation notice when stopping from MeetingSet', () => {
    const result = transitionLead(lead('MeetingSet'), { type: 'stop_requested', source: 'opt_out_page' }, context('2026-03-20T10:00:00+09:00'));
    expect(result.notifyMeetingCancellation).toBe(true);
    const other = transitionLead(lead('Engaged'), { type: 'stop_requested', source: 'opt_out_page' }, context('2026-03-20T10:00:00+09:00'));
    expect(other.notifyMeetingCancellation).toBe(false);
  });

  it('a stop from a reply classification halts follow-ups and waits for confirmation in Replied', () => {
    const halted = transitionLead(lead('Replied'), { type: 'stop_requested', source: 'reply_classification' }, context('2026-03-20T10:00:00+09:00'));
    expect(halted.lead.state).toBe('Replied');
    expect(halted.cancelFollowUp).toBe(true);
    expect(halted.requiresStopLedger).toBe(false);

    const confirmed = transitionLead(halted.lead, { type: 'stop_confirmed' }, context('2026-03-20T10:00:00+09:00'));
    expect(confirmed.lead.state).toBe('Stopped');
    expect(confirmed.requiresStopLedger).toBe(true);
  });

  it('Declined also requires a stop ledger entry, Won does not', () => {
    const declined = transitionLead(lead('Replied'), { type: 'decline_confirmed' }, context('2026-03-20T10:00:00+09:00'));
    expect(declined.requiresStopLedger).toBe(true);
    const won = transitionLead(lead('MeetingDone'), { type: 'meeting_outcome', outcome: { result: 'won' } }, context('2026-03-20T10:00:00+09:00'));
    expect(won.requiresStopLedger).toBe(false);
  });
});

describe('draft validity for sent or validated drafts (4.5, 5.3)', () => {
  it('rejects sending a draft whose diagnosis has expired, and accepts it on the last valid day', () => {
    const expired = context(at('2026-04-01'), { draft: { diagnosisValidUntil: '2026-03-31', invalidated: false } });
    expectError(
      () => transitionLead(lead('Ready'), { type: 'initial_sent', channel: 'email', sentOn: '2026-04-01' }, expired),
      'draft_not_sendable',
    );
    const lastDay = context(at('2026-03-31'), { draft: { diagnosisValidUntil: '2026-03-31', invalidated: false } });
    expect(transitionLead(lead('Ready'), { type: 'initial_sent', channel: 'email', sentOn: '2026-03-31' }, lastDay).lead.state).toBe('Contacted');
  });

  it('rejects sending or validating an invalidated draft', () => {
    const invalidated = context(at('2026-03-10'), { draft: { diagnosisValidUntil: '2026-12-31', invalidated: true } });
    expectError(() => transitionLead(lead('Ready'), { type: 'initial_sent', channel: 'email', sentOn: '2026-03-10' }, invalidated), 'draft_not_sendable');
    expectError(() => transitionLead(lead('Candidate'), { type: 'draft_validated' }, invalidated), 'draft_not_sendable');
  });

  it('requires the draft context for transitions that depend on it', () => {
    expectError(
      () => transitionLead(lead('Ready'), { type: 'initial_sent', channel: 'email', sentOn: '2026-03-10' }, context(at('2026-03-10'), { draft: undefined })),
      'context_missing',
    );
  });
});

describe('duplicate lock (6.2)', () => {
  it('covers exactly 30 JST calendar days including the registration day', () => {
    expect(registrationLockUntil('2026-01-01', rules)).toBe('2026-01-30');
  });

  it('treats the second Dormant as terminal for the lock, and the first Dormant as locked', () => {
    expect(isDuplicateLockActive(lead('Dormant', { dormantCount: 1, lockUntil: '2026-01-30' }), '2026-06-01T00:10:00+09:00')).toBe(true);
    expect(isDuplicateLockActive(lead('Dormant', { dormantCount: 2, lockUntil: '2026-01-30' }), '2026-06-01T00:10:00+09:00')).toBe(false);
  });

  it('releases lockUntil on entering the second Dormant but not the first', () => {
    const ctx = context('2026-12-01T00:10:00+09:00');
    const first = transitionLead(lead('FollowedUp2', { dormantCount: 0, lockUntil: '2026-12-30', nextDueOn: '2026-12-01' }), { type: 'no_reply_timeout' }, ctx);
    expect(first.lead.dormantCount).toBe(1);
    expect(first.lead.lockUntil).toBe('2026-12-30');
    const second = transitionLead(lead('FollowedUp2', { dormantCount: 1, lockUntil: '2026-12-30', nextDueOn: '2026-12-01' }), { type: 'no_reply_timeout' }, ctx);
    expect(second.lead.dormantCount).toBe(2);
    expect(second.lead.lockUntil).toBeNull();
  });

  it('stays active in pre-contact states until the lock day, then releases', () => {
    const candidate = lead('Candidate', { lockUntil: '2026-01-31' });
    expect(isDuplicateLockActive(candidate, '2026-01-31T23:59:00+09:00')).toBe(true);
    expect(isDuplicateLockActive(candidate, '2026-02-01T00:10:00+09:00')).toBe(false);
    expect(isDuplicateLockActive(lead('OnHold', { lockUntil: '2026-01-31' }), '2026-02-01T00:10:00+09:00')).toBe(false);
    expect(isDuplicateLockActive(lead('NotFit', { lockUntil: '2026-01-31' }), '2026-01-20T00:10:00+09:00')).toBe(true);
  });

  it('stays active from Contacted onwards regardless of the 30 days, and releases on a terminal state', () => {
    expect(isDuplicateLockActive(lead('Contacted', { lockUntil: '2026-01-31' }), '2026-06-01T00:10:00+09:00')).toBe(true);
    expect(isDuplicateLockActive(lead('Replied', { lockUntil: '2026-01-31' }), '2026-06-01T00:10:00+09:00')).toBe(true);
    expect(isDuplicateLockActive(lead('Dormant', { lockUntil: '2026-01-31' }), '2026-06-01T00:10:00+09:00')).toBe(true);
    expect(isDuplicateLockActive(lead('Won', { lockUntil: '2026-01-31' }), '2026-01-02T00:10:00+09:00')).toBe(false);
    expect(isDuplicateLockActive(lead('Stopped', { lockUntil: '2026-06-30' }), '2026-01-02T00:10:00+09:00')).toBe(false);
  });
});

describe('purity', () => {
  it('does not mutate the input lead', () => {
    const input = lead('Contacted', { nextDueOn: '2026-03-08' });
    const snapshot = JSON.stringify(input);
    transitionLead(input, { type: 'follow_up_sent', ordinal: 1, channel: 'email', sentOn: '2026-03-08' }, context(at('2026-03-08')));
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});
