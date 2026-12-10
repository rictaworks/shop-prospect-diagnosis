// Shared D1 access helpers for the repository adapters (requirements 12, 11.4).
// The D1 binding is injected per call; nothing here holds module-level state.
// Errors from D1 are not caught: they reach the caller as exceptions.
import type { Axis, EligibilityResult, Fit, LostReason, OptOutSource } from '../../../core/types';

/** The subset of the Cloudflare D1 prepared-statement API used by the adapters. */
export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ readonly results: T[] }>;
  run(): Promise<unknown>;
}

/** The subset of the Cloudflare D1 database API used by the adapters. */
export interface D1Like {
  prepare(query: string): D1Statement;
  batch(statements: D1Statement[]): Promise<unknown[]>;
}

const JST_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?\+09:00$/;
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Accepts only JST (+09:00) ISO 8601 instants. Date arithmetic is left to Core. */
export function assertJstInstant(value: string, field: string): string {
  if (typeof value !== 'string' || !JST_INSTANT.test(value)) {
    throw new TypeError(`${field}:not_jst_instant`);
  }
  return value;
}

/** Accepts only YYYY-MM-DD calendar days in JST. */
export function assertCalendarDate(value: string, field: string): string {
  if (typeof value !== 'string' || !CALENDAR_DATE.test(value)) {
    throw new TypeError(`${field}:not_calendar_date`);
  }
  return value;
}

export function assertOptionalCalendarDate(value: string | null, field: string): string | null {
  return value === null ? null : assertCalendarDate(value, field);
}

/** Stored JSON text. Only the caller-built, closed value shapes are passed here. */
export function toJson(value: unknown): string {
  return JSON.stringify(value);
}

export function fromJson<T>(text: string): T {
  return JSON.parse(text) as T;
}

// Stored enumerations (0001_init.sql) differ from the Core names in three places.
// The mapping lives here only, so Core names never leak into SQL and stored names never leak into Core.

const AXIS_TO_DB: Readonly<Record<Axis, string>> = {
  discovery: 'discovery',
  selection: 'selection',
  action: 'action',
  return: 'repeat',
};
const AXIS_FROM_DB: Readonly<Record<string, Axis>> = {
  discovery: 'discovery',
  selection: 'selection',
  action: 'action',
  repeat: 'return',
};

export function axisToDb(axis: Axis): string {
  return AXIS_TO_DB[axis];
}

export function axisFromDb(value: string): Axis {
  const axis = AXIS_FROM_DB[value];
  if (axis === undefined) throw new TypeError(`unknown_stored_axis:${value}`);
  return axis;
}

const LOST_REASON_TO_DB: Readonly<Record<LostReason, string>> = {
  budget: 'budget',
  timing: 'timing',
  doubt_about_effect: 'doubts_on_effect',
  existing_vendor: 'existing_vendor',
  not_seen_as_issue: 'no_issue_felt',
  other: 'other',
};
const LOST_REASON_FROM_DB: Readonly<Record<string, LostReason>> = Object.fromEntries(
  Object.entries(LOST_REASON_TO_DB).map(([core, db]) => [db, core as LostReason]),
);

export function lostReasonToDb(reason: LostReason): string {
  return LOST_REASON_TO_DB[reason];
}

export function lostReasonFromDb(value: string): LostReason {
  const reason = LOST_REASON_FROM_DB[value];
  if (reason === undefined) throw new TypeError(`unknown_stored_lost_reason:${value}`);
  return reason;
}

const OPT_OUT_SOURCE_TO_DB: Readonly<Record<OptOutSource, string>> = {
  opt_out_page: 'opt_out_page',
  reply_classification: 'reply',
};
const OPT_OUT_SOURCE_FROM_DB: Readonly<Record<string, OptOutSource>> = {
  opt_out_page: 'opt_out_page',
  reply: 'reply_classification',
};

export function optOutSourceToDb(source: OptOutSource): string {
  return OPT_OUT_SOURCE_TO_DB[source];
}

export function optOutSourceFromDb(value: string): OptOutSource {
  const source = OPT_OUT_SOURCE_FROM_DB[value];
  if (source === undefined) throw new TypeError(`unknown_stored_opt_out_source:${value}`);
  return source;
}

/** Fit is stored as one of three labels plus primary_axis. */
export function fitToDb(fit: Fit): { fit: string; primaryAxis: Axis | null } {
  if (fit.status === 'fit') return { fit: 'fit', primaryAxis: fit.primaryAxis };
  if (fit.reason === 'minor_issue') return { fit: 'not_fit_low', primaryAxis: fit.primaryAxis };
  return { fit: 'not_fit_unresolvable', primaryAxis: null };
}

export function fitFromDb(stored: string, primaryAxis: string | null): Fit {
  if (stored === 'fit' && primaryAxis !== null) return { status: 'fit', primaryAxis: axisFromDb(primaryAxis) };
  if (stored === 'not_fit_low' && primaryAxis !== null) {
    return { status: 'not_fit', reason: 'minor_issue', primaryAxis: axisFromDb(primaryAxis) };
  }
  if (stored === 'not_fit_unresolvable') return { status: 'not_fit', reason: 'no_candidate' };
  throw new TypeError(`unknown_stored_fit:${stored}`);
}

const ELIGIBILITY_STATUSES: readonly EligibilityResult['status'][] = ['eligible', 'on_hold', 'excluded', 'hq_route'];

export function eligibilityStatusOf(value: string | null): EligibilityResult['status'] | null {
  if (value === null) return null;
  if (!(ELIGIBILITY_STATUSES as readonly string[]).includes(value)) {
    throw new TypeError(`unknown_stored_eligibility:${value}`);
  }
  return value as EligibilityResult['status'];
}

/** Thrown when a write names a row that does not belong to the given workspace (requirements 2). */
export class NotInWorkspaceError extends Error {
  constructor(
    readonly entity: string,
    id: string,
  ) {
    super(`${entity}_not_in_workspace:${id}`);
    this.name = 'NotInWorkspaceError';
  }
}

/** True for the refusal of a recipient who is not an active member of the workspace (a Rep who left). */
export function isNotActiveMember(error: unknown): boolean {
  return error instanceof NotInWorkspaceError && error.entity === 'member';
}
