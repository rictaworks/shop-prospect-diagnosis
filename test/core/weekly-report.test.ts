import { describe, expect, it } from 'vitest';
import rawRules from '../../config/rules.json';
import { loadRules } from '../../src/core/config';
import {
  WeeklyReportError,
  buildWeeklyReport,
  isWeekEnded,
  jstWeekStart,
  verifyWeeklySummary,
  type LeadSnapshot,
  type WeeklyEventRecord,
  type WeeklyInput,
} from '../../src/core/weekly-report';
import type { WeeklyAggregates } from '../../src/core/types';

// 2026-12-07 is a Monday (JST). The week runs to 2026-12-14T00:00:00+09:00 (exclusive).
const WEEK = '2026-12-07';
const ev = (
  occurredAt: string,
  payload: WeeklyEventRecord['payload'],
  recordedAt = occurredAt,
  leadId = 'lead-1',
): WeeklyEventRecord => ({
  leadId,
  occurredAt,
  recordedAt,
  payload,
});

function input(overrides: Partial<WeeklyInput> = {}): WeeklyInput {
  return { weekStart: WEEK, events: [], leads: [], finalizedAt: {}, ...overrides };
}

function aggregatesOf(events: WeeklyEventRecord[], leads: LeadSnapshot[] = []): WeeklyAggregates {
  return buildWeeklyReport(input({ events, leads })).aggregates;
}

describe('jstWeekStart (F9 week boundary, JST Monday 00:00 to Sunday 24:00)', () => {
  it('places Sunday 23:59:59 JST in the week that started the previous Monday', () => {
    expect(jstWeekStart('2026-12-13T23:59:59+09:00')).toBe('2026-12-07');
  });

  it('places Monday 00:00:00 JST in the week that starts that Monday', () => {
    expect(jstWeekStart('2026-12-14T00:00:00+09:00')).toBe('2026-12-14');
  });

  it('places Monday 00:00:00 JST in the next week, not the previous one', () => {
    expect(jstWeekStart('2026-12-14T00:00:00+09:00')).not.toBe('2026-12-07');
  });

  it('places Sunday 23:59:59.999 JST in the same week (not the next Monday)', () => {
    expect(jstWeekStart('2026-12-13T23:59:59.999+09:00')).toBe('2026-12-07');
  });

  it('rejects an instant without the +09:00 offset', () => {
    expect(() => jstWeekStart('2026-12-13T23:59:59Z')).toThrow();
  });
});

