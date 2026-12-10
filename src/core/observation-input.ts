// Observation input (requirements.md 4.1): turns the submitted checklist into an ObservationSet.
// Every item is a value with its evidence URL and observed date, or unconfirmed. An absent, empty or
// "unconfirmed" answer is unconfirmed and is never read as "no" (4.1). Pure: no Workers, D1 or Hono.
import { checkEvidenceUrl, type EvidencePolicy } from './evidence-url';
import {
  MAIL_SOURCES,
  OBSERVATION_ITEM_IDS,
  type CalendarDate,
  type MailSource,
  type Observation,
  type ObservationItemId,
  type ObservationSet,
} from './types';

/** One item as submitted. `answer` holds the choice of tri-state and mail-source items. */
export interface RawObservationField {
  readonly answer: string;
  readonly value: string;
  readonly evidenceUrl: string;
  readonly observedOn: string;
}

export type RawObservationInput = { readonly [K in ObservationItemId]?: RawObservationField };

export const OBSERVATION_INPUT_ERROR_CODES = [
  'value_invalid',
  'evidence_missing',
  'evidence_url_rejected',
  'observed_on_invalid',
  'observed_on_future',
] as const;
export type ObservationInputErrorCode = (typeof OBSERVATION_INPUT_ERROR_CODES)[number];

/** The first problem found for one item. The code is a copy key suffix, never user text. */
export interface ObservationInputError {
  readonly itemId: ObservationItemId;
  readonly code: ObservationInputErrorCode;
}

export interface ObservationInputLimits {
  /** Largest whole number accepted for a count (D2, C1). */
  readonly maxCount: number;
  /** Largest number of comparison stores accepted in C3. */
  readonly comparisonMaxCount: number;
}

export interface ObservationParseContext {
  readonly policy: EvidencePolicy;
  /** Today in Asia/Tokyo. Observed dates after it are refused. */
  readonly today: CalendarDate;
  readonly limits: ObservationInputLimits;
}

export type ObservationParse =
  | { readonly ok: true; readonly set: ObservationSet }
  | { readonly ok: false; readonly errors: readonly ObservationInputError[] };

const TRI_STATE_ITEMS: readonly ObservationItemId[] = [
  'E1',
  'E2',
  'E3',
  'M2',
  'M3',
  'D1',
  'D3',
  'A1',
  'A2',
  'A3',
  'R1',
];
const COUNT_ITEMS: readonly ObservationItemId[] = ['D2', 'C1', 'C2'];
const OWNER_REPLY_MAX = 10;
const UNCONFIRMED = 'unconfirmed';
const WHOLE_NUMBER = /^\d+$/;
const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Form field name of one part of one item, e.g. answer_E1, value_D2, url_D2, date_D2. */
export function observationFieldName(part: 'answer' | 'value' | 'url' | 'date', itemId: ObservationItemId): string {
  return `${part}_${itemId}`;
}

/** True for a real YYYY-MM-DD calendar day (rejects 2026-02-30). */
export function isCalendarDate(value: string): boolean {
  const match = CALENDAR_DATE.exec(value);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

/** Reads the submitted form into raw input. A missing field reads as empty, which is unconfirmed. */
export function rawObservationsFromForm(form: Readonly<Record<string, unknown>>): RawObservationInput {
  const text = (name: string): string => {
    const value = form[name];
    return typeof value === 'string' ? value.trim() : '';
  };
  const raw: Partial<Record<ObservationItemId, RawObservationField>> = {};
  for (const itemId of OBSERVATION_ITEM_IDS) {
    raw[itemId] = {
      answer: text(observationFieldName('answer', itemId)),
      value: text(observationFieldName('value', itemId)),
      evidenceUrl: text(observationFieldName('url', itemId)),
      observedOn: text(observationFieldName('date', itemId)),
    };
  }
  return raw;
}

/** The inverse of parsing: shows a stored set as form input again. */
export function observationSetToInput(set: ObservationSet): RawObservationInput {
  const raw: Partial<Record<ObservationItemId, RawObservationField>> = {};
  for (const itemId of OBSERVATION_ITEM_IDS) {
    const observation = set[itemId] as Observation<unknown>;
    if (observation.status !== 'confirmed') {
      raw[itemId] = { answer: UNCONFIRMED, value: '', evidenceUrl: '', observedOn: '' };
      continue;
    }
    const isChoice = TRI_STATE_ITEMS.includes(itemId) || itemId === 'M1';
    const shown = Array.isArray(observation.value) ? observation.value.join(', ') : String(observation.value);
    raw[itemId] = {
      answer: isChoice ? shown : '',
      value: isChoice ? '' : shown,
      evidenceUrl: observation.evidenceUrl,
      observedOn: observation.observedOn,
    };
  }
  return raw;
}

type Outcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly code: ObservationInputErrorCode };

