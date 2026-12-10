// D1 access for the lead list and store registration (requirements 2, 4.2, 6.2, 11.5).
// Every query is scoped to one workspace and binds its values. Registration checks the stop ledger
// and the duplicate lock inside the same INSERT, so two simultaneous registrations of one store
// cannot both create a lead (the duplicate lock is evaluated by the database, not only by the caller).
import type { Axis, CalendarDate, Industry, Lead, LeadState, Severity, StoreIdentity } from '../../../core/types';
import { type D1Like, assertCalendarDate, axisFromDb, axisToDb, fromJson } from './database';

/** Lead states in which the duplicate lock holds regardless of its date (6.2, Core CONTACTED_OR_LATER). */
const LOCK_BY_STATE_STAGE = [
  'Contacted',
  'FollowedUp1',
  'FollowedUp2',
  'Dormant',
  'Replied',
  'Engaged',
  'MeetingSet',
  'MeetingDone',
] as const;
/** Pre-contact states that hold the lock only until lock_until (6.2). */
const LOCK_BY_DATE_STATE = ['Candidate', 'OnHold', 'NotFit', 'Ready'] as const;

// Latest diagnosis of a lead. Multi-line so the fragments carry no quoted sentence (hardcoded-text convention).
const PRIMARY_AXIS_SQL = `
  (SELECT d.primary_axis FROM diagnoses d WHERE d.lead_id = l.id ORDER BY d.created_at DESC LIMIT 1)`;
const PRIMARY_SEVERITIES_SQL = `
  (SELECT d.axis_severities FROM diagnoses d WHERE d.lead_id = l.id ORDER BY d.created_at DESC LIMIT 1)`;

export type DueFilter = 'overdue' | 'today' | 'next7';

export interface LeadListFilter {
  /** The signed-in Rep's user sub, or null to list every lead in the workspace (Owner). */
  readonly repSub: string | null;
  readonly state: LeadState | null;
  readonly primaryAxis: Axis | null;
  readonly due: DueFilter | null;
  /** Today (JST) and the last day of the "next 7 days" window. */
  readonly today: CalendarDate;
  readonly windowEnd: CalendarDate;
  /** Store-name text matched literally (case-insensitive for ASCII), or null for no search. */
  readonly storeNameContains: string | null;
  readonly limit: number;
}

export interface LeadListRow {
  readonly id: string;
  readonly state: LeadState;
  readonly storeName: string;
  readonly industry: Industry;
  readonly municipality: string;
  readonly primaryAxis: Axis | null;
  readonly primarySeverity: string | null;
  readonly nextDueOn: CalendarDate | null;
  readonly repName: string;
}

interface LeadListDbRow {
  id: string;
  state: LeadState;
  trade_name: string;
  industry: Industry;
  municipality: string;
  primary_axis: string | null;
  axis_severities: string | null;
  next_due_on: string | null;
  rep_name: string;
}

interface LeadRow {
  id: string;
  workspace_id: string;
  store_url: string;
  rep_sub: string;
  state: LeadState;
  lock_until: string | null;
  next_due_on: string | null;
  dormant_count: 0 | 1 | 2;
}

/** Reads the primary-issue severity from the stored diagnosis envelope (keys are Core axis names). */
function severityOf(envelopeText: string | null, primary: Axis | null): string | null {
  if (envelopeText === null || primary === null) return null;
  const envelope = fromJson<{ axes?: Partial<Record<Axis, { severity?: Severity | 'cannot_assess' }>> }>(envelopeText);
  return envelope.axes?.[primary]?.severity ?? null;
}

// Joins a lead to its workspace store profile and rep. The list and the count share it, so they always agree.
const LEAD_LIST_FROM_SQL = `
           FROM leads l
           JOIN workspace_store_profiles p ON p.workspace_id = l.workspace_id AND p.store_url = l.store_url
           JOIN users u ON u.sub = l.rep_sub`;

