// F2 diagnose (requirements.md 4.3, 4.4, 4.5): per-axis severity, main issue, service fit, validity.
// Pure: the caller passes the observations, rules, service catalog and base date. This module never
// reads the clock, the network or storage. An unconfirmed observation never matches a rule.
import type { Rules } from './config';
import {
  AXES,
  OBSERVATION_ITEM_IDS,
  type Axis,
  type AxisAssessment,
  type AxisSeverity,
  type CalendarDate,
  type ConfirmedObservation,
  type Diagnosis,
  type EvidenceRef,
  type Fit,
  type Industry,
  type ObservationItemId,
  type ObservationSet,
  type ObservationValueMap,
  type ServiceCatalog,
  type Severity,
} from './types';

/** Thrown when a diagnosis cannot be computed from the given input. The message is a code, not user text. */
export class DiagnoseError extends Error {
  readonly code: 'invalid_date' | 'no_confirmed_observation';

  constructor(code: 'invalid_date' | 'no_confirmed_observation') {
    super(code);
    this.name = 'DiagnoseError';
    this.code = code;
  }
}

export interface AxisAssessmentDetail extends AxisAssessment {
  /** Value, evidence URL and observation date of every observation cited by the matched rules. */
  readonly evidenceRefs: readonly EvidenceRef[];
}

export interface DiagnosisDetail extends Omit<Diagnosis, 'axes'> {
  readonly axes: { readonly [A in Axis]: AxisAssessmentDetail };
}

export type DiagnoseOutcome =
  | { readonly status: 'valid'; readonly diagnosis: DiagnosisDetail }
  | { readonly status: 'expired'; readonly diagnosedOn: CalendarDate; readonly validUntil: CalendarDate };

export interface DiagnoseInput {
  readonly observations: ObservationSet;
  readonly industry: Industry;
  readonly catalog: ServiceCatalog;
  /** Base date of the diagnosis (JST calendar date). Passed in; never read from the clock. */
  readonly diagnosedOn: CalendarDate;
  readonly rules: Rules;
}

const MS_PER_DAY = 86_400_000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SEVERITY_RANK: Readonly<Record<Severity, number>> = { none: 0, low: 1, medium: 2, high: 3 };

/** Days since the epoch for a YYYY-MM-DD date. Rejects malformed and impossible dates. */
function dayNumber(date: CalendarDate): number {
  if (!DATE_PATTERN.test(date)) throw new DiagnoseError('invalid_date');
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== date) {
    throw new DiagnoseError('invalid_date');
  }
  return ms / MS_PER_DAY;
}

/** Days from one YYYY-MM-DD date to another (to minus from). Rejects malformed and impossible dates. */
export function daysBetween(from: CalendarDate, to: CalendarDate): number {
  return dayNumber(to) - dayNumber(from);
}

function addDays(date: CalendarDate, days: number): CalendarDate {
  return new Date((dayNumber(date) + days) * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Returns the observation only when it is confirmed. Unconfirmed yields undefined, never a "no". */
function confirmed<K extends ObservationItemId>(
  set: ObservationSet,
  id: K,
): ConfirmedObservation<ObservationValueMap[K]> | undefined {
  const observation = set[id];
  return observation.status === 'confirmed' ? (observation as ConfirmedObservation<ObservationValueMap[K]>) : undefined;
}

function formatValue(value: unknown): string {
  return Array.isArray(value) ? value.join(', ') : String(value);
}

function refOf<K extends ObservationItemId>(
  id: K,
  observation: ConfirmedObservation<ObservationValueMap[K]>,
): EvidenceRef {
  return {
    itemId: id,
    value: formatValue(observation.value),
    evidenceUrl: observation.evidenceUrl,
    observedOn: observation.observedOn,
  };
}

/** One rule that matched on an axis. */
interface Hit {
  readonly severity: Severity;
  readonly refs: readonly EvidenceRef[];
}

/** Result of reading one axis: either the required observations are missing, or the matched rules. */
type AxisRead = { readonly complete: false } | { readonly complete: true; readonly hits: readonly Hit[] };

const INCOMPLETE: AxisRead = { complete: false };

function complete(hits: readonly Hit[]): AxisRead {
  return { complete: true, hits };
}

/** Median of a non-empty list. Throws for an empty list, since no median exists. */
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle];
  if (upper === undefined) throw new DiagnoseError('no_confirmed_observation');
  if (sorted.length % 2 === 1) return upper;
  const lower = sorted[middle - 1];
  if (lower === undefined) throw new DiagnoseError('no_confirmed_observation');
  return (lower + upper) / 2;
}

