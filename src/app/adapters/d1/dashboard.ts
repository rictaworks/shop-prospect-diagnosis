// D1 reads for the Dashboard (requirements 6.1, 6.2, 6.3, 7, 10, 11.5). Every query is scoped to one
// workspace; a Rep passes their own sub as repSub, an Owner passes null to see every lead.
// Notifications are always filtered to the signed-in recipient. Values are bound; nothing is stored here.
import type { CalendarDate, Channel, Instant, Industry, LeadState, ReplyIntent } from '../../../core/types';
import { type D1Like, assertCalendarDate, assertJstInstant } from './database';
import { LIVE_NOTICE_SQL } from './notifications';

/** Follow-up sends are due in these states. FollowedUp2 timeouts and Dormant re-engagement are not sends. */
const FOLLOW_UP_STATES = ['Contacted', 'FollowedUp1'] as const;

/** The follow-up a due lead is waiting for: Contacted waits for Follow-up 1, FollowedUp1 for Follow-up 2. */
export type FollowUpAction = 'follow_up_1' | 'follow_up_2';

/** The latest reply classification of a lead. A manual classification has no confidence or stop probability. */
export interface DashboardReplyClassification {
  readonly intent: ReplyIntent;
  readonly confidence: number | null;
  readonly stopProbability: number | null;
}

export interface DashboardLeadRow {
  readonly id: string;
  readonly state: LeadState;
  readonly storeName: string;
  readonly industry: Industry;
  readonly municipality: string;
  readonly nextDueOn: CalendarDate | null;
  readonly repName: string;
  /** The channel of the latest send (initial or follow-up). Null when no send is recorded. */
  readonly lastChannel: Channel | null;
  /** Set for follow-ups due today; null for replies. */
  readonly nextAction: FollowUpAction | null;
  /** The latest reply classification, or null when the reply has none. */
  readonly reply: DashboardReplyClassification | null;
}

export interface DashboardNotificationRow {
  readonly id: string;
  readonly kind: string;
  readonly leadId: string;
  readonly storeName: string;
  readonly dueOn: CalendarDate;
  readonly createdAt: Instant;
}

interface LeadDbRow {
  id: string;
  state: LeadState;
  trade_name: string;
  industry: Industry;
  municipality: string;
  next_due_on: string | null;
  rep_name: string;
  last_channel: Channel | null;
  rc_intent: ReplyIntent | null;
  rc_confidence: number | null;
  rc_stop_probability: number | null;
}

/** Maps a due lead's state to the follow-up it waits for. Any other state is a query error, never a guess. */
function followUpActionOf(state: LeadState): FollowUpAction {
  if (state === 'Contacted') return 'follow_up_1';
  if (state === 'FollowedUp1') return 'follow_up_2';
  throw new Error(`follow_up_state_unexpected:${state}`);
}

interface NotificationDbRow {
  id: string;
  kind: string;
  lead_id: string;
  trade_name: string;
  due_on: string;
  created_at: string;
}

/** The rows shown in a list, plus the full count so the key figure is never capped by the list limit. */
export interface Counted<T> {
  readonly rows: T[];
  readonly total: number;
}

// Store details come from the lead's own workspace profile (issue #53). Multi-line so the fragments carry no quoted sentence (hardcoded-text convention).
const LEAD_JOIN_SQL = `
  FROM leads l
  JOIN workspace_store_profiles s ON s.workspace_id = l.workspace_id AND s.store_url = l.store_url
  JOIN users u ON u.sub = l.rep_sub`;

/** A COUNT(*) query always answers one row. A missing row is a broken answer: explicit error, never a silent 0. */
function countOf(row: { n: number } | null): number {
  if (row === null) throw new Error('count_row_missing');
  return row.n;
}

export class D1DashboardRepository {
  constructor(private readonly db: D1Like) {}

  /** Lead counts per state for the workspace (or one Rep). States without leads are absent from the map. */
  async countByState(workspaceId: string, repSub: string | null): Promise<Map<LeadState, number>> {
    const clauses = ['workspace_id = ?'];
    const values: unknown[] = [workspaceId];
    if (repSub !== null) {
      clauses.push('rep_sub = ?');
      values.push(repSub);
    }
    const { results } = await this.db
      .prepare(`SELECT state, COUNT(*) AS n FROM leads WHERE ${clauses.join(' AND ')} GROUP BY state`)
      .bind(...values)
      .all<{ state: LeadState; n: number }>();
    return new Map(results.map((row) => [row.state, row.n]));
  }