/** WHERE clause and bound values for the lead list filter (the limit is not part of it). */
function leadFilterSql(workspaceId: string, filter: Omit<LeadListFilter, 'limit'>): { where: string; values: unknown[] } {
  const clauses = ['l.workspace_id = ?'];
  const values: unknown[] = [workspaceId];
  if (filter.repSub !== null) {
    clauses.push('l.rep_sub = ?');
    values.push(filter.repSub);
  }
  if (filter.state !== null) {
    clauses.push('l.state = ?');
    values.push(filter.state);
  }
  if (filter.primaryAxis !== null) {
    clauses.push(`${PRIMARY_AXIS_SQL} = ?`);
    values.push(axisToDb(filter.primaryAxis));
  }
  if (filter.due === 'overdue') {
    clauses.push('l.next_due_on < ?');
    values.push(filter.today);
  } else if (filter.due === 'today') {
    clauses.push('l.next_due_on = ?');
    values.push(filter.today);
  } else if (filter.due === 'next7') {
    clauses.push('l.next_due_on > ? AND l.next_due_on <= ?');
    values.push(filter.today, filter.windowEnd);
  }
  if (filter.storeNameContains !== null) {
    // instr() matches the text literally, so % and _ in the search need no escaping.
    clauses.push('instr(lower(p.trade_name), lower(?)) > 0');
    values.push(filter.storeNameContains);
  }
  return { where: clauses.join(' AND '), values };
}

export class D1LeadRegistry {
  constructor(private readonly db: D1Like) {}

  /** Number of leads in one workspace that match the filter, with no row limit applied. */
  async countLeads(workspaceId: string, filter: Omit<LeadListFilter, 'limit'>): Promise<number> {
    const { where, values } = leadFilterSql(workspaceId, filter);
    const row = await this.db
      .prepare(`SELECT COUNT(*) AS n ${LEAD_LIST_FROM_SQL} WHERE ${where}`)
      .bind(...values)
      .first<{ n: number }>();
    // A COUNT(*) always answers one row; a missing row is a broken answer, never a silent 0.
    if (row === null) throw new Error('lead_count_missing');
    return row.n;
  }

  /**
   * Leads in one workspace, filtered and ordered by next due date, cut at filter.limit rows.
   * Owners see all; Reps see their own. Use countLeads for the number of matching leads beyond the cut.
   */
  async listLeads(workspaceId: string, filter: LeadListFilter): Promise<LeadListRow[]> {
    const { where, values } = leadFilterSql(workspaceId, filter);
    values.push(filter.limit);

    const { results } = await this.db
      .prepare(
        `SELECT l.id AS id, l.state AS state, p.trade_name AS trade_name, p.industry AS industry,
                p.municipality AS municipality, ${PRIMARY_AXIS_SQL} AS primary_axis,
                ${PRIMARY_SEVERITIES_SQL} AS axis_severities, l.next_due_on AS next_due_on, u.display_name AS rep_name
           ${LEAD_LIST_FROM_SQL}
          WHERE ${where}
          ORDER BY (l.next_due_on IS NULL), l.next_due_on, l.id
          LIMIT ?`,
      )
      .bind(...values)
      .all<LeadListDbRow>();

    return results.map((row) => {
      const primaryAxis = row.primary_axis === null ? null : axisFromDb(row.primary_axis);
      return {
        id: row.id,
        state: row.state,
        storeName: row.trade_name,
        industry: row.industry,
        municipality: row.municipality,
        primaryAxis,
        primarySeverity: severityOf(row.axis_severities, primaryAxis),
        nextDueOn: row.next_due_on,
        repName: row.rep_name,
      };
    });
  }

