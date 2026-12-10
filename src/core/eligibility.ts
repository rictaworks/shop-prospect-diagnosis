// F1 eligibility check (requirements.md 4.2). Pure: no Workers, D1, Hono or network code.
// Rules are evaluated top to bottom and the first match is returned. Unconfirmed is never "no".
import type {
  CalendarDate,
  EligibilityItemId,
  EligibilityResult,
  Observation,
  ObservationSet,
  TriState,
  TriStateAnswer,
  Url,
} from './types';

export interface EligibilityInput {
  /** Normalized store identity (see resolveStoreUrl in url.ts). */
  readonly storeUrl: Url;
  /** Normalized URLs of stores in the workspace stop ledger (rule 1). */
  readonly stopLedgerUrls: readonly Url[];
  /** Normalized URLs of stores with a confirmed decline (rule 2). */
  readonly refusedUrls: readonly Url[];
  /** Lock held by another sales rep for this store in the same workspace, or null (rule 5). */
  readonly otherRepLock: { readonly lockedOn: CalendarDate } | null;
  /** config/rules.json duplicateLockDays. */
  readonly lockDays: number;
  /** Today in Asia/Tokyo, YYYY-MM-DD. */
  readonly today: CalendarDate;
  readonly observations: Pick<ObservationSet, EligibilityItemId>;
}

const ELIGIBILITY_ITEMS: readonly EligibilityItemId[] = ['E1', 'E2', 'E3'];
const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/** Maps an observation to yes, no or unconfirmed. Unconfirmed is never read as no. */
export function triStateOf<V extends TriStateAnswer>(observation: Observation<V>): TriState {
  return observation.status === 'confirmed' ? observation.value : 'unconfirmed';
}

function toUtcDay(date: CalendarDate): number {
  const match = CALENDAR_DATE.exec(date);
  if (match === null) throw new RangeError('invalid_date');
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const time = Date.UTC(year, month - 1, day);
  const check = new Date(time);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new RangeError('invalid_date');
  }
  return time / MS_PER_DAY;
}

/** A lock is in force for lockDays days counted from lockedOn (day 0). */
function isLockActive(lockedOnDay: number, todayDay: number, lockDays: number): boolean {
  return todayDay - lockedOnDay < lockDays;
}

/** Returns the eligibility result for one store, applying the 4.2 rules in order. */
export function checkEligibility(input: EligibilityInput): EligibilityResult {
  const { observations } = input;
  const todayDay = toUtcDay(input.today);
  const e1 = triStateOf(observations.E1);
  const e2 = triStateOf(observations.E2);
  const e3 = triStateOf(observations.E3);

  if (input.stopLedgerUrls.includes(input.storeUrl)) {
    return { status: 'excluded', reason: 'stop_requested' };
  }
  if (input.refusedUrls.includes(input.storeUrl)) {
    return { status: 'excluded', reason: 'refused' };
  }
  if (e2 === 'yes') {
    return { status: 'excluded', reason: 'closed_or_long_leave' };
  }
  if (e1 === 'yes') {
    return { status: 'excluded', reason: 'solicitation_refused' };
  }
  if (
    input.otherRepLock !== null &&
    isLockActive(toUtcDay(input.otherRepLock.lockedOn), todayDay, input.lockDays)
  ) {
    return { status: 'excluded', reason: 'duplicate' };
  }
  if (e3 === 'yes') {
    return { status: 'hq_route' };
  }

  const states: Readonly<Record<EligibilityItemId, TriState>> = { E1: e1, E2: e2, E3: e3 };
  const unconfirmed = ELIGIBILITY_ITEMS.filter((item) => states[item] === 'unconfirmed');
  const [first, ...rest] = unconfirmed;
  if (first !== undefined) {
    return { status: 'on_hold', unconfirmedItems: [first, ...rest] };
  }
  return { status: 'eligible' };
}
