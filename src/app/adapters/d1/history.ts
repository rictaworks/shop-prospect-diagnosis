// Lead history (requirements 11.5): the dated events shown in the History panel of the lead detail. Built only from
// stored structured rows (registration, diagnosis, contact events, reply classifications, meetings, stop ledger).
// No reply text and no free text exist in those rows. Every read is scoped to the workspace.
import type { CalendarDate, ReplyIntent } from '../../../core/types';
import type { D1Like } from './database';

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
/** Rows written before the registration time was recorded carry this epoch default; they are not shown. */
const EPOCH_DEFAULT = /^1970-/;

export type HistoryEvent =
  | { readonly kind: 'registered' | 'diagnosed' | 'sent_initial' | 'sent_follow_up' | 'reply_recorded'; readonly day: CalendarDate; readonly channel: string | null }
  | { readonly kind: 'classified_jev' | 'classified_manual'; readonly day: CalendarDate; readonly intent: ReplyIntent }
  | { readonly kind: 'meeting_scheduled'; readonly day: CalendarDate; readonly scheduledOn: CalendarDate | null }
  | { readonly kind: 'meeting_outcome'; readonly day: CalendarDate; readonly result: 'won' | 'lost' | 'continued' }
  | { readonly kind: 'stop_ledger'; readonly day: CalendarDate; readonly source: 'opt_out_page' | 'reply' };

interface Stamped {
  /** Sort key: the JST instant as YYYY-MM-DDTHH:mm:ss. */
  readonly at: string;
  readonly event: HistoryEvent;
}

/** JST wall-clock text (YYYY-MM-DDTHH:mm:ss) of any ISO instant, or null when it is not a date. */
function jstOf(instant: string): string | null {
  const ms = Date.parse(instant);
  return Number.isNaN(ms) ? null : new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 19);
}

function stamped(instant: string | null, build: (day: CalendarDate) => HistoryEvent): Stamped[] {
  if (instant === null || EPOCH_DEFAULT.test(instant)) return [];
  const at = jstOf(instant);
  return at === null ? [] : [{ at, event: build(at.slice(0, 10)) }];
}

/**
 * Sort key of a contact event. The row holds the day the contact happened (occurred_on) and the instant it was
 * entered (recorded_at). That instant is the key when it falls on that day. Otherwise the time of day is unknown (a
 * row from before migration 0007 holds the epoch default; a phone or visit contact can be entered for an earlier
 * day), and the row sorts at 12:00 of its day.
 */
function contactAt(occurredOn: CalendarDate, recordedAt: string): string {
  const entered = jstOf(recordedAt);
  return entered?.startsWith(occurredOn) ? entered : `${occurredOn}T12:00:00`;
}

export async function listLeadHistory(db: D1Like, workspaceId: string, leadId: string): Promise<HistoryEvent[]> {
  const found: Stamped[] = [];

  const lead = await db
    .prepare('SELECT recorded_at, store_url FROM leads WHERE id = ? AND workspace_id = ?')
    .bind(leadId, workspaceId)
    .first<{ recorded_at: string; store_url: string }>();
  if (lead === null) return [];
  found.push(...stamped(lead.recorded_at, (day) => ({ kind: 'registered', day, channel: null })));

  const diagnoses = await db
    .prepare(
      `SELECT d.created_at FROM diagnoses d JOIN leads l ON l.id = d.lead_id
       WHERE d.lead_id = ? AND l.workspace_id = ?`,
    )
    .bind(leadId, workspaceId)
    .all<{ created_at: string }>();
  for (const row of diagnoses.results) {
    found.push(...stamped(row.created_at, (day) => ({ kind: 'diagnosed', day, channel: null })));
  }

  const contacts = await db
    .prepare(
      `SELECT c.kind, c.channel, c.occurred_on, c.recorded_at FROM contact_events c JOIN leads l ON l.id = c.lead_id
       WHERE c.lead_id = ? AND l.workspace_id = ? ORDER BY c.rowid`,
    )
    .bind(leadId, workspaceId)
    .all<{
      kind: 'sent_initial' | 'sent_follow_up' | 'reply_recorded';
      channel: string | null;
      occurred_on: string;
      recorded_at: string;
    }>();
  for (const row of contacts.results) {
    found.push({
      at: contactAt(row.occurred_on, row.recorded_at),
      event: { kind: row.kind, day: row.occurred_on, channel: row.channel },
    });
  }

  const classifications = await db
    .prepare(
      `SELECT r.intent, r.model, r.classified_at FROM reply_classifications r JOIN leads l ON l.id = r.lead_id
       WHERE r.lead_id = ? AND l.workspace_id = ?`,
    )
    .bind(leadId, workspaceId)
    .all<{ intent: ReplyIntent; model: string; classified_at: string }>();
  for (const row of classifications.results) {
    found.push(
      ...stamped(row.classified_at, (day) => ({
        kind: row.model === 'manual' ? 'classified_manual' : 'classified_jev',
        day,
        intent: row.intent,
      })),
    );
  }

  const meetings = await db
    .prepare(
      `SELECT m.scheduled_on, m.outcome, m.recorded_at, m.outcome_recorded_at
       FROM meetings m JOIN leads l ON l.id = m.lead_id WHERE m.lead_id = ? AND l.workspace_id = ?`,
    )
    .bind(leadId, workspaceId)
    .all<{
      scheduled_on: string | null;
      outcome: 'won' | 'lost' | 'continued' | null;
      recorded_at: string;
      outcome_recorded_at: string | null;
    }>();
  for (const row of meetings.results) {
    found.push(...stamped(row.recorded_at, (day) => ({ kind: 'meeting_scheduled', day, scheduledOn: row.scheduled_on })));
    const outcome = row.outcome;
    if (outcome !== null) {
      found.push(...stamped(row.outcome_recorded_at, (day) => ({ kind: 'meeting_outcome', day, result: outcome })));
    }
  }

  const ledger = await db
    .prepare('SELECT source, created_at FROM opt_outs WHERE workspace_id = ? AND store_url = ?')
    .bind(workspaceId, lead.store_url)
    .first<{ source: 'opt_out_page' | 'reply'; created_at: string }>();
  if (ledger !== null) {
    found.push(...stamped(ledger.created_at, (day) => ({ kind: 'stop_ledger', day, source: ledger.source })));
  }

  // Newest first. Rows of the same second keep the reverse of the order above (later lead stage, then later written
  // contact row, first): the sort is stable.
  return found
    .reverse()
    .sort((a, b) => b.at.localeCompare(a.at))
    .map((entry) => entry.event);
}