  /** Every lead of one store in one workspace, for the duplicate-lock check (6.2). */
  async leadsForStore(workspaceId: string, storeUrl: string): Promise<Lead[]> {
    const { results } = await this.db
      .prepare(
        `SELECT id, workspace_id, store_url, rep_sub, state, lock_until, next_due_on, dormant_count
           FROM leads WHERE workspace_id = ? AND store_url = ?`,
      )
      .bind(workspaceId, storeUrl)
      .all<LeadRow>();
    return results.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      storeUrl: row.store_url,
      repId: row.rep_sub,
      state: row.state,
      lockUntil: row.lock_until,
      nextDueOn: row.next_due_on,
      dormantCount: row.dormant_count,
    }));
  }

  /**
   * Stores the store URL, writes the store details into this workspace's profile (replacing an earlier entry of
   * the same workspace only, never another workspace's), and inserts the Candidate lead in one batch.
   * The lead INSERT only runs when the workspace stop ledger has no entry for the store and no lead holds
   * an active duplicate lock on it. Returns false when the guard refused the insert.
   */
  async registerLead(input: {
    readonly store: StoreIdentity;
    readonly leadId: string;
    readonly workspaceId: string;
    readonly storeUrl: string;
    readonly repSub: string;
    readonly lockUntil: CalendarDate;
    readonly optOutTokenHash: string;
    readonly today: CalendarDate;
    /** UTC instant of registration (ISO 8601, Z): the weekly report places the lead by it. */
    readonly recordedAt: string;
  }): Promise<boolean> {
    const lockStates = LOCK_BY_STATE_STAGE.map(() => '?').join(', ');
    const dateStates = LOCK_BY_DATE_STATE.map(() => '?').join(', ');
    // The same guard gates the store row and the lead row, so a refused registration writes nothing.
    const guardSql = `
          WHERE NOT EXISTS (SELECT 1 FROM opt_outs o WHERE o.workspace_id = ? AND o.store_url = ?)
            AND NOT EXISTS (
              SELECT 1 FROM leads x
               WHERE x.workspace_id = ? AND x.store_url = ?
                 AND (
                   (x.state IN (${dateStates}) AND x.lock_until >= ?)
                   OR (x.state IN (${lockStates}) AND NOT (x.state = 'Dormant' AND x.dormant_count = 2))
                 )
            )`;
    const guardValues = [
      input.workspaceId,
      input.storeUrl,
      input.workspaceId,
      input.storeUrl,
      ...LOCK_BY_DATE_STATE,
      input.today,
      ...LOCK_BY_STATE_STAGE,
    ];
    // The store URL identity is shared; the details are written to this workspace's profile only (issue #53).
    const storeStatement = this.db
      .prepare(
        `INSERT INTO stores (normalized_url)
         SELECT ? ${guardSql}
         ON CONFLICT (normalized_url) DO NOTHING`,
      )
      .bind(input.store.normalizedUrl, ...guardValues);
    const profileStatement = this.db
      .prepare(
        `INSERT INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality)
         SELECT ?, ?, ?, ?, ? ${guardSql}
         ON CONFLICT (workspace_id, store_url) DO UPDATE SET
           trade_name = excluded.trade_name,
           industry = excluded.industry,
           municipality = excluded.municipality`,
      )
      .bind(
        input.workspaceId,
        input.storeUrl,
        input.store.tradeName,
        input.store.industry,
        input.store.municipality,
        ...guardValues,
      );
    const leadStatement = this.db
      .prepare(
        `INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, lock_until, optout_token_hash, recorded_at)
         SELECT ?, ?, ?, ?, 'Candidate', ?, ?, ? ${guardSql}`,
      )
      .bind(
        input.leadId,
        input.workspaceId,
        input.storeUrl,
        input.repSub,
        assertCalendarDate(input.lockUntil, 'lockUntil'),
        input.optOutTokenHash,
        input.recordedAt,
        ...guardValues,
      );
    // The state history row (requirements 9) follows the lead INSERT directly, so it exists only if that INSERT ran.
    const historyStatement = this.db
      .prepare(
        `INSERT INTO lead_state_history (id, lead_id, state, changed_at)
         SELECT ?, ?, 'Candidate', ? WHERE changes() > 0`,
      )
      .bind(crypto.randomUUID(), input.leadId, input.recordedAt);
    await this.db.batch([storeStatement, profileStatement, leadStatement, historyStatement]);
    const created = await this.db
      .prepare('SELECT id FROM leads WHERE id = ? AND workspace_id = ?')
      .bind(input.leadId, input.workspaceId)
      .first<{ id: string }>();
    return created !== null;
  }
}

