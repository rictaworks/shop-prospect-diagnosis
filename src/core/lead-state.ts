// Lead state transitions (requirements.md 6.1, 6.2, 6.3, 16).
// Pure functions only: no Workers, D1, Hono or network code, no module-level mutable state.
// The current time is injected through `context.now`; calendar days are Asia/Tokyo (JST) days.

import type { Rules } from './config';
import {
  type CalendarDate,
  type DraftChannel,
  type Instant,
  type Lead,
  type LeadEvent,
  type LeadEventType,
  type LeadState,
  TERMINAL_LEAD_STATES,
} from './types';

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export const LEAD_TRANSITION_ERROR_CODES = [
  'invalid_transition',
  'terminal_state',
  'too_early',
  'invalid_date',
  'context_missing',
  'draft_not_sendable',
  'follow_up_channel_unavailable',
  'diagnosis_expired',
] as const;
export type LeadTransitionErrorCode = (typeof LEAD_TRANSITION_ERROR_CODES)[number];

/** Explicit failure for a rejected transition. Never silently falls back to another state. */
export class LeadTransitionError extends Error {
  readonly code: LeadTransitionErrorCode;
  readonly state: LeadState;
  readonly eventType: LeadEventType;

  constructor(code: LeadTransitionErrorCode, state: LeadState, eventType: LeadEventType) {
    super(code);
    this.name = 'LeadTransitionError';
    this.code = code;
    this.state = state;
    this.eventType = eventType;
  }
}

// ---------------------------------------------------------------------------
// JST calendar day arithmetic (6.2)
// ---------------------------------------------------------------------------

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parses a YYYY-MM-DD calendar day into a UTC midnight timestamp used only for day arithmetic. */
function parseCalendarDate(value: CalendarDate): number {
  const match = CALENDAR_DATE.exec(value);
  if (match === null) throw new RangeError('invalid_date');
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (formatCalendarDate(ms) !== value) throw new RangeError('invalid_date');
  return ms;
}

