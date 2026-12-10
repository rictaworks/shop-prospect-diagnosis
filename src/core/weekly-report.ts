// F9: weekly report aggregation (requirements.md 9). Counting and the numeric check of the summary are
// code; the summary text itself comes from the WeeklyNarrativeWriter port (Gemini, BYOK) in the adapter.
// Week = Monday 00:00 to next Monday 00:00 in Asia/Tokyo (exclusive end, i.e. Sunday 24:00).
import {
  AXES,
  DRAFT_CHANNELS,
  ELIGIBILITY_EXCLUSION_REASONS,
  LEAD_STATES,
  LOST_REASONS,
  REPLY_INTENTS,
  MEETING_RESULTS,
  type Axis,
  type CalendarDate,
  type Fit,
  type Instant,
  type LeadEvent,
  type LeadState,
  type WeeklyAggregates,
} from './types';

/** Sentence-count limits of the summary (requirements.md 9), supplied from config/rules.json (weeklyReport). */
export interface SummaryLimits {
  readonly summaryMinSentences: number;
  readonly summaryMaxSentences: number;
}

const DAY_MS = 86_400_000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?\+09:00$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MONDAY = 1;

export type WeeklyReportErrorCode = 'invalid_instant' | 'invalid_date' | 'not_monday';

/** Thrown for malformed input (instant without the JST offset, non-Monday week start). */
export class WeeklyReportError extends Error {
  readonly code: WeeklyReportErrorCode;

  constructor(code: WeeklyReportErrorCode) {
    super(code);
    this.name = 'WeeklyReportError';
    this.code = code;
  }
}

/** What an event adds to the report. Fit is kept whole so that the not-fit reason can be counted. */
export type WeeklyPayload =
  | { readonly kind: 'registered' }
  | { readonly kind: 'diagnosed'; readonly fit: Fit }
  | { readonly kind: 'lead'; readonly event: Exclude<LeadEvent, { readonly type: 'diagnosed' }> };

/** One recorded event. `occurredAt` is when it happened, `recordedAt` when the rep entered it. */
export interface WeeklyEventRecord {
  readonly leadId: string;
  readonly occurredAt: Instant;
  readonly recordedAt: Instant;
  readonly payload: WeeklyPayload;
}

/** Lead state and primary axis as of the end of the week (supplied by the caller). */
export interface LeadSnapshot {
  readonly leadId: string;
  readonly state: LeadState;
  readonly primaryAxis: Axis | null;
}

export interface WeeklyInput {
  /** Monday of the target week, YYYY-MM-DD (JST). */
  readonly weekStart: CalendarDate;
  readonly events: readonly WeeklyEventRecord[];
  readonly leads: readonly LeadSnapshot[];
  /** Finalization instant of each week already reported, keyed by its Monday. Absent = not finalized. */
  readonly finalizedAt: Readonly<Record<CalendarDate, Instant>>;
}

export interface WeeklyReport {
  readonly weekStart: CalendarDate;
  /** Exclusive end: the next Monday. */
  readonly weekEnd: CalendarDate;
  readonly aggregates: WeeklyAggregates;
  /** Retroactive records (recorded after their week was finalized) counted in this week. */
  readonly retroactiveRecorded: number;
}

function instantMs(value: Instant): number {
  if (!INSTANT_PATTERN.test(value)) throw new WeeklyReportError('invalid_instant');
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) throw new WeeklyReportError('invalid_instant');
  return ms;
}

function assertCalendarDate(value: CalendarDate): void {
  if (!DATE_PATTERN.test(value)) throw new WeeklyReportError('invalid_date');
  const ms = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== value) {
    throw new WeeklyReportError('invalid_date');
  }
}