describe('buildWeeklyReport (F9 aggregation)', () => {
  it('returns all zero aggregates with every key present for a week without activity', () => {
    const report = buildWeeklyReport(input());
    const a = report.aggregates;
    expect(report.weekStart).toBe('2026-12-07');
    expect(report.weekEnd).toBe('2026-12-14');
    expect(a.newLeads).toBe(0);
    expect(a.hqRoute).toBe(0);
    expect(a.followUps).toBe(0);
    expect(a.meetingsSet).toBe(0);
    expect(a.meetingsHeld).toBe(0);
    expect(a.stopRequests).toBe(0);
    expect(a.declines).toBe(0);
    expect(Object.keys(a.leadsByState)).toHaveLength(18);
    expect(Object.values(a.leadsByState).every((n) => n === 0)).toBe(true);
    expect(Object.values(a.primaryAxisCounts).every((n) => n === 0)).toBe(true);
    expect(Object.values(a.sentByChannel).every((n) => n === 0)).toBe(true);
    expect(report.retroactiveRecorded).toBe(0);
  });

  it('counts registrations, exclusions by reason, HQ routes and not-fit reasons', () => {
    const events = [
      ev('2026-12-08T10:00:00+09:00', { kind: 'registered' }),
      ev('2026-12-08T10:01:00+09:00', {
        kind: 'lead',
        event: { type: 'eligibility_evaluated', result: { status: 'excluded', reason: 'refused' } },
      }),
      ev('2026-12-08T10:02:00+09:00', {
        kind: 'lead',
        event: { type: 'eligibility_evaluated', result: { status: 'excluded', reason: 'refused' } },
      }),
      ev('2026-12-08T10:03:00+09:00', {
        kind: 'lead',
        event: { type: 'eligibility_evaluated', result: { status: 'hq_route' } },
      }),
      ev('2026-12-08T10:04:00+09:00', { kind: 'diagnosed', fit: { status: 'not_fit', reason: 'no_candidate' } }),
      ev('2026-12-08T10:05:00+09:00', {
        kind: 'diagnosed',
        fit: { status: 'not_fit', reason: 'minor_issue', primaryAxis: 'return' },
      }),
      ev('2026-12-08T10:06:00+09:00', { kind: 'diagnosed', fit: { status: 'fit', primaryAxis: 'discovery' } }),
    ];
    const a = aggregatesOf(events);
    expect(a.newLeads).toBe(1);
    expect(a.excludedByReason.refused).toBe(2);
    expect(a.excludedByReason.stop_requested).toBe(0);
    expect(a.hqRoute).toBe(1);
    expect(a.notFitByReason).toEqual({ minor_issue: 1, no_candidate: 1 });
  });

  it('counts sends by channel, follow-ups, replies by intent and declines', () => {
    const events = [
      ev('2026-12-08T09:00:00+09:00', {
        kind: 'lead',
        event: { type: 'initial_sent', channel: 'email', sentOn: '2026-12-08' },
      }),
      ev('2026-12-08T09:01:00+09:00', {
        kind: 'lead',
        event: { type: 'initial_sent', channel: 'instagram_dm', sentOn: '2026-12-08' },
      }),
      ev('2026-12-09T09:00:00+09:00', {
        kind: 'lead',
        event: { type: 'follow_up_sent', ordinal: 1, channel: 'email', sentOn: '2026-12-09' },
      }),
      ev('2026-12-10T09:00:00+09:00', {
        kind: 'lead',
        event: { type: 'reply_intent_confirmed', intent: 'interested' },
      }),
      ev('2026-12-10T09:01:00+09:00', {
        kind: 'lead',
        event: { type: 'reply_intent_confirmed', intent: 'auto_reply' },
      }),
      ev('2026-12-10T09:02:00+09:00', { kind: 'lead', event: { type: 'decline_confirmed' } }),
    ];
    const a = aggregatesOf(events);
    expect(a.sentByChannel).toEqual({ email: 1, contact_form: 0, instagram_dm: 1, phone_visit: 0 });
    expect(a.followUps).toBe(1);
    expect(a.repliesByIntent.interested).toBe(1);
    expect(a.repliesByIntent.auto_reply).toBe(1);
    expect(a.repliesByIntent.stop).toBe(0);
    expect(a.declines).toBe(1);
  });

  it('counts phone and visit contacts in sentByChannel and in follow-ups (requirements 9, 4.6)', () => {
    const events = [
      ev('2026-12-08T09:00:00+09:00', {
        kind: 'lead',
        event: { type: 'initial_sent', channel: 'phone_visit', sentOn: '2026-12-08' },
      }),
      ev('2026-12-09T09:00:00+09:00', {
        kind: 'lead',
        event: { type: 'follow_up_sent', ordinal: 1, channel: 'phone_visit', sentOn: '2026-12-09' },
      }),
    ];
    const a = aggregatesOf(events);
    expect(a.sentByChannel).toEqual({ email: 0, contact_form: 0, instagram_dm: 0, phone_visit: 1 });
    expect(a.followUps).toBe(1);
  });

  it('counts meetings, outcomes and lost reasons (meeting lost and no-progress lost)', () => {
    const events = [
      ev('2026-12-08T09:00:00+09:00', {
        kind: 'lead',
        event: { type: 'meeting_scheduled', scheduledOn: '2026-12-12' },
      }),
      ev('2026-12-08T09:01:00+09:00', { kind: 'lead', event: { type: 'meeting_held' } }),
      ev('2026-12-08T09:02:00+09:00', { kind: 'lead', event: { type: 'meeting_outcome', outcome: { result: 'won' } } }),
      ev('2026-12-08T09:03:00+09:00', {
        kind: 'lead',
        event: { type: 'meeting_outcome', outcome: { result: 'lost', reason: 'budget' } },
      }),
      ev('2026-12-08T09:04:00+09:00', {
        kind: 'lead',
        event: { type: 'meeting_outcome', outcome: { result: 'continued', nextOn: '2026-12-20' } },
      }),
      ev('2026-12-08T09:05:00+09:00', { kind: 'lead', event: { type: 'no_progress_lost', reason: 'timing' } }),
    ];
    const a = aggregatesOf(events);
    expect(a.meetingsSet).toBe(1);
    expect(a.meetingsHeld).toBe(1);
    expect(a.outcomes).toEqual({ won: 1, lost: 1, continued: 1 });
    expect(a.lostByReason.budget).toBe(1);
    expect(a.lostByReason.timing).toBe(1);
  });

  it('counts stop requests', () => {
    const events = [
      ev('2026-12-08T09:00:00+09:00', { kind: 'lead', event: { type: 'stop_requested', source: 'opt_out_page' } }),
      ev('2026-12-08T09:01:00+09:00', {
        kind: 'lead',
        event: { type: 'stop_requested', source: 'reply_classification' },
      }),
    ];
    expect(aggregatesOf(events).stopRequests).toBe(2);
  });

  it('counts leads by state and by primary axis from the week-end snapshot', () => {
    const leads: LeadSnapshot[] = [
      { leadId: 'a', state: 'Ready', primaryAxis: 'discovery' },
      { leadId: 'b', state: 'Contacted', primaryAxis: 'discovery' },
      { leadId: 'c', state: 'Engaged', primaryAxis: null },
    ];
    const a = aggregatesOf([], leads);
    expect(a.leadsByState.Ready).toBe(1);
    expect(a.leadsByState.Contacted).toBe(1);
    expect(a.leadsByState.Engaged).toBe(1);
    expect(a.leadsByState.Won).toBe(0);
    expect(a.primaryAxisCounts).toEqual({ discovery: 2, selection: 0, action: 0, return: 0 });
  });

  it('excludes events that occurred outside the week, with boundary instants', () => {
    const events = [
      ev('2026-12-13T23:59:59+09:00', { kind: 'registered' }),
      ev('2026-12-14T00:00:00+09:00', { kind: 'registered' }),
      ev('2026-12-06T23:59:59+09:00', { kind: 'registered' }),
    ];
    expect(aggregatesOf(events).newLeads).toBe(1);
  });

  it('counts a retroactive record in the next week and not in the week it occurred', () => {
    const late = ev('2026-12-09T10:00:00+09:00', { kind: 'registered' }, '2026-12-14T09:00:00+09:00');
    const finalized = { [WEEK]: '2026-12-13T18:00:00+09:00' };
    const week1 = buildWeeklyReport(input({ events: [late], finalizedAt: finalized }));
    const week2 = buildWeeklyReport(input({ weekStart: '2026-12-14', events: [late], finalizedAt: finalized }));
    expect(week1.aggregates.newLeads).toBe(0);
    expect(week2.aggregates.newLeads).toBe(1);
    expect(week2.retroactiveRecorded).toBe(1);
    expect(week1.retroactiveRecorded).toBe(0);
  });

  // Recorded two weeks after the occurrence week was confirmed: counted in the week of recording, so the
  // next week's report (which may be confirmed already) is not rewritten.
  it('counts a retroactive record in the week it was recorded when that is later than the next week', () => {
    const late = ev('2026-12-09T10:00:00+09:00', { kind: 'registered' }, '2026-12-22T09:00:00+09:00');
    const finalized = { [WEEK]: '2026-12-13T18:00:00+09:00' };
    const at = (weekStart: string) => buildWeeklyReport(input({ weekStart, events: [late], finalizedAt: finalized }));
    expect(at('2026-12-14').aggregates.newLeads).toBe(0);
    expect(at('2026-12-21').aggregates.newLeads).toBe(1);
    expect(at('2026-12-21').retroactiveRecorded).toBe(1);
  });

  it('rolls a retroactive record forward past a later week that was already confirmed before it was recorded', () => {
    const late = ev('2026-12-09T10:00:00+09:00', { kind: 'registered' }, '2026-12-20T20:00:00+09:00');
    const finalized = { [WEEK]: '2026-12-13T18:00:00+09:00', '2026-12-14': '2026-12-20T18:00:00+09:00' };
    const at = (weekStart: string) => buildWeeklyReport(input({ weekStart, events: [late], finalizedAt: finalized }));
    expect(at('2026-12-14').aggregates.newLeads).toBe(0);
    expect(at('2026-12-21').aggregates.newLeads).toBe(1);
    expect(at('2026-12-21').retroactiveRecorded).toBe(1);
  });

  it('counts a record made on the Sunday after confirmation in the next week, never in the confirmed week', () => {
    const late = ev('2026-12-09T10:00:00+09:00', { kind: 'registered' }, '2026-12-13T20:00:00+09:00');
    const finalized = { [WEEK]: '2026-12-13T18:00:00+09:00' };
    expect(buildWeeklyReport(input({ events: [late], finalizedAt: finalized })).aggregates.newLeads).toBe(0);
    expect(
      buildWeeklyReport(input({ weekStart: '2026-12-14', events: [late], finalizedAt: finalized })).aggregates.newLeads,
    ).toBe(1);
  });

  it('counts an event recorded before the week was finalized normally', () => {
    const early = ev('2026-12-09T10:00:00+09:00', { kind: 'registered' }, '2026-12-13T17:00:00+09:00');
    const report = buildWeeklyReport(input({ events: [early], finalizedAt: { [WEEK]: '2026-12-13T18:00:00+09:00' } }));
    expect(report.aggregates.newLeads).toBe(1);
    expect(report.retroactiveRecorded).toBe(0);
  });

  it('counts an event normally while the week is not yet finalized', () => {
    const late = ev('2026-12-09T10:00:00+09:00', { kind: 'registered' }, '2026-12-13T23:00:00+09:00');
    expect(buildWeeklyReport(input({ events: [late] })).aggregates.newLeads).toBe(1);
  });

  it('rejects a week start that is not a Monday', () => {
    expect(() => buildWeeklyReport(input({ weekStart: '2026-12-08' }))).toThrow();
  });
});