function formatCalendarDate(ms: number): CalendarDate {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The Asia/Tokyo calendar day of an instant. Uses a fixed +09:00 offset (Japan has no DST). */
export function toJstCalendarDate(now: Instant): CalendarDate {
  const ms = Date.parse(now);
  if (Number.isNaN(ms)) throw new RangeError('invalid_instant');
  return formatCalendarDate(ms + JST_OFFSET_MS);
}

/** Adds whole calendar days to a YYYY-MM-DD day. */
export function addCalendarDays(day: CalendarDate, days: number): CalendarDate {
  return formatCalendarDate(parseCalendarDate(day) + days * DAY_MS);
}

/** Whole calendar days from `from` to `to` (negative when `to` is earlier). */
export function calendarDaysBetween(from: CalendarDate, to: CalendarDate): number {
  return Math.round((parseCalendarDate(to) - parseCalendarDate(from)) / DAY_MS);
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

/** Status of the written draft that a validation or send depends on (4.5, 5.3). */
export interface DraftStatus {
  /** Diagnosis validity end: oldest observation date plus validityDays (4.5). */
  readonly diagnosisValidUntil: CalendarDate;
  /** True after the service definition changed and the unsent draft was invalidated (4.5). */
  readonly invalidated: boolean;
}

/** Contact history the caller reads from the send log. Needed for the day-gap rules. */
export interface ContactHistory {
  readonly initialChannel: DraftChannel | null;
  readonly initialSentOn: CalendarDate | null;
  readonly followUp1SentOn: CalendarDate | null;
  /** True when a follow-up channel other than the initial one is available (6.3 supplement). */
  readonly otherFollowUpChannelAvailable: boolean;
}

export interface LeadTransitionContext {
  /** Injected clock: the current instant with a JST offset. */
  readonly now: Instant;
  readonly rules: Rules;
  readonly draft?: DraftStatus | undefined;
  readonly history?: ContactHistory | undefined;
}

export interface LeadTransitionResult {
  readonly lead: Lead;
  /** Pending follow-up schedule must be cancelled (6.2 reply recorded, 6.3 stop). */
  readonly cancelFollowUp: boolean;
  /** Stopping from MeetingSet: the sales rep must be told the meeting is cancelled (6.3). */
  readonly notifyMeetingCancellation: boolean;
  /** Stopped and Declined stores go into the workspace stop ledger (6.3). */
  readonly requiresStopLedger: boolean;
}

// ---------------------------------------------------------------------------
// State groups
// ---------------------------------------------------------------------------

/** States after first contact. The duplicate lock holds while a lead is in one of them (6.2). */
export const CONTACTED_OR_LATER: readonly LeadState[] = [
  'Contacted', 'FollowedUp1', 'FollowedUp2', 'Dormant', 'Replied', 'Engaged', 'MeetingSet', 'MeetingDone',
];

export function isTerminalLeadState(state: LeadState): boolean {
  return (TERMINAL_LEAD_STATES as readonly LeadState[]).includes(state);
}

/** Terminal for lock purposes: terminal states, plus the second Dormant (6.2). */
function releasesDuplicateLock(state: LeadState, dormantCount: 0 | 1 | 2): boolean {
  return isTerminalLeadState(state) || (state === 'Dormant' && dormantCount === 2);
}

// ---------------------------------------------------------------------------
// Duplicate lock (6.2)
// ---------------------------------------------------------------------------

/**
 * Last locked day for a lead registered on `registeredOn`. The lock covers `duplicateLockDays`
 * JST calendar days including the registration day, so the last day is registration + (days - 1).
 */
export function registrationLockUntil(registeredOn: CalendarDate, rules: Rules): CalendarDate {
  return addCalendarDays(registeredOn, rules.duplicateLockDays - 1);
}

/**
 * Whether the duplicate lock is active at `now`.
 * Active while the lead is Contacted or later (until a terminal state), or while today is on or
 * before lockUntil in a pre-contact state. Terminal states release the lock.
 */
export function isDuplicateLockActive(lead: Lead, now: Instant): boolean {
  if (releasesDuplicateLock(lead.state, lead.dormantCount)) return false;
  if (CONTACTED_OR_LATER.includes(lead.state)) return true;
  if (lead.lockUntil === null) return false;
  const today = toJstCalendarDate(now);
  return calendarDaysBetween(today, lead.lockUntil) >= 0;
}

// ---------------------------------------------------------------------------
// Transition
// ---------------------------------------------------------------------------

interface Step {
  readonly state: LeadState;
  readonly nextDueOn: CalendarDate | null;
  readonly dormantCount?: 0 | 1 | 2;
  readonly cancelFollowUp?: boolean;
}

function fail(code: LeadTransitionErrorCode, lead: Lead, event: LeadEvent): never {
  throw new LeadTransitionError(code, lead.state, event.type);
}

function requireDraft(lead: Lead, event: LeadEvent, context: LeadTransitionContext, today: CalendarDate): void {
  const draft = context.draft;
  if (draft === undefined) fail('context_missing', lead, event);
  if (draft.invalidated) fail('draft_not_sendable', lead, event);
  if (calendarDaysBetween(today, draft.diagnosisValidUntil) < 0) fail('draft_not_sendable', lead, event);
}

function requireHistory(lead: Lead, event: LeadEvent, context: LeadTransitionContext): ContactHistory {
  if (context.history === undefined) fail('context_missing', lead, event);
  return context.history;
}

/** A phone or visit contact needs a diagnosis that is still valid today (4.5); it has no draft to check. */
function requireDiagnosisValid(lead: Lead, event: LeadEvent, context: LeadTransitionContext, today: CalendarDate): void {
  const status = context.draft;
  if (status === undefined) fail('context_missing', lead, event);
  if (calendarDaysBetween(today, status.diagnosisValidUntil) < 0) fail('diagnosis_expired', lead, event);
}

/** A recorded send or reply day must not be after today (JST). */
function requireNotFuture(lead: Lead, event: LeadEvent, day: CalendarDate, today: CalendarDate): void {
  if (calendarDaysBetween(today, day) > 0) fail('invalid_date', lead, event);
}

/** A scheduled meeting day must not be before today (JST). */
function requireNotPast(lead: Lead, event: LeadEvent, day: CalendarDate, today: CalendarDate): void {
  if (calendarDaysBetween(today, day) < 0) fail('invalid_date', lead, event);
}

function enterDormant(lead: Lead, today: CalendarDate, rules: Rules): Step {
  if (lead.dormantCount === 0) {
    return {
      state: 'Dormant',
      dormantCount: 1,
      nextDueOn: addCalendarDays(today, rules.dormant.reengageAfterDays),
    };
  }
  // Second Dormant: terminal, no re-engagement (6.2).
  return { state: 'Dormant', dormantCount: 2, nextDueOn: null };
}

function stepFor(lead: Lead, event: LeadEvent, context: LeadTransitionContext, today: CalendarDate): Step {
  const { rules } = context;
  const from = lead.state;
  const invalid = (): never => fail('invalid_transition', lead, event);

  switch (event.type) {
    case 'observations_or_catalog_changed':
      if (from === 'OnHold' || from === 'NotFit') return { state: 'Candidate', nextDueOn: null };
      return invalid();

    case 'eligibility_evaluated': {
      const result = event.result;
      if (from === 'Candidate') {
        if (result.status === 'on_hold') return { state: 'OnHold', nextDueOn: null };
        if (result.status === 'excluded') return { state: 'Excluded', nextDueOn: null };
        if (result.status === 'hq_route') return { state: 'HQRoute', nextDueOn: null };
        return invalid();
      }
      if (from === 'OnHold' && result.status === 'eligible') return { state: 'Candidate', nextDueOn: null };
      return invalid();
    }

    case 'diagnosed':
      if (from === 'Candidate' && event.fitStatus === 'not_fit') return { state: 'NotFit', nextDueOn: null };
      return invalid();

    case 'draft_validated':
      if (from !== 'Candidate') return invalid();
      requireDraft(lead, event, context, today);
      return { state: 'Ready', nextDueOn: null };

    case 'draft_invalidated':
      // Ready means a sendable draft exists (6.1); once its text fails F5 the lead is a Candidate again (issue 99).
      if (from !== 'Ready') return invalid();
      return { state: 'Candidate', nextDueOn: null };

    case 'initial_sent':
      if (from !== 'Ready') return invalid();
      requireDraft(lead, event, context, today);
      requireNotFuture(lead, event, event.sentOn, today);
      return { state: 'Contacted', nextDueOn: addCalendarDays(event.sentOn, rules.followUp.firstMinDays) };

    case 'follow_up_sent': {
      requireDraft(lead, event, context, today);
      requireNotFuture(lead, event, event.sentOn, today);
      const history = requireHistory(lead, event, context);
      if (event.ordinal === 1) {
        if (from !== 'Contacted' || history.initialSentOn === null) return invalid();
        if (calendarDaysBetween(history.initialSentOn, event.sentOn) < rules.followUp.firstMinDays) {
          fail('too_early', lead, event);
        }
        return { state: 'FollowedUp1', nextDueOn: addCalendarDays(event.sentOn, rules.followUp.secondMinDays) };
      }
      if (from !== 'FollowedUp1' || history.followUp1SentOn === null) return invalid();
      if (calendarDaysBetween(history.followUp1SentOn, event.sentOn) < rules.followUp.secondMinDays) {
        fail('too_early', lead, event);
      }
      return { state: 'FollowedUp2', nextDueOn: addCalendarDays(event.sentOn, rules.dormant.noReplyDays) };
    }

    case 'no_follow_up_possible': {
      if (from !== 'Contacted') return invalid();
      const history = requireHistory(lead, event, context);
      if (history.initialChannel !== 'instagram_dm' || history.otherFollowUpChannelAvailable) {
        fail('follow_up_channel_unavailable', lead, event);
      }
      if (history.initialSentOn === null) fail('context_missing', lead, event);
      if (calendarDaysBetween(history.initialSentOn, today) < rules.dormant.noReplyDays) {
        fail('too_early', lead, event);
      }
      return enterDormant(lead, today, rules);
    }

    case 'no_reply_timeout':
      if (from !== 'FollowedUp2' || lead.nextDueOn === null) return invalid();
      if (calendarDaysBetween(today, lead.nextDueOn) > 0) fail('too_early', lead, event);
      return enterDormant(lead, today, rules);

    case 'reply_recorded':
      if (from !== 'Contacted' && from !== 'FollowedUp1' && from !== 'FollowedUp2') return invalid();
      requireNotFuture(lead, event, event.recordedOn, today);
      return { state: 'Replied', nextDueOn: null, cancelFollowUp: true };

    case 'reply_intent_confirmed':
      if (from !== 'Replied') return invalid();
      if (event.intent === 'interested' || event.intent === 'question' || event.intent === 'considering') {
        return { state: 'Engaged', nextDueOn: null };
      }
      return invalid();

    case 'decline_confirmed':
      if (from !== 'Replied') return invalid();
      return { state: 'Declined', nextDueOn: null };

    case 'stop_requested':
      if (event.source === 'opt_out_page') {
        // Accepted from every non-terminal state (including OnHold, NotFit, MeetingDone), beyond the
        // section 16 diagram: requirements 6.3 says a stop request moves to Stopped "from any state".
        return { state: 'Stopped', nextDueOn: null, cancelFollowUp: true };
      }
      // Reply classification: halt follow-ups and wait for the rep to confirm (7). Stays in Replied.
      if (from !== 'Replied') return invalid();
      return { state: 'Replied', nextDueOn: null, cancelFollowUp: true };

    case 'stop_confirmed':
      if (from !== 'Replied') return invalid();
      return { state: 'Stopped', nextDueOn: null, cancelFollowUp: true };

    case 'reengage_started': {
      if (from !== 'Dormant') return invalid();
      if (lead.dormantCount !== 1) fail('invalid_transition', lead, event);
      if (lead.nextDueOn === null) return invalid();
      if (calendarDaysBetween(today, lead.nextDueOn) > 0) fail('too_early', lead, event);
      return { state: 'Candidate', nextDueOn: null, dormantCount: 1 };
    }

    case 'meeting_scheduled':
      if (from !== 'Engaged') return invalid();
      requireNotPast(lead, event, event.scheduledOn, today);
      return { state: 'MeetingSet', nextDueOn: null };

    case 'meeting_held':
      if (from !== 'MeetingSet') return invalid();
      return { state: 'MeetingDone', nextDueOn: null };

    case 'meeting_outcome': {
      if (from !== 'MeetingDone') return invalid();
      const outcome = event.outcome;
      if (outcome.result === 'won') return { state: 'Won', nextDueOn: null };
      if (outcome.result === 'lost') return { state: 'Lost', nextDueOn: null };
      requireNotPast(lead, event, outcome.nextOn, today);
      // The lead's next step is the next meeting (6.1): next_due_on carries its date.
      return { state: 'MeetingSet', nextDueOn: outcome.nextOn };
    }

    case 'no_progress_lost':
      if (from !== 'Engaged') return invalid();
      return { state: 'Lost', nextDueOn: null };

    case 'phone_visit_contacted':
      // First contact by phone or visit (4.6): from a pre-contact state, with a valid diagnosis (the brief is its source).
      if (from !== 'Candidate' && from !== 'Ready') return invalid();
      requireDiagnosisValid(lead, event, context, today);
      requireNotFuture(lead, event, event.contactedOn, today);
      return { state: 'Contacted', nextDueOn: addCalendarDays(event.contactedOn, rules.followUp.firstMinDays) };
  }
}

/**
 * Applies one lead event and returns the next lead with its next due date.
 * Throws LeadTransitionError for any transition outside the 16 state diagram, for timing rules
 * that are not yet met, and for drafts that are not sendable. The input lead is never mutated.
 */
export function transitionLead(
  lead: Lead,
  event: LeadEvent,
  context: LeadTransitionContext,
): LeadTransitionResult {
  if (isTerminalLeadState(lead.state)) fail('terminal_state', lead, event);
  const today = toJstCalendarDate(context.now);
  const step = stepFor(lead, event, context, today);

  const state = step.state;
  const dormantCount = step.dormantCount ?? lead.dormantCount;
  const releasesLock = releasesDuplicateLock(state, dormantCount);
  const next: Lead = {
    ...lead,
    state,
    nextDueOn: step.nextDueOn,
    dormantCount,
    lockUntil: releasesLock ? null : lead.lockUntil,
  };

  const stopping = state === 'Stopped';
  return {
    lead: next,
    cancelFollowUp: step.cancelFollowUp ?? false,
    notifyMeetingCancellation: stopping && lead.state === 'MeetingSet',
    requiresStopLedger: state === 'Stopped' || state === 'Declined',
  };
}