/**
 * True when the comparison counts (C3) allow a comparison: at least comparisonMinimumCount stores and at least one
 * count above zero (requirements.md 4.3). Shared by the diagnosis and the message validation.
 */
export function isComparable(counts: readonly number[], rules: Rules): boolean {
  return counts.length >= rules.severity.selection.comparisonMinimumCount && counts.some((count) => count > 0);
}

function readDiscovery(set: ObservationSet, rules: Rules): AxisRead {
  const rule = rules.severity.discovery;
  const d1 = confirmed(set, 'D1');
  const d2 = confirmed(set, 'D2');
  const d3 = confirmed(set, 'D3');
  const confirmedCount = [d1, d2, d3].filter((item) => item !== undefined).length;
  if (confirmedCount < rule.minimumConfirmedItems) return INCOMPLETE;

  const hits: Hit[] = [];
  if (d1 !== undefined && d1.value === 'no') hits.push({ severity: 'high', refs: [refOf('D1', d1)] });
  if (d2 !== undefined && d2.value < rule.minimumPhotoCount) hits.push({ severity: 'medium', refs: [refOf('D2', d2)] });
  if (d3 !== undefined && d3.value === 'no') hits.push({ severity: 'medium', refs: [refOf('D3', d3)] });

  // D4 is judged against the date of its own observation (観察日).
  const d4 = confirmed(set, 'D4');
  if (d4 !== undefined) {
    const daysBefore = daysBetween(d4.value, d4.observedOn);
    if (daysBefore >= rule.staleInstagramDays) hits.push({ severity: 'medium', refs: [refOf('D4', d4)] });
  }
  return complete(hits);
}

function readSelection(set: ObservationSet, rules: Rules): AxisRead {
  const rule = rules.severity.selection;
  // An unconfirmed C3 leaves the comparison unevaluated; C2 alone can still decide the axis (4.3).
  const c3 = confirmed(set, 'C3');
  const comparable = c3 !== undefined && isComparable(c3.value, rules);
  const hits: Hit[] = [];

  if (c3 !== undefined && comparable) {
    const c1 = confirmed(set, 'C1');
    if (c1 === undefined) return INCOMPLETE;
    const medianCount = median(c3.value);
    // Compare as c1 * 100 against median * percent so the boundaries (exactly 50% and 80%) stay exact.
    const refs = [refOf('C1', c1), refOf('C3', c3)];
    if (c1.value * 100 < medianCount * rule.reviewRatioHighBelowPercent) {
      hits.push({ severity: 'high', refs });
    } else if (c1.value * 100 < medianCount * rule.reviewRatioMediumBelowPercent) {
      hits.push({ severity: 'medium', refs });
    }
  }

  const c2 = confirmed(set, 'C2');
  if (c2 !== undefined) {
    if (c2.value <= rule.ownerReplyMaxCount) hits.push({ severity: 'medium', refs: [refOf('C2', c2)] });
  } else if (!comparable) {
    // C2 is the only rule available when the comparison is impossible.
    return INCOMPLETE;
  }
  return complete(hits);
}

function readAction(set: ObservationSet, rules: Rules, industry: Industry): AxisRead {
  const a1 = confirmed(set, 'A1');
  if (a1 === undefined) return INCOMPLETE;

  const hits: Hit[] = [];
  if (a1.value === 'no') {
    hits.push({ severity: rules.severity.action.bookingMissingSeverity[industry], refs: [refOf('A1', a1)] });
  }
  const a2 = confirmed(set, 'A2');
  const a3 = confirmed(set, 'A3');
  if (a2 !== undefined && a3 !== undefined && a2.value === 'yes' && a3.value === 'no') {
    hits.push({ severity: 'medium', refs: [refOf('A2', a2), refOf('A3', a3)] });
  }
  return complete(hits);
}