describe('verifyWeeklySummary (F9 numeric check)', () => {
  const limits = loadRules(rawRules).weeklyReport;
  const aggregates = aggregatesOf(
    [
      ev('2026-12-08T10:00:00+09:00', { kind: 'registered' }),
      ev('2026-12-08T10:01:00+09:00', { kind: 'registered' }),
      ev('2026-12-08T10:02:00+09:00', { kind: 'lead', event: { type: 'stop_requested', source: 'opt_out_page' } }),
    ],
    [{ leadId: 'a', state: 'Candidate', primaryAxis: 'discovery' }],
  );

  it('accepts a 3-sentence summary whose numbers all exist in the aggregates', () => {
    expect(
      verifyWeeklySummary('今週は新規2件でした。停止依頼は1件でした。送付はありません。', aggregates, limits),
    ).toBe(true);
  });

  it('accepts a 5-sentence summary (upper bound)', () => {
    expect(verifyWeeklySummary('新規2件。停止1件。候補1件。追客0件。返信0件。', aggregates, limits)).toBe(true);
  });

  it('rejects a number that is not in the aggregates', () => {
    expect(verifyWeeklySummary('新規3件でした。停止1件でした。候補1件でした。', aggregates, limits)).toBe(false);
  });

  it('rejects a summary with fewer than 3 sentences', () => {
    expect(verifyWeeklySummary('新規2件でした。停止1件でした。', aggregates, limits)).toBe(false);
  });

  it('rejects a summary with more than 5 sentences', () => {
    expect(verifyWeeklySummary('新規2件。停止1件。候補1件。追客0件。返信0件。商談0件。', aggregates, limits)).toBe(
      false,
    );
  });

  it('rejects an empty summary', () => {
    expect(verifyWeeklySummary('', aggregates, limits)).toBe(false);
  });

  it('checks full-width digits after NFKC normalization', () => {
    expect(verifyWeeklySummary('新規２件。停止１件。候補１件。', aggregates, limits)).toBe(true);
  });

  // A decimal point inside a number is not a sentence end: "1.0" is one figure, so this text has
  // 2 sentences (below the minimum of 3) and must be rejected.
  it('does not split a decimal number into two sentences', () => {
    expect(verifyWeeklySummary('新規2件でした。停止1.0件でした。', aggregates, limits)).toBe(false);
  });

  it('still counts a period that ends a sentence after a non-digit', () => {
    expect(verifyWeeklySummary('新規2件。停止1件。候補1件. 追客0件.', aggregates, limits)).toBe(true);
  });
});

