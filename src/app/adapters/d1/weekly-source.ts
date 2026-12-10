// Production source of the weekly report counts (requirements 9), read from D1 and handed to the pure
// Domain Core (buildWeeklyReport). Events of one rep in one workspace are rebuilt from the tables that
// hold them; each carries when it happened (occurredAt) and when it was entered (recordedAt, UTC).
// Core then places each event: an event entered after its own week was confirmed is a retroactive
// record, counted in the following report and never in the confirmed one.
// Lead states and primary axes are counted for the leads that existed at the end of the report week
// (leads registered later are left out) and the primary axis is that of the latest diagnosis made by then.
// A lead's state is the latest lead_state_history row before Sunday 24:00 JST of the report week.
// Weeks reported before migration 0011 use the migration baseline (the state at migration time).
// A lead with no history row is a thrown error.
// Failures are thrown; nothing is replaced by zeros.
import rawRules from '../../../../config/rules.json';
import { loadRules, type Rules } from '../../../core/config';
import { decideReplyAction } from '../../../core/reply-policy';
import {
  AXES,
  CHANNELS,
  ELIGIBILITY_EXCLUSION_REASONS,
  LOST_REASONS,
  OPT_OUT_SOURCES,
  type Axis,
  type CalendarDate,
  type Channel,
  type ExclusionReason,
  type Instant,
  type LeadState,
  type LostReason,
  type OptOutSource,
  type ReplyIntent,
  type WeeklyAggregates,
} from '../../../core/types';
import { addDays, buildWeeklyReport, type LeadSnapshot, type WeeklyEventRecord } from '../../../core/weekly-report';
import { type D1Like, axisFromDb } from './database';
import { type MeetingRow, toMeetingOutcome } from './leads';

export interface WeeklyCounts {
  readonly aggregates: WeeklyAggregates;
  /** Retroactive records counted in this week (shown as their own row). */
  readonly retroactiveRecorded: number;
}

const RULES: Rules = loadRules(rawRules);
const HOUR_MS = 3_600_000;
const JST_HOURS = 9;

/** A stored UTC instant (ISO 8601, Z) as the JST instant that Core expects. */
export function toJstInstant(utc: string): Instant {
  const ms = Date.parse(utc);
  if (Number.isNaN(ms)) throw new TypeError('recorded_at:not_an_instant');
  return `${new Date(ms + JST_HOURS * HOUR_MS).toISOString().slice(0, 23)}+09:00`;
}

function startOfDay(date: CalendarDate): Instant {
  return `${date}T00:00:00+09:00`;
}

function isChannel(value: string): value is Channel {
  return (CHANNELS as readonly string[]).includes(value);
}

function isAxis(value: unknown): value is Axis {
  return typeof value === 'string' && (AXES as readonly string[]).includes(value);
}

function isOptOutSource(value: unknown): value is OptOutSource {
  return typeof value === 'string' && (OPT_OUT_SOURCES as readonly string[]).includes(value);
}

function isExclusionReason(value: unknown): value is ExclusionReason {
  return typeof value === 'string' && (ELIGIBILITY_EXCLUSION_REASONS as readonly string[]).includes(value);
}

function isLostReason(value: unknown): value is LostReason {
  return typeof value === 'string' && (LOST_REASONS as readonly string[]).includes(value);
}

function reasonOf(payload: string): unknown {
  return (JSON.parse(payload) as { reason?: unknown }).reason;
}

export class D1WeeklyAggregateSource {
  constructor(private readonly db: D1Like) {}

  async aggregate(workspaceId: string, repSub: string, weekStart: CalendarDate): Promise<WeeklyCounts> {
    const events: WeeklyEventRecord[] = [
      ...(await this.registrations(workspaceId, repSub)),
      ...(await this.eligibility(workspaceId, repSub)),
      ...(await this.metricReasons(workspaceId, repSub)),
      ...(await this.contacts(workspaceId, repSub)),
      ...(await this.replies(workspaceId, repSub)),
      ...(await this.meetings(workspaceId, repSub)),
      ...(await this.stopRequests(workspaceId, repSub)),
      ...(await this.noProgressLosses(workspaceId, repSub)),
    ];
    const report = buildWeeklyReport({
      weekStart,
      events,
      leads: await this.snapshots(workspaceId, repSub, weekStart),
      finalizedAt: await this.finalizedAt(workspaceId, repSub),
    });
    return { aggregates: report.aggregates, retroactiveRecorded: report.retroactiveRecorded };
  }