  /** Meetings scheduled from `fromDay` (inclusive) to `toDay` (exclusive), for the workspace or one Rep. */
  async meetingsScheduledBetween(workspaceId: string, repSub: string | null, fromDay: CalendarDate, toDay: CalendarDate): Promise<number> {
    const from = assertCalendarDate(fromDay, 'fromDay');
    const to = assertCalendarDate(toDay, 'toDay');
    const values: unknown[] = [workspaceId, from, to];
    if (repSub !== null) values.push(repSub);
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM meetings m JOIN leads l ON l.id = m.lead_id
          WHERE l.workspace_id = ? AND m.scheduled_on >= ? AND m.scheduled_on < ?${repSub === null ? '' : ' AND l.rep_sub = ?'}`,
      )
      .bind(...values)
      .first<{ n: number }>();
    return countOf(row);
  }

  /** Follow-up sends whose JST due day is `today`. */
  async followUpsDue(workspaceId: string, repSub: string | null, today: CalendarDate, limit: number): Promise<Counted<DashboardLeadRow>> {
    const day = assertCalendarDate(today, 'today');
    const filter = `l.workspace_id = ? AND (l.state = ? OR l.state = ?) AND l.next_due_on = ?${repSub === null ? '' : ' AND l.rep_sub = ?'}`;
    const values: unknown[] = [workspaceId, ...FOLLOW_UP_STATES, day];
    if (repSub !== null) values.push(repSub);
    const total = await this.count(filter, values);
    const rows = await this.leads(filter, values, 'l.next_due_on, l.id', limit);
    return { rows: rows.map((row) => ({ ...row, nextAction: followUpActionOf(row.state) })), total };
  }

  /** Leads in Replied: a reply awaiting classification, a low-confidence reply, or a possible stop request. */
  async repliesToConfirm(workspaceId: string, repSub: string | null, limit: number): Promise<Counted<DashboardLeadRow>> {
    const filter = `l.workspace_id = ? AND l.state = ?${repSub === null ? '' : ' AND l.rep_sub = ?'}`;
    const values: unknown[] = [workspaceId, 'Replied'];
    if (repSub !== null) values.push(repSub);
    const total = await this.count(filter, values);
    const rows = await this.leads(filter, values, 'l.id', limit);
    return { rows, total };
  }

  /**
   * Unread in-app notifications of one recipient in one workspace, newest first. A follow_up_due notice is shown only
   * while its follow-up is still due (6.2), so a notice left unread by a cancelled follow-up is not shown.
   */
  async unreadNotifications(workspaceId: string, userSub: string, limit: number): Promise<Counted<DashboardNotificationRow>> {
    const countRow = await this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM notifications n
           JOIN leads l ON l.id = n.lead_id AND l.workspace_id = n.workspace_id
          WHERE n.workspace_id = ? AND n.user_sub = ? AND n.read_at IS NULL AND ${LIVE_NOTICE_SQL}`,
      )
      .bind(workspaceId, userSub)
      .first<{ n: number }>();
    const { results } = await this.db
      .prepare(
        `SELECT n.id AS id, n.kind AS kind, n.lead_id AS lead_id, s.trade_name AS trade_name,
                n.due_on AS due_on, n.created_at AS created_at
           FROM notifications n
           JOIN leads l ON l.id = n.lead_id AND l.workspace_id = n.workspace_id
           JOIN workspace_store_profiles s ON s.workspace_id = l.workspace_id AND s.store_url = l.store_url
          WHERE n.workspace_id = ? AND n.user_sub = ? AND n.read_at IS NULL AND ${LIVE_NOTICE_SQL}
          ORDER BY n.created_at DESC, n.id
          LIMIT ?`,
      )
      .bind(workspaceId, userSub, limit)
      .all<NotificationDbRow>();
    return {
      total: countOf(countRow),
      rows: results.map((row) => ({
        id: row.id,
        kind: row.kind,
        leadId: row.lead_id,
        storeName: row.trade_name,
        dueOn: assertCalendarDate(row.due_on, 'due_on'),
        createdAt: assertJstInstant(row.created_at, 'created_at'),
      })),
    };
  }

  private async count(filter: string, values: unknown[]): Promise<number> {
    const row = await this.db
      .prepare(`SELECT COUNT(*) AS n ${LEAD_JOIN_SQL} WHERE ${filter}`)
      .bind(...values)
      .first<{ n: number }>();
    return countOf(row);
  }

  private async leads(filter: string, values: unknown[], order: string, limit: number): Promise<DashboardLeadRow[]> {
    const { results } = await this.db
      .prepare(
        `SELECT l.id AS id, l.state AS state, s.trade_name AS trade_name, s.industry AS industry,
                s.municipality AS municipality, l.next_due_on AS next_due_on, u.display_name AS rep_name,
                (SELECT ce.channel FROM contact_events ce
                  WHERE ce.lead_id = l.id AND ce.kind IN ('sent_initial', 'sent_follow_up')
                  ORDER BY ce.occurred_on DESC, ce.id DESC LIMIT 1) AS last_channel,
                rc.intent AS rc_intent, rc.confidence AS rc_confidence, rc.stop_probability AS rc_stop_probability
           ${LEAD_JOIN_SQL}
           LEFT JOIN reply_classifications rc ON rc.id = (
             SELECT r.id FROM reply_classifications r WHERE r.lead_id = l.id ORDER BY r.classified_at DESC, r.id DESC LIMIT 1)
          WHERE ${filter}
          ORDER BY ${order}
          LIMIT ?`,
      )
      .bind(...values, limit)
      .all<LeadDbRow>();
    return results.map((row) => ({
      id: row.id,
      state: row.state,
      storeName: row.trade_name,
      industry: row.industry,
      municipality: row.municipality,
      nextDueOn: row.next_due_on,
      repName: row.rep_name,
      lastChannel: row.last_channel,
      nextAction: null,
      reply:
        row.rc_intent === null
          ? null
          : { intent: row.rc_intent, confidence: row.rc_confidence, stopProbability: row.rc_stop_probability },
    }));
  }
}