describe('isWeekEnded (requirements 9: only a week that ended at Sunday 24:00 JST can be confirmed)', () => {
  it('is false during the week it belongs to, including Sunday 23:59:59 JST', () => {
    expect(isWeekEnded(WEEK, '2026-12-07T00:00:00+09:00')).toBe(false);
    expect(isWeekEnded(WEEK, '2026-12-10T09:00:00+09:00')).toBe(false);
    expect(isWeekEnded(WEEK, '2026-12-13T23:59:59+09:00')).toBe(false);
  });

  it('is true from Monday 00:00 JST, the instant Sunday 24:00 has passed', () => {
    expect(isWeekEnded(WEEK, '2026-12-14T00:00:00+09:00')).toBe(true);
    expect(isWeekEnded(WEEK, '2027-01-20T09:00:00+09:00')).toBe(true);
  });

  it('is false for a future week, even one far ahead', () => {
    expect(isWeekEnded('2026-12-14', '2026-12-10T09:00:00+09:00')).toBe(false);
    expect(isWeekEnded('2027-01-04', '2026-12-10T09:00:00+09:00')).toBe(false);
  });

  it('rejects a week start that is not a Monday', () => {
    expect(() => isWeekEnded('2026-12-08', '2026-12-20T09:00:00+09:00')).toThrow(WeeklyReportError);
  });
});

