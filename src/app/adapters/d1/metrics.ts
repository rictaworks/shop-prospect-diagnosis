// Measurement events (requirements 11.6). Each event row holds a lead, a name, a JST time and a
// payload with a closed key set. Payloads are rebuilt field by field, so keys outside the schema
// (for example an address, a phone number or reply text) are dropped, never stored (11.4).
import {
  AXES,
  DRAFT_CHANNELS,
  ELIGIBILITY_EXCLUSION_REASONS,
  OPT_OUT_SOURCES,
  VALIDATION_RULES,
  BANNED_PHRASE_CATEGORIES,
  type Axis,
  type BannedPhraseCategory,
  type DraftChannel,
  type ExclusionReason,
  type Instant,
  type OptOutSource,
  type ValidationRule,
} from '../../../core/types';
import { type D1Like, NotInWorkspaceError, assertJstInstant, toJson } from './database';

export const METRIC_EVENT_NAMES = [
  'registered',
  'eligible',
  'fit',
  'sent',
  'replied',
  'meeting_set',
  'meeting_held',
  'won',
  'excluded',
  'not_fit',
  'draft_violation',
  'draft_edit_ratio',
  'reply_reviewed',
  'observation_time',
  'opt_out_page_viewed',
  'opt_out_stopped',
] as const;
export type MetricEventName = (typeof METRIC_EVENT_NAMES)[number];

export type MetricEvent =
  | { readonly name: 'registered'; readonly payload: Record<string, never> }
  | { readonly name: 'eligible'; readonly payload: Record<string, never> }
  | { readonly name: 'fit'; readonly payload: { readonly primaryAxis: Axis } }
  | { readonly name: 'sent'; readonly payload: { readonly channel: DraftChannel; readonly primaryAxis: Axis } }
  | { readonly name: 'replied'; readonly payload: { readonly channel: DraftChannel; readonly primaryAxis: Axis } }
  | { readonly name: 'meeting_set'; readonly payload: { readonly primaryAxis: Axis } }
  | { readonly name: 'meeting_held'; readonly payload: { readonly primaryAxis: Axis } }
  | { readonly name: 'won'; readonly payload: { readonly primaryAxis: Axis } }
  | { readonly name: 'excluded'; readonly payload: { readonly reason: ExclusionReason } }
  | {
      readonly name: 'not_fit';
      readonly payload:
        | { readonly reason: 'minor_issue'; readonly primaryAxis: Axis }
        | { readonly reason: 'no_candidate' };
    }
  | {
      readonly name: 'draft_violation';
      readonly payload: { readonly rule: ValidationRule; readonly bannedCategory?: BannedPhraseCategory };
    }
  | { readonly name: 'draft_edit_ratio'; readonly payload: { readonly ratio: number } }
  | { readonly name: 'reply_reviewed'; readonly payload: { readonly humanConfirmed: boolean } }
  | { readonly name: 'observation_time'; readonly payload: { readonly seconds: number } }
  | { readonly name: 'opt_out_page_viewed'; readonly payload: Record<string, never> }
  | { readonly name: 'opt_out_stopped'; readonly payload: { readonly source: OptOutSource } };

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new TypeError(`${field}:outside_measurement_schema`);
  }
  return value as T;
}

function ratio(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new TypeError(`${field}:out_of_range`);
  }
  return value;
}

function seconds(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new TypeError(`${field}:out_of_range`);
  }
  return value;
}

function payloadOf(event: MetricEvent): Record<string, unknown> {
  const p = (event as { payload: Record<string, unknown> }).payload;
  switch (event.name) {
    case 'registered':
    case 'eligible':
    case 'opt_out_page_viewed':
      return {};
    case 'fit':
    case 'meeting_set':
    case 'meeting_held':
    case 'won':
      return { primaryAxis: oneOf(p.primaryAxis, AXES, 'primaryAxis') };
    case 'sent':
    case 'replied':
      return {
        channel: oneOf(p.channel, DRAFT_CHANNELS, 'channel'),
        primaryAxis: oneOf(p.primaryAxis, AXES, 'primaryAxis'),
      };
    case 'excluded':
      return { reason: oneOf(p.reason, ELIGIBILITY_EXCLUSION_REASONS, 'reason') };
    case 'not_fit': {
      const reason = oneOf(p.reason, ['minor_issue', 'no_candidate'] as const, 'reason');
      if (reason === 'no_candidate') return { reason };
      return { reason, primaryAxis: oneOf(p.primaryAxis, AXES, 'primaryAxis') };
    }
    case 'draft_violation': {
      const rule = oneOf(p.rule, VALIDATION_RULES, 'rule');
      if (rule !== 'banned_phrase') return { rule };
      return {
        rule,
        bannedCategory: oneOf(p.bannedCategory, BANNED_PHRASE_CATEGORIES, 'bannedCategory'),
      };
    }
    case 'draft_edit_ratio':
      return { ratio: ratio(p.ratio, 'ratio') };
    case 'reply_reviewed':
      if (typeof p.humanConfirmed !== 'boolean') throw new TypeError('humanConfirmed:not_boolean');
      return { humanConfirmed: p.humanConfirmed };
    case 'observation_time':
      return { seconds: seconds(p.seconds, 'seconds') };
    case 'opt_out_stopped':
      return { source: oneOf(p.source, OPT_OUT_SOURCES, 'source') };
    default:
      throw new TypeError(`unknown_metric_event:${(event as { name: string }).name}`);
  }
}

/** Records one measurement event for a lead. Throws on an invalid event or a D1 failure. */
export async function recordMetricEvent(
  db: D1Like,
  input: {
    readonly id: string;
    readonly workspaceId: string;
    readonly leadId: string;
    readonly event: MetricEvent;
    readonly occurredAt: Instant;
  },
): Promise<void> {
  const name = oneOf(input.event?.name, METRIC_EVENT_NAMES, 'name');
  const payload = toJson(payloadOf(input.event));
  const occurredAt = assertJstInstant(input.occurredAt, 'occurredAt');
  const owned = await db
    .prepare('SELECT id FROM leads WHERE id = ? AND workspace_id = ?')
    .bind(input.leadId, input.workspaceId)
    .first<{ id: string }>();
  if (owned === null) throw new NotInWorkspaceError('lead', input.leadId);
  await db
    .prepare('INSERT INTO metric_events (id, lead_id, name, payload, occurred_at) VALUES (?, ?, ?, ?, ?)')
    .bind(input.id, input.leadId, name, payload, occurredAt)
    .run();
}