/** Reads the value part of one item. An empty answer is unconfirmed, reported as `null`. */
function readValue(
  itemId: ObservationItemId,
  field: RawObservationField,
  ctx: ObservationParseContext,
): Outcome | null {
  if (TRI_STATE_ITEMS.includes(itemId)) {
    if (field.answer === '' || field.answer === UNCONFIRMED) return null;
    return field.answer === 'yes' || field.answer === 'no'
      ? { ok: true, value: field.answer }
      : { ok: false, code: 'value_invalid' };
  }
  if (itemId === 'M1') {
    if (field.answer === '' || field.answer === UNCONFIRMED) return null;
    const allowed: readonly string[] = MAIL_SOURCES;
    return allowed.includes(field.answer)
      ? { ok: true, value: field.answer as MailSource }
      : { ok: false, code: 'value_invalid' };
  }
  if (field.value === '') return null;
  if (COUNT_ITEMS.includes(itemId)) {
    const max = itemId === 'C2' ? OWNER_REPLY_MAX : ctx.limits.maxCount;
    if (!WHOLE_NUMBER.test(field.value)) return { ok: false, code: 'value_invalid' };
    const count = Number(field.value);
    return count <= max ? { ok: true, value: count } : { ok: false, code: 'value_invalid' };
  }
  if (itemId === 'D4') {
    if (!isCalendarDate(field.value) || field.value > ctx.today) return { ok: false, code: 'value_invalid' };
    return { ok: true, value: field.value };
  }
  // C3: comparison review counts, one or more whole numbers. Fewer than two stores is allowed: the
  // selection axis then falls back to C2 (4.3), so the count is not required to reach two here.
  const parts = field.value.split(',').map((part) => part.trim());
  if (parts.length > ctx.limits.comparisonMaxCount) return { ok: false, code: 'value_invalid' };
  if (!parts.every((part) => WHOLE_NUMBER.test(part))) return { ok: false, code: 'value_invalid' };
  const counts = parts.map(Number);
  if (!counts.every((count) => Number.isSafeInteger(count) && count <= ctx.limits.maxCount)) {
    return { ok: false, code: 'value_invalid' };
  }
  return { ok: true, value: counts };
}

/** Validates one confirmed item. Returns the stored observation or the first problem. */
function confirmItem(
  value: unknown,
  field: RawObservationField,
  ctx: ObservationParseContext,
): { ok: true; observation: Observation<unknown> } | { ok: false; code: ObservationInputErrorCode } {
  if (field.evidenceUrl === '') return { ok: false, code: 'evidence_missing' };
  const evidence = checkEvidenceUrl(field.evidenceUrl, ctx.policy);
  if (!evidence.ok) return { ok: false, code: 'evidence_url_rejected' };
  if (!isCalendarDate(field.observedOn)) return { ok: false, code: 'observed_on_invalid' };
  if (field.observedOn > ctx.today) return { ok: false, code: 'observed_on_future' };
  return {
    ok: true,
    observation: { status: 'confirmed', value, evidenceUrl: evidence.url, observedOn: field.observedOn },
  };
}

/**
 * Parses the submitted checklist. Every item is checked; the result is either a complete ObservationSet
 * (all 17 items, each confirmed or unconfirmed) or the first error of each invalid item.
 */
export function parseObservationInput(raw: RawObservationInput, ctx: ObservationParseContext): ObservationParse {
  const set: Record<string, Observation<unknown>> = {};
  const errors: ObservationInputError[] = [];

  for (const itemId of OBSERVATION_ITEM_IDS) {
    const field = raw[itemId] ?? { answer: '', value: '', evidenceUrl: '', observedOn: '' };
    const read = readValue(itemId, field, ctx);
    if (read === null) {
      set[itemId] = { status: 'unconfirmed' };
      continue;
    }
    if (!read.ok) {
      errors.push({ itemId, code: read.code });
      continue;
    }
    const result = confirmItem(read.value, field, ctx);
    if (!result.ok) {
      errors.push({ itemId, code: result.code });
      continue;
    }
    set[itemId] = result.observation;
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, set: set as unknown as ObservationSet };
}