describe('buildWeeklyReport: eligible and fit judgements (issue #71, Pipeline rows)', () => {
  it('counts an eligible judgement as Eligible and a fit diagnosis as Fit, not as not-fit', () => {
    const aggregates = aggregatesOf([
      ev('2026-12-08T10:00:00+09:00', { kind: 'lead', event: { type: 'eligibility_evaluated', result: { status: 'eligible' } } }),
      ev('2026-12-08T10:00:00+09:00', { kind: 'diagnosed', fit: { status: 'fit', primaryAxis: 'discovery' } }),
    ]);
    expect(aggregates.eligible).toBe(1);
    expect(aggregates.fit).toBe(1);
    expect(aggregates.hqRoute).toBe(0);
    expect(aggregates.notFitByReason).toEqual({ minor_issue: 0, no_candidate: 0 });
  });

  it('counts Eligible and Fit only in the week of the event, and an excluded lead as not eligible', () => {
    const aggregates = aggregatesOf([
      ev('2026-12-14T00:00:00+09:00', { kind: 'lead', event: { type: 'eligibility_evaluated', result: { status: 'eligible' } } }),
      ev('2026-12-08T10:00:00+09:00', {
        kind: 'lead',
        event: { type: 'eligibility_evaluated', result: { status: 'excluded', reason: 'duplicate' } },
      }),
    ]);
    expect(aggregates.eligible).toBe(0);
    expect(aggregates.fit).toBe(0);
  });

  it('is all zero for eligible and fit in a week without activity', () => {
    const aggregates = aggregatesOf([]);
    expect(aggregates.eligible).toBe(0);
    expect(aggregates.fit).toBe(0);
  });
});