  private async finalizedAt(workspaceId: string, repSub: string): Promise<Record<CalendarDate, Instant>> {
    const { results } = await this.db
      .prepare(
        `SELECT week_start, confirmed_at FROM weekly_reports
         WHERE workspace_id = ? AND rep_sub = ? AND confirmed_at IS NOT NULL`,
      )
      .bind(workspaceId, repSub)
      .all<{ week_start: string; confirmed_at: string }>();
    const out: Record<CalendarDate, Instant> = {};
    for (const row of results) out[row.week_start] = toJstInstant(row.confirmed_at);
    return out;
  }

  private async snapshots(workspaceId: string, repSub: string, weekStart: CalendarDate): Promise<LeadSnapshot[]> {
    const weekEnd = startOfDay(addDays(weekStart, 7));
    const { results } = await this.db
      .prepare(
        `SELECT l.id,
           (SELECT h.state FROM lead_state_history h WHERE h.lead_id = l.id AND julianday(h.changed_at) < julianday(?1)
            ORDER BY h.changed_at DESC, h.rowid DESC LIMIT 1) AS state,
           (SELECT d.primary_axis FROM diagnoses d WHERE d.lead_id = l.id AND julianday(d.created_at) < julianday(?1)
            ORDER BY d.created_at DESC, d.id DESC LIMIT 1) AS primary_axis
         FROM leads l WHERE l.workspace_id = ?2 AND l.rep_sub = ?3 AND julianday(l.recorded_at) < julianday(?1)`,
      )
      .bind(weekEnd, workspaceId, repSub)
      .all<{ id: string; state: LeadState | null; primary_axis: string | null }>();
    return results.map((row) => {
      // The state stored at the end of the week (requirements 9). Every write path records a history row, so a lead
      // without one is a data error: it is refused rather than counted with a guessed state.
      if (row.state === null) throw new TypeError(`lead_state_history_missing:${row.id}`);
      return {
        leadId: row.id,
        state: row.state,
        primaryAxis: row.primary_axis === null ? null : (axisFromDb(row.primary_axis) satisfies Axis),
      };
    });
  }

  private async registrations(workspaceId: string, repSub: string): Promise<WeeklyEventRecord[]> {
    const { results } = await this.db
      .prepare('SELECT id, recorded_at FROM leads WHERE workspace_id = ? AND rep_sub = ?')
      .bind(workspaceId, repSub)
      .all<{ id: string; recorded_at: string }>();
    return results.map((row) => {
      const at = toJstInstant(row.recorded_at);
      return { leadId: row.id, occurredAt: at, recordedAt: at, payload: { kind: 'registered' } };
    });
  }

