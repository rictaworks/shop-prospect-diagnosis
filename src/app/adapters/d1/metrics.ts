// Measurement events (requirements 11.6). Each event row holds a lead, a name, a JST time and a
// payload with a closed key set. Payloads are rebuilt field by field, so keys outside the schema
// (for example an address, a phone number or reply text) are dropped, never stored (11.4).
import {
  AXES,
  CHANNELS,
  ELIGIBILITY_EXCLUSION_REASONS,
  LOST_REASONS,
  OPT_OUT_SOURCES,
  VALIDATION_RULES,
  BANNED_PHRASE_CATEGORIES,
  type Axis,
  type BannedPhraseCategory,
  type Channel,
  type ExclusionReason,
  type Fit,
  type Instant,
  type LostReason,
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
  'no_progress_lost',
] as const;
export type MetricEventName = (typeof METRIC_EVENT_NAMES)[number];

export type MetricEvent =
  | { readonly name: 'registered'; readonly payload: Record<string, never> }
  | { readonly name: 'eligible'; readonly payload: Record<string, never> }
  | { readonly name: 'fit'; readonly payload: { readonly primaryAxis: Axis } }
  | { readonly name: 'sent'; readonly payload: { readonly channel: Channel; readonly primaryAxis: Axis } }
  | { readonly name: 'replied'; readonly payload: { readonly channel: Channel; readonly primaryAxis: Axis } }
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
  | { readonly name: 'opt_out_stopped'; readonly payload: { readonly source: OptOutSource } }
  /** An Engaged lead closed as lost without a meeting (6.1), with its reason for the weekly lost-by-reason count (9). */
  | { readonly name: 'no_progress_lost'; readonly payload: { readonly reason: LostReason } };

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
        channel: oneOf(p.channel, CHANNELS, 'channel'),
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
    case 'no_progress_lost':
      return { reason: oneOf(p.reason, LOST_REASONS, 'reason') };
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

/**
 * The primary axis of the newest 'sent' measurement of a lead (the axis its first message or phone/visit contact was
 * counted under), or null when the lead has none. Replies are counted under this axis (11.6), so a later re-diagnosis
 * never moves them to another axis. Throws when the lead is not in the workspace or the stored payload is invalid.
 */
export async function latestSentPrimaryAxis(db: D1Like, workspaceId: string, leadId: string): Promise<Axis | null> {
  const owned = await db
    .prepare('SELECT id FROM leads WHERE id = ? AND workspace_id = ?')
    .bind(leadId, workspaceId)
    .first<{ id: string }>();
  if (owned === null) throw new NotInWorkspaceError('lead', leadId);
  const row = await db
    .prepare("SELECT payload FROM metric_events WHERE lead_id = ? AND name = 'sent' ORDER BY occurred_at DESC, rowid DESC LIMIT 1")
    .bind(leadId)
    .first<{ payload: string }>();
  if (row === null) return null;
  return oneOf((JSON.parse(row.payload) as { primaryAxis?: unknown }).primaryAxis, AXES, 'primaryAxis');
}

/**
 * The reason of the newest no-progress loss of a lead (6.1, 8), or null when it has none. Throws when the lead is not
 * in the workspace or the stored reason is outside the closed list.
 */
export async function latestNoProgressLostReason(
  db: D1Like,
  workspaceId: string,
  leadId: string,
): Promise<LostReason | null> {
  const row = await db
    .prepare(
      `SELECT m.payload FROM metric_events m JOIN leads l ON l.id = m.lead_id
       WHERE m.lead_id = ? AND l.workspace_id = ? AND m.name = 'no_progress_lost'
       ORDER BY m.occurred_at DESC, m.rowid DESC LIMIT 1`,
    )
    .bind(leadId, workspaceId)
    .first<{ payload: string }>();
  if (row === null) return null;
  return oneOf((JSON.parse(row.payload) as { reason?: unknown }).reason, LOST_REASONS, 'reason');
}

type JudgementEvent = Extract<MetricEvent, { name: 'excluded' | 'eligible' | 'fit' | 'not_fit' }>;

/** The newest stored event of a lead among the given names, or null. Payload is the stored JSON text. */
async function latestJudgement(
  db: D1Like,
  leadId: string,
  names: readonly string[],
): Promise<{ name: string; payload: string } | null> {
  const marks = names.map(() => '?').join(', ');
  return db
    .prepare(
      `SELECT name, payload FROM metric_events WHERE lead_id = ? AND name IN (${marks})
       ORDER BY occurred_at DESC, rowid DESC LIMIT 1`,
    )
    .bind(leadId, ...names)
    .first<{ name: string; payload: string }>();
}

function sameJudgement(stored: { name: string; payload: string } | null, event: JudgementEvent): boolean {
  if (stored === null || stored.name !== event.name) return false;
  const a = JSON.parse(stored.payload) as Record<string, unknown>;
  const b = event.payload as Record<string, unknown>;
  const keys = Object.keys(b);
  return Object.keys(a).length === keys.length && keys.every((key) => a[key] === b[key]);
}

/**
 * 11.6: records one judgement (eligibility or fit) only when it differs from the newest one stored for the lead in the
 * same group, so the same judgement made again does not count twice in the funnel or the weekly report.
 */
export async function recordJudgement(
  db: D1Like,
  input: {
    readonly workspaceId: string;
    readonly leadId: string;
    readonly event: JudgementEvent;
    readonly group: readonly string[];
    readonly occurredAt: Instant;
  },
): Promise<void> {
  if (sameJudgement(await latestJudgement(db, input.leadId, input.group), input.event)) return;
  await recordMetricEvent(db, {
    id: crypto.randomUUID(),
    workspaceId: input.workspaceId,
    leadId: input.leadId,
    event: input.event,
    occurredAt: input.occurredAt,
  });
}

/**
 * 11.6: the fit judgement of a diagnosis, recorded once per change. A fit carries its primary axis, a not-fit its
 * reason (a minor-issue one also its primary axis). Used by the observation save and by the service definition change
 * (4.5), which re-diagnoses every lead.
 */
export async function recordFitJudgement(
  db: D1Like,
  input: { readonly workspaceId: string; readonly leadId: string; readonly fit: Fit; readonly occurredAt: Instant },
): Promise<void> {
  const { fit } = input;
  const event: JudgementEvent =
    fit.status === 'fit'
      ? { name: 'fit', payload: { primaryAxis: fit.primaryAxis } }
      : fit.reason === 'minor_issue'
        ? { name: 'not_fit', payload: { reason: fit.reason, primaryAxis: fit.primaryAxis } }
        : { name: 'not_fit', payload: { reason: fit.reason } };
  await recordJudgement(db, { ...input, event, group: ['fit', 'not_fit'] });
}