function readReturn(set: ObservationSet): AxisRead {
  const r1 = confirmed(set, 'R1');
  if (r1 === undefined) return INCOMPLETE;
  const hits: Hit[] = r1.value === 'no' ? [{ severity: 'medium', refs: [refOf('R1', r1)] }] : [];
  return complete(hits);
}

/** Highest severity of the matched rules; "none" when no rule matched; cannot_assess when incomplete. */
function toAssessment(axis: Axis, read: AxisRead): AxisAssessmentDetail {
  if (!read.complete) return { axis, severity: 'cannot_assess', evidence: [], evidenceRefs: [] };
  let severity: Severity = 'none';
  for (const hit of read.hits) {
    if (SEVERITY_RANK[hit.severity] > SEVERITY_RANK[severity]) severity = hit.severity;
  }
  const evidenceRefs = read.hits.flatMap((hit) => hit.refs);
  const evidence = [...new Set(evidenceRefs.map((ref) => ref.itemId))];
  return { axis, severity: severity as AxisSeverity, evidence, evidenceRefs };
}

/** 4.4: the candidate with the highest severity (ties broken by service priority) is the main issue. */
function decideFit(axes: { readonly [A in Axis]: AxisAssessmentDetail }, catalog: ServiceCatalog): Fit {
  const candidates = catalog.filter((service) => axes[service.axis].severity !== 'cannot_assess');
  if (candidates.length === 0) return { status: 'not_fit', reason: 'no_candidate' };

  const ranked = [...candidates].sort((a, b) => {
    const bySeverity =
      SEVERITY_RANK[axes[b.axis].severity as Severity] - SEVERITY_RANK[axes[a.axis].severity as Severity];
    if (bySeverity !== 0) return bySeverity;
    if (a.priority !== b.priority) return a.priority - b.priority;
    return AXES.indexOf(a.axis) - AXES.indexOf(b.axis);
  });
  const top = ranked[0];
  if (top === undefined) return { status: 'not_fit', reason: 'no_candidate' };

  const topSeverity = axes[top.axis].severity as Severity;
  // Another candidate with the same severity means the service priority decided the main issue (4.4 step 3).
  const second = ranked[1];
  const decidedByPriority =
    second !== undefined && axes[second.axis].severity === topSeverity ? { decidedByPriority: true as const } : {};
  if (SEVERITY_RANK[topSeverity] >= SEVERITY_RANK.medium) {
    return { status: 'fit', primaryAxis: top.axis, ...decidedByPriority };
  }
  return { status: 'not_fit', reason: 'minor_issue', primaryAxis: top.axis, ...decidedByPriority };
}

/** 4.5: the oldest confirmed observation date across all items. Undefined when nothing is confirmed. */
function oldestConfirmedDate(set: ObservationSet): CalendarDate | undefined {
  let oldest: CalendarDate | undefined;
  for (const id of OBSERVATION_ITEM_IDS) {
    const observation = set[id];
    if (observation.status !== 'confirmed') continue;
    dayNumber(observation.observedOn);
    if (oldest === undefined || observation.observedOn < oldest) oldest = observation.observedOn;
  }
  return oldest;
}

/**
 * F2 diagnosis. Returns the per-axis assessment and the main issue, or an expired outcome when the
 * base date is past the validity period. Throws DiagnoseError for a malformed date or when no
 * observation is confirmed (no validity period can be derived).
 */
export function diagnose(input: DiagnoseInput): DiagnoseOutcome {
  const { observations: set, industry, catalog, diagnosedOn, rules } = input;
  dayNumber(diagnosedOn);

  const oldest = oldestConfirmedDate(set);
  if (oldest === undefined) throw new DiagnoseError('no_confirmed_observation');
  const validUntil = addDays(oldest, rules.diagnosis.validityDays);
  if (dayNumber(diagnosedOn) > dayNumber(validUntil)) {
    return { status: 'expired', diagnosedOn, validUntil };
  }

  const axes = {
    discovery: toAssessment('discovery', readDiscovery(set, rules)),
    selection: toAssessment('selection', readSelection(set, rules)),
    action: toAssessment('action', readAction(set, rules, industry)),
    return: toAssessment('return', readReturn(set)),
  };

  return {
    status: 'valid',
    diagnosis: {
      industry,
      diagnosedOn,
      validUntil,
      axes,
      fit: decideFit(axes, catalog),
    },
  };
}