/** Calendar-day arithmetic on a YYYY-MM-DD date. */
export function addDays(date: CalendarDate, days: number): CalendarDate {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function weekdayOf(date: CalendarDate): number {
  return new Date(Date.parse(`${date}T00:00:00Z`)).getUTCDay();
}

/** Monday (YYYY-MM-DD, JST) of the week that contains the instant. Asia/Tokyo has no DST, so a fixed offset is exact. */
export function jstWeekStart(instant: Instant): CalendarDate {
  const jstWallClockMs = instantMs(instant) + JST_OFFSET_MS;
  const date = new Date(jstWallClockMs).toISOString().slice(0, 10);
  const daysSinceMonday = (new Date(jstWallClockMs).getUTCDay() + 6) % 7;
  return addDays(date, -daysSinceMonday);
}

/**
 * True only once the week has ended: at or after its Sunday 24:00 JST, which is the next Monday 00:00 JST.
 * A week in progress and a future week are not ended, so their report cannot be confirmed yet (requirements 9).
 */
export function isWeekEnded(weekStart: CalendarDate, now: Instant): boolean {
  assertCalendarDate(weekStart);
  if (weekdayOf(weekStart) !== MONDAY) throw new WeeklyReportError('not_monday');
  return weekStart < jstWeekStart(now);
}

/**
 * The week whose report counts this event. An event recorded after its occurrence week was finalized
 * is a retroactive record and is counted in the following week, or in the week it was recorded if later.
 */
function countedWeekOf(
  record: WeeklyEventRecord,
  finalizedAt: Readonly<Record<CalendarDate, Instant>>,
): { readonly week: CalendarDate; readonly retroactive: boolean } {
  const home = jstWeekStart(record.occurredAt);
  const finalized = finalizedAt[home];
  if (finalized !== undefined && instantMs(record.recordedAt) > instantMs(finalized)) {
    // Never the confirmed week itself, and the week of recording when that is later. Weeks that were
    // already confirmed before this record was made are skipped: the first unconfirmed week counts it.
    const recordedWeek = jstWeekStart(record.recordedAt);
    const next = addDays(home, 7);
    // ISO dates compare correctly as text.
    let week = recordedWeek > next ? recordedWeek : next;
    for (;;) {
      const weekFinalized = finalizedAt[week];
      if (weekFinalized === undefined || instantMs(record.recordedAt) <= instantMs(weekFinalized)) break;
      week = addDays(week, 7);
    }
    return { week, retroactive: true };
  }
  return { week: home, retroactive: false };
}

function zeroed<K extends string>(keys: readonly K[]): Record<K, number> {
  const out = {} as Record<K, number>;
  for (const key of keys) out[key] = 0;
  return out;
}

function createCounts() {
  return {
    newLeads: 0,
    eligible: 0,
    fit: 0,
    excludedByReason: zeroed(ELIGIBILITY_EXCLUSION_REASONS),
    hqRoute: 0,
    notFitByReason: zeroed(['minor_issue', 'no_candidate'] as const),
    sentByChannel: zeroed(DRAFT_CHANNELS),
    followUps: 0,
    repliesByIntent: zeroed(REPLY_INTENTS),
    meetingsSet: 0,
    meetingsHeld: 0,
    outcomes: zeroed(MEETING_RESULTS),
    lostByReason: zeroed(LOST_REASONS),
    stopRequests: 0,
    declines: 0,
    leadsByState: zeroed(LEAD_STATES),
    primaryAxisCounts: zeroed(AXES),
  };
}

type Counts = ReturnType<typeof createCounts>;

function applyPayload(counts: Counts, payload: WeeklyPayload): void {
  if (payload.kind === 'registered') {
    counts.newLeads += 1;
    return;
  }
  if (payload.kind === 'diagnosed') {
    if (payload.fit.status === 'fit') counts.fit += 1;
    if (payload.fit.status === 'not_fit') counts.notFitByReason[payload.fit.reason] += 1;
    return;
  }
  const event = payload.event;
  switch (event.type) {
    case 'eligibility_evaluated':
      if (event.result.status === 'eligible') counts.eligible += 1;
      if (event.result.status === 'excluded') counts.excludedByReason[event.result.reason] += 1;
      if (event.result.status === 'hq_route') counts.hqRoute += 1;
      return;
    case 'initial_sent':
      counts.sentByChannel[event.channel] += 1;
      return;
    case 'follow_up_sent':
      counts.followUps += 1;
      return;
    case 'reply_intent_confirmed':
      counts.repliesByIntent[event.intent] += 1;
      return;
    case 'meeting_scheduled':
      counts.meetingsSet += 1;
      return;
    case 'meeting_held':
      counts.meetingsHeld += 1;
      return;
    case 'meeting_outcome':
      counts.outcomes[event.outcome.result] += 1;
      if (event.outcome.result === 'lost') counts.lostByReason[event.outcome.reason] += 1;
      return;
    case 'no_progress_lost':
      counts.lostByReason[event.reason] += 1;
      return;
    case 'stop_requested':
      counts.stopRequests += 1;
      return;
    case 'decline_confirmed':
      counts.declines += 1;
      return;
    default:
      return;
  }
}

/** Aggregates one week from its events and the end-of-week lead snapshot. A week without activity is all zero. */
export function buildWeeklyReport(input: WeeklyInput): WeeklyReport {
  assertCalendarDate(input.weekStart);
  if (weekdayOf(input.weekStart) !== MONDAY) throw new WeeklyReportError('not_monday');
  const weekEnd = addDays(input.weekStart, 7);

  const counts = createCounts();
  let retroactiveRecorded = 0;
  for (const record of input.events) {
    const counted = countedWeekOf(record, input.finalizedAt);
    if (counted.week !== input.weekStart) continue;
    if (counted.retroactive) retroactiveRecorded += 1;
    applyPayload(counts, record.payload);
  }
  for (const lead of input.leads) {
    counts.leadsByState[lead.state] += 1;
    if (lead.primaryAxis !== null) counts.primaryAxisCounts[lead.primaryAxis] += 1;
  }

  return { weekStart: input.weekStart, weekEnd, aggregates: counts, retroactiveRecorded };
}

function numbersIn(value: unknown): number[] {
  if (typeof value === 'number') return [value];
  if (typeof value === 'object' && value !== null) {
    return Object.values(value as Record<string, unknown>).flatMap(numbersIn);
  }
  return [];
}

/**
 * True only when the summary sentence count is within `limits` and every number in it (after NFKC normalization)
 * is a value present in the aggregates. Any other summary is false.
 */
export function verifyWeeklySummary(summary: string, aggregates: WeeklyAggregates, limits: SummaryLimits): boolean {
  const text = summary.normalize('NFKC');
  // A '.' with a digit on both sides (e.g. "3.5") is part of a number, not a sentence end.
  const sentences = text
    .split(/[。!?\n]+|(?<!\d)\.|\.(?!\d)/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
  if (sentences.length < limits.summaryMinSentences || sentences.length > limits.summaryMaxSentences) return false;

  const allowed = new Set(numbersIn(aggregates));
  const figures = text.match(/\d+/g) ?? [];
  return figures.every((figure) => allowed.has(Number(figure)));
}
