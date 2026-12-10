// Shared contract for the daily Cron jobs (requirements 6.2, 4.5, 11.1). Pure types only.
import type { Logger } from '../logger';
import type { D1Like } from '../adapters/d1/database';
import type { Rules } from '../../core/config';
import type { CalendarDate, Instant } from '../../core/types';

export const JOB_NAMES = ['lock_release', 'follow_up_due', 'dormant', 'diagnosis_expiry'] as const;
export type JobName = (typeof JOB_NAMES)[number];

/** Everything a job needs. The clock is injected; `today` is the JST calendar day of `now`. */
export interface JobContext {
  readonly db: D1Like;
  readonly now: Instant;
  readonly today: CalendarDate;
  readonly rules: Rules;
  readonly log: Logger;
}

/** One lead that a job could not process. Only ids and an error code are kept, never contents. */
export interface LeadFailure {
  readonly job: JobName;
  readonly leadId: string;
  readonly code: string;
}

export interface JobOutcome {
  readonly job: JobName;
  /** Leads read by the job. */
  readonly scanned: number;
  /** Leads whose stored state or lock was changed. */
  readonly changed: number;
  /** Leads flagged for attention without a state change (detection only). */
  readonly flagged: number;
  readonly failures: readonly LeadFailure[];
  /** True when the batch limit stopped the scan before all matching leads were read (11.1). */
  readonly truncated: boolean;
}

/** Error code of a failure: LeadTransitionError code, else the error name. The message is not used. */
export function errorCodeOf(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : error.name;
  }
  return 'unknown';
}