  private async eligibility(workspaceId: string, repSub: string): Promise<WeeklyEventRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT id, eligibility_at FROM leads WHERE workspace_id = ? AND rep_sub = ?
           AND eligibility = 'hq_route' AND eligibility_at IS NOT NULL`,
      )
      .bind(workspaceId, repSub)
      .all<{ id: string; eligibility_at: string }>();
    return results.map((row) => {
      const at = toJstInstant(row.eligibility_at);
      return {
        leadId: row.id,
        occurredAt: at,
        recordedAt: at,
        payload: { kind: 'lead', event: { type: 'eligibility_evaluated', result: { status: 'hq_route' } } },
      };
    });
  }

  // Eligibility and fit judgements, exclusion and not-fit reasons live in the measurement events
  // (system-stamped: occurred = recorded). Each judgement is recorded once per change (recordJudgements).
  private async metricReasons(workspaceId: string, repSub: string): Promise<WeeklyEventRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT m.lead_id, m.name, m.payload, m.occurred_at FROM metric_events m JOIN leads l ON l.id = m.lead_id
         WHERE l.workspace_id = ? AND l.rep_sub = ? AND m.name IN ('eligible', 'excluded', 'fit', 'not_fit')`,
      )
      .bind(workspaceId, repSub)
      .all<{ lead_id: string; name: string; payload: string; occurred_at: string }>();
    return results.map((row): WeeklyEventRecord => {
      const base = { leadId: row.lead_id, occurredAt: row.occurred_at, recordedAt: row.occurred_at };
      if (row.name === 'eligible') {
        return {
          ...base,
          payload: { kind: 'lead', event: { type: 'eligibility_evaluated', result: { status: 'eligible' } } },
        };
      }
      if (row.name === 'fit') {
        const primaryAxis = (JSON.parse(row.payload) as { primaryAxis?: unknown }).primaryAxis;
        if (!isAxis(primaryAxis)) throw new TypeError('metric_event:invalid_axis');
        return { ...base, payload: { kind: 'diagnosed', fit: { status: 'fit', primaryAxis } } };
      }
      const reason = reasonOf(row.payload);
      if (row.name === 'excluded') {
        if (!isExclusionReason(reason)) throw new TypeError('metric_event:invalid_reason');
        return {
          ...base,
          payload: { kind: 'lead', event: { type: 'eligibility_evaluated', result: { status: 'excluded', reason } } },
        };
      }
      if (reason === 'minor_issue') {
        const primaryAxis = (JSON.parse(row.payload) as { primaryAxis?: unknown }).primaryAxis;
        if (!isAxis(primaryAxis)) throw new TypeError('metric_event:invalid_axis');
        return {
          ...base,
          payload: { kind: 'diagnosed', fit: { status: 'not_fit', reason, primaryAxis } },
        };
      }
      if (reason === 'no_candidate') {
        return { ...base, payload: { kind: 'diagnosed', fit: { status: 'not_fit', reason } } };
      }
      throw new TypeError('metric_event:invalid_reason');
    });
  }

  private async contacts(workspaceId: string, repSub: string): Promise<WeeklyEventRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT c.id, c.lead_id, c.kind, c.channel, c.occurred_on, c.recorded_at,
           ROW_NUMBER() OVER (PARTITION BY c.lead_id, c.kind ORDER BY c.occurred_on, c.id) AS ordinal
         FROM contact_events c JOIN leads l ON l.id = c.lead_id
         WHERE l.workspace_id = ? AND l.rep_sub = ? AND c.kind IN ('sent_initial', 'sent_follow_up')`,
      )
      .bind(workspaceId, repSub)
      .all<{
        id: string;
        lead_id: string;
        kind: 'sent_initial' | 'sent_follow_up';
        channel: string | null;
        occurred_on: string;
        recorded_at: string;
        ordinal: number;
      }>();
    const out: WeeklyEventRecord[] = [];
    for (const row of results) {
      if (row.channel === null) throw new TypeError(`contact_event_without_channel:${row.id}`);
      if (!isChannel(row.channel)) throw new TypeError(`contact_event_unknown_channel:${row.id}`);
      const base = {
        leadId: row.lead_id,
        occurredAt: startOfDay(row.occurred_on),
        recordedAt: toJstInstant(row.recorded_at),
      };
      if (row.kind === 'sent_initial') {
        out.push({
          ...base,
          payload: { kind: 'lead', event: { type: 'initial_sent', channel: row.channel, sentOn: row.occurred_on } },
        });
      } else {
        const ordinal = row.ordinal >= 2 ? 2 : 1;
        out.push({
          ...base,
          payload: {
            kind: 'lead',
            event: { type: 'follow_up_sent', ordinal, channel: row.channel, sentOn: row.occurred_on },
          },
        });
      }
    }
    return out;
  }

  // A reply counts once its intent is settled (requirements 7): confirmed by the rep, or applied by the system
  // itself (a confident interested/question/considering moves the lead to Engaged with no human step, so the row
  // is never confirmed). Rows still waiting for the rep are not counted. The reply text is not stored.
  private async replies(workspaceId: string, repSub: string): Promise<WeeklyEventRecord[]> {
    const { results: all } = await this.db
      .prepare(
        `SELECT r.lead_id, r.intent, r.confidence, r.stop_probability, r.human_confirmed, r.classified_at
         FROM reply_classifications r JOIN leads l ON l.id = r.lead_id
         WHERE l.workspace_id = ? AND l.rep_sub = ?`,
      )
      .bind(workspaceId, repSub)
      .all<{
        lead_id: string;
        intent: ReplyIntent;
        confidence: number;
        stop_probability: number;
        human_confirmed: number;
        classified_at: string;
      }>();
    const results = all.filter(
      (row) =>
        row.human_confirmed === 1 ||
        decideReplyAction(
          {
            intent: row.intent,
            confidence: row.confidence,
            stopProbability: row.stop_probability,
            model: 'jev-1.13.0',
          },
          RULES.reply,
        ) === 'mark_engaged',
    );
    return results.flatMap((row): WeeklyEventRecord[] => {
      const base = { leadId: row.lead_id, occurredAt: row.classified_at, recordedAt: row.classified_at };
      const confirmed: WeeklyEventRecord = {
        ...base,
        payload: { kind: 'lead', event: { type: 'reply_intent_confirmed', intent: row.intent } },
      };
      return row.intent === 'decline'
        ? [confirmed, { ...base, payload: { kind: 'lead', event: { type: 'decline_confirmed' } } }]
        : [confirmed];
    });
  }

  private async meetings(workspaceId: string, repSub: string): Promise<WeeklyEventRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT m.id, m.lead_id, m.scheduled_on, m.outcome, m.lost_reason, m.next_on, m.recorded_at, m.outcome_recorded_at
         FROM meetings m JOIN leads l ON l.id = m.lead_id WHERE l.workspace_id = ? AND l.rep_sub = ?`,
      )
      .bind(workspaceId, repSub)
      .all<MeetingRow & { lead_id: string; recorded_at: string; outcome_recorded_at: string | null }>();
    return results.flatMap((row): WeeklyEventRecord[] => {
      const set = toJstInstant(row.recorded_at);
      const out: WeeklyEventRecord[] = [
        {
          leadId: row.lead_id,
          occurredAt: set,
          recordedAt: set,
          payload: {
            kind: 'lead',
            event: { type: 'meeting_scheduled', scheduledOn: row.scheduled_on ?? set.slice(0, 10) },
          },
        },
      ];
      const outcome = toMeetingOutcome(row);
      if (outcome !== null) {
        if (row.outcome_recorded_at === null) throw new TypeError(`meeting_outcome_without_time:${row.id}`);
        const done = toJstInstant(row.outcome_recorded_at);
        out.push(
          {
            leadId: row.lead_id,
            occurredAt: done,
            recordedAt: done,
            payload: { kind: 'lead', event: { type: 'meeting_held' } },
          },
          {
            leadId: row.lead_id,
            occurredAt: done,
            recordedAt: done,
            payload: { kind: 'lead', event: { type: 'meeting_outcome', outcome } },
          },
        );
      }
      return out;
    });
  }

  // A stop request is a lead that reached Stopped (requirements 9, 6.3): the opt_out_stopped measurement is written by
  // both stop routes exactly then, for the lead itself. The stop ledger (opt_outs) is not used here, because a decline
  // is also written there (6.3) and must count as a decline only.
  private async stopRequests(workspaceId: string, repSub: string): Promise<WeeklyEventRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT m.lead_id, m.payload, m.occurred_at FROM metric_events m JOIN leads l ON l.id = m.lead_id
         WHERE l.workspace_id = ? AND l.rep_sub = ? AND m.name = 'opt_out_stopped'`,
      )
      .bind(workspaceId, repSub)
      .all<{ lead_id: string; payload: string; occurred_at: string }>();
    return results.map((row): WeeklyEventRecord => {
      const source = (JSON.parse(row.payload) as { source?: unknown }).source;
      if (!isOptOutSource(source)) throw new TypeError('metric_event:invalid_opt_out_source');
      return {
        leadId: row.lead_id,
        occurredAt: row.occurred_at,
        recordedAt: row.occurred_at,
        payload: { kind: 'lead', event: { type: 'stop_requested', source } },
      };
    });
  }
  // An Engaged lead closed as lost without a meeting (6.1): its reason is in the no_progress_lost measurement, written
  // by the no-progress route exactly when the lead moved to Lost. It counts in lost-by-reason, not as a meeting outcome.
  private async noProgressLosses(workspaceId: string, repSub: string): Promise<WeeklyEventRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT m.lead_id, m.payload, m.occurred_at FROM metric_events m JOIN leads l ON l.id = m.lead_id
         WHERE l.workspace_id = ? AND l.rep_sub = ? AND m.name = 'no_progress_lost'`,
      )
      .bind(workspaceId, repSub)
      .all<{ lead_id: string; payload: string; occurred_at: string }>();
    return results.map((row): WeeklyEventRecord => {
      const reason = reasonOf(row.payload);
      if (!isLostReason(reason)) throw new TypeError('metric_event:invalid_lost_reason');
      return {
        leadId: row.lead_id,
        occurredAt: row.occurred_at,
        recordedAt: row.occurred_at,
        payload: { kind: 'lead', event: { type: 'no_progress_lost', reason } },
      };
    });
  }
}
