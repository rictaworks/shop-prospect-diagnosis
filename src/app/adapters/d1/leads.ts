// Repository adapter for stores, leads and everything attached to a lead, plus the stop ledger
// and weekly reports (requirements 4, 5, 6, 7, 8, 9, 10, 12). Every read and write that
// reaches a lead is scoped to a workspace through leads.workspace_id. Values are bound.
import type {
  CalendarDate,
  Channel,
  Claim,
  Diagnosis,
  DraftResult,
  EligibilityResult,
  Instant,
  Lead,
  LeadState,
  MeetingOutcome,
  Observation,
  ObservationItemId,
  ObservationSet,
  OptOutEntry,
  ReplyClassification,
  StoreIdentity,
  ValidationResult,
  WeeklyAggregates,
} from '../../../core/types';
import { OBSERVATION_ITEM_IDS } from '../../../core/types';
import { formatJst } from '../../logger';
import { sweepCancelledFollowUpNotices } from './notifications';
import {
  type D1Like,
  type D1Statement,
  NotInWorkspaceError,
  assertCalendarDate,
  assertJstInstant,
  assertOptionalCalendarDate,
  axisToDb,
  fitFromDb,
  fitToDb,
  fromJson,
  lostReasonFromDb,
  lostReasonToDb,
  optOutSourceFromDb,
  optOutSourceToDb,
  toJson,
} from './database';

export type ContactKind = 'sent_initial' | 'sent_follow_up' | 'reply_recorded';
export type WeeklyReportStatus = 'draft' | 'confirmed';

export interface NewLead {
  readonly id: string;
  readonly workspaceId: string;
  readonly storeUrl: string;
  readonly repId: string;
  readonly state: LeadState;
  /** SHA-256 hash of the opt-out token. The token itself is never stored. */
  readonly optOutTokenHash: string;
}

export interface LeadStatusPatch {
  readonly state: LeadState;
  readonly eligibility?: EligibilityResult['status'];
  readonly lockUntil: CalendarDate | null;
  readonly nextDueOn: CalendarDate | null;
  readonly dormantCount: 0 | 1 | 2;
}

export interface StoredDraft {
  readonly id: string;
  readonly leadId: string;
  readonly channel: Channel;
  readonly result: DraftResult;
  readonly validation: ValidationResult;
  readonly editRatio: number | null;
  readonly sentAt: Instant | null;
  /** 'voided' after a service definition change or a newer draft replaced it (4.5). Kept for history. */
  readonly status: 'active' | 'voided';
  /** The AI-generated text, the baseline of the edit ratio (5.4). Null for a draft written by hand. */
  readonly aiBody: string | null;
}

export interface ContactEventRecord {
  readonly id: string;
  readonly kind: ContactKind;
  readonly channel: Channel | null;
  readonly occurredOn: CalendarDate;
}

export interface MeetingRecord {
  readonly id: string;
  readonly scheduledOn: CalendarDate | null;
  readonly outcome: MeetingOutcome | null;
}

/** One Rep of a workspace with the weeks (newest first) for which a confirmed report exists. */
export interface RepConfirmedWeeks {
  readonly sub: string;
  readonly displayName: string;
  readonly confirmedWeeks: readonly CalendarDate[];
}

export interface ConfirmedReportsOverview {
  readonly reps: readonly RepConfirmedWeeks[];
}

export interface WeeklyReportRecord {
  readonly id: string;
  readonly repSub: string;
  readonly weekStart: CalendarDate;
  readonly aggregates: WeeklyAggregates;
  readonly narrative: string | null;
  readonly status: WeeklyReportStatus;
  /** Retroactive records counted in this report (shown as their own row). */
  readonly retroactiveRecorded: number;
  /** UTC instant of confirmation, set by the repository; ignored when writing. */
  readonly confirmedAt?: string | null;
}

interface StoreRow {
  normalized_url: string;
  trade_name: string;
  industry: StoreIdentity['industry'];
  municipality: string;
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
interface ObservationRow {
  item_id: ObservationItemId;
  value: string;
  evidence_url: string | null;
  observed_on: string | null;
}
interface DiagnosisRow {
  id: string;
  axis_severities: string;
  primary_axis: string | null;
  fit: string;
  valid_until: string;
}
interface DraftRow {
  id: string;
  lead_id: string;
  channel: Channel;
  body: string;
  claims: string | null;
  validation: string | null;
  edit_ratio: number | null;
  sent_at: string | null;
  status: 'active' | 'voided';
  ai_body: string | null;
}
interface ReplyRow {
  id: string;
  intent: ReplyClassification['intent'];
  confidence: number | null;
  stop_probability: number | null;
  model: ReplyClassification['model'];
  human_confirmed: number;
  classified_at: string;
}
export interface MeetingRow {
  id: string;
  scheduled_on: string | null;
  outcome: 'won' | 'lost' | 'continued' | null;
  lost_reason: string | null;
  next_on: string | null;
}
interface WeeklyRow {
  id: string;
  rep_sub: string;
  week_start: string;
  aggregates: string;
  narrative: string | null;
  status: WeeklyReportStatus;
  confirmed_at: string | null;
  retroactive_recorded: number;
}
interface OptOutRow {
  workspace_id: string;
  store_url: string;
  source: string;
  created_at: string;
}

const DRAFT_COLUMNS =
  'd.id, d.lead_id, d.channel, d.body, d.claims, d.validation, d.edit_ratio, d.sent_at, d.status, d.ai_body';
const LEAD_COLUMNS = 'id, workspace_id, store_url, rep_sub, state, lock_until, next_due_on, dormant_count';

function toLead(row: LeadRow): Lead {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    storeUrl: row.store_url,
    repId: row.rep_sub,
    state: row.state,
    lockUntil: row.lock_until,
    nextDueOn: row.next_due_on,
    dormantCount: row.dormant_count,
  };
}

export class D1StoreRepository {
  constructor(private readonly db: D1Like) {}

  /** Writes the store URL identity and this workspace's details for it. Other workspaces' details are untouched. */
  async upsertStore(workspaceId: string, store: StoreIdentity): Promise<void> {
    await this.db
      .prepare('INSERT INTO stores (normalized_url) VALUES (?) ON CONFLICT (normalized_url) DO NOTHING')
      .bind(store.normalizedUrl)
      .run();
    await this.db
      .prepare(
        `INSERT INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (workspace_id, store_url) DO UPDATE SET
           trade_name = excluded.trade_name,
           industry = excluded.industry,
           municipality = excluded.municipality`,
      )
      .bind(workspaceId, store.normalizedUrl, store.tradeName, store.industry, store.municipality)
      .run();
  }

  /** The store details as this workspace knows them. Null when the workspace has no profile for the store. */
  async getStore(workspaceId: string, normalizedUrl: string): Promise<StoreIdentity | null> {
    const row = await this.db
      .prepare(
        'SELECT store_url AS normalized_url, trade_name, industry, municipality FROM workspace_store_profiles WHERE workspace_id = ? AND store_url = ?',
      )
      .bind(workspaceId, normalizedUrl)
      .first<StoreRow>();
    return row === null
      ? null
      : {
          normalizedUrl: row.normalized_url,
          tradeName: row.trade_name,
          industry: row.industry,
          municipality: row.municipality,
        };
  }
}

// Gates a statement in a batch on the previous statement having changed a row (the guard of that batch).
// Multi-line so the fragment carries no quoted sentence (hardcoded-text convention).
const GATE_ON_PREVIOUS_WRITE = `
  AND changes() = 1`;

// Extends a lead UPDATE: the bound draft must be the lead's newest unsent active draft and store a passing result
// (issue 101). Multi-line so the fragment carries no quoted sentence (hardcoded-text convention).
const LATEST_SENDABLE_DRAFT_GUARD = `
           AND ? = (
             SELECT d.id FROM drafts d
             WHERE d.lead_id = leads.id AND d.sent_at IS NULL AND d.status = 'active'
               AND json_extract(d.validation, '$.sendable') = 1
               AND d.rowid = (
                 SELECT MAX(n.rowid) FROM drafts n
                 WHERE n.lead_id = leads.id AND n.sent_at IS NULL AND n.status = 'active'
               )
           )`;

/**
 * The state history row of a lead change (requirements 9). It must follow the lead UPDATE directly in the same batch:
 * it is written only when that UPDATE changed a row, so a refused or stale write leaves no history behind.
 */
function stateHistoryStatement(db: D1Like, leadId: string, state: string, at: string): D1Statement {
  return db
    .prepare(
      `INSERT INTO lead_state_history (id, lead_id, state, changed_at)
       SELECT ?, ?, ?, ? WHERE changes() > 0`,
    )
    .bind(crypto.randomUUID(), leadId, state, at);
}

export class D1LeadRepository {
  /** `now` is the clock for recorded_at stamps (UTC); tests pass a fixed one. */
  constructor(
    private readonly db: D1Like,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private stamp(): string {
    return this.now().toISOString();
  }

  private async leadRow(workspaceId: string, leadId: string): Promise<Lead | null> {
    const row = await this.db
      .prepare(`SELECT ${LEAD_COLUMNS} FROM leads WHERE id = ? AND workspace_id = ?`)
      .bind(leadId, workspaceId)
      .first<LeadRow>();
    return row === null ? null : toLead(row);
  }

  /** Writes require the row to belong to the workspace; otherwise the write is refused, not ignored. */
  private async requireLead(workspaceId: string, leadId: string): Promise<void> {
    if ((await this.leadRow(workspaceId, leadId)) === null) throw new NotInWorkspaceError('lead', leadId);
  }

  async createLead(lead: NewLead): Promise<void> {
    const at = this.stamp();
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, optout_token_hash, recorded_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(lead.id, lead.workspaceId, lead.storeUrl, lead.repId, lead.state, lead.optOutTokenHash, at),
      this.db
        .prepare('INSERT INTO lead_state_history (id, lead_id, state, changed_at) VALUES (?, ?, ?, ?)')
        .bind(crypto.randomUUID(), lead.id, lead.state, at),
    ]);
  }

  async getLead(workspaceId: string, leadId: string): Promise<Lead | null> {
    return this.leadRow(workspaceId, leadId);
  }

  /** Finds a lead by the hash of its opt-out token (10, the stop page). */
  async getLeadByOptOutTokenHash(tokenHash: string): Promise<Lead | null> {
    const row = await this.db
      .prepare(`SELECT ${LEAD_COLUMNS} FROM leads WHERE optout_token_hash = ?`)
      .bind(tokenHash)
      .first<LeadRow>();
    return row === null ? null : toLead(row);
  }

  async listLeads(workspaceId: string): Promise<Lead[]> {
    const { results } = await this.db
      .prepare(`SELECT ${LEAD_COLUMNS} FROM leads WHERE workspace_id = ? ORDER BY id`)
      .bind(workspaceId)
      .all<LeadRow>();
    return results.map(toLead);
  }

  /** Writes the lead status, then marks the follow-up notices the change has cancelled as read (6.2). */
  async updateLeadStatus(workspaceId: string, leadId: string, patch: LeadStatusPatch): Promise<void> {
    await this.requireLead(workspaceId, leadId);
    await this.db.batch(this.statusStatements(workspaceId, leadId, patch, ''));
    await sweepCancelledFollowUpNotices(this.db, workspaceId, leadId, formatJst(this.now())).run();
  }

  /**
   * Writes the lead status only while the stored state is still `expectedState`. Returns false (and writes nothing)
   * when another actor moved the lead in the meantime, so a stale read never overwrites a newer state.
   * With `sendableLatestDraftId`, the write also requires that draft to still be the lead's newest unsent active
   * draft and to store a passing result (issue 101): the check is part of the same UPDATE, so a failing text saved
   * after it, or a lead moved meanwhile, leaves the state and the history untouched.
   */
  async updateLeadStatusIfState(
    workspaceId: string,
    leadId: string,
    expectedState: string,
    patch: LeadStatusPatch,
    options: { readonly sendableLatestDraftId?: string } = {},
  ): Promise<boolean> {
    await this.requireLead(workspaceId, leadId);
    const draftId = options.sendableLatestDraftId;
    const draftGuard = draftId === undefined ? '' : LATEST_SENDABLE_DRAFT_GUARD;
    const results = await this.db.batch([
      this.db
        .prepare(
          `UPDATE leads SET state = ?, lock_until = ?, next_due_on = ?, dormant_count = ?
           WHERE id = ? AND workspace_id = ? AND state = ?${draftGuard}`,
        )
        .bind(
          patch.state,
          assertOptionalCalendarDate(patch.lockUntil, 'lockUntil'),
          assertOptionalCalendarDate(patch.nextDueOn, 'nextDueOn'),
          patch.dormantCount,
          leadId,
          workspaceId,
          expectedState,
          ...(draftId === undefined ? [] : [draftId]),
        ),
      stateHistoryStatement(this.db, leadId, patch.state, this.stamp()),
    ]);
    if (changesOf(results[0]) !== 1) return false;
    await sweepCancelledFollowUpNotices(this.db, workspaceId, leadId, formatJst(this.now())).run();
    return true;
  }

  /**
   * Moves the lead to its stopped status and voids its unsent active drafts in ONE batch (6.3, 10): a draft prepared
   * before the stop must never be sent afterwards. Sent drafts are history and stay as they are. The cancelled
   * follow-up notices are read afterwards, outside the batch, so a notice failure never undoes the stop.
   */
  async stopLead(workspaceId: string, leadId: string, patch: LeadStatusPatch): Promise<void> {
    await this.requireLead(workspaceId, leadId);
    await this.db.batch([
      ...this.statusStatements(workspaceId, leadId, patch, ''),
      this.db
        .prepare("UPDATE drafts SET status = 'voided' WHERE lead_id = ? AND sent_at IS NULL AND status = 'active'")
        .bind(leadId),
    ]);
    await sweepCancelledFollowUpNotices(this.db, workspaceId, leadId, formatJst(this.now())).run();
  }

  /**
   * The lead status UPDATE and its state history row, as statements (not run). `extraWhere` is a fixed SQL fragment,
   * never user input. The history row follows the UPDATE directly, so it is written only when the UPDATE changed a row.
   */
  private statusStatements(
    workspaceId: string,
    leadId: string,
    patch: LeadStatusPatch,
    extraWhere: string,
  ): D1Statement[] {
    const at = this.stamp();
    const update = this.db
      .prepare(
        `UPDATE leads SET state = ?, eligibility = COALESCE(?, eligibility),
           eligibility_at = CASE WHEN ? IS NULL THEN eligibility_at ELSE ? END, lock_until = ?, next_due_on = ?,
           dormant_count = ? WHERE id = ? AND workspace_id = ? ${extraWhere}`,
      )
      .bind(
        patch.state,
        patch.eligibility ?? null,
        patch.eligibility ?? null,
        at,
        assertOptionalCalendarDate(patch.lockUntil, 'lockUntil'),
        assertOptionalCalendarDate(patch.nextDueOn, 'nextDueOn'),
        patch.dormantCount,
        leadId,
        workspaceId,
      );
    return [update, stateHistoryStatement(this.db, leadId, patch.state, at)];
  }

  // -- Observations (4.1). An unconfirmed item is a row with value 'null' and no evidence. ----

  async saveObservations(workspaceId: string, leadId: string, set: ObservationSet): Promise<void> {
    await this.requireLead(workspaceId, leadId);
    const statements: D1Statement[] = OBSERVATION_ITEM_IDS.map((itemId) => {
      const observation: Observation<unknown> = set[itemId];
      const confirmed = observation.status === 'confirmed';
      return this.db
        .prepare(
          `INSERT INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (lead_id, item_id) DO UPDATE SET
             value = excluded.value, evidence_url = excluded.evidence_url, observed_on = excluded.observed_on`,
        )
        .bind(
          `${leadId}:${itemId}`,
          leadId,
          itemId,
          toJson(confirmed ? observation.value : null),
          confirmed ? observation.evidenceUrl : null,
          confirmed ? assertCalendarDate(observation.observedOn, 'observedOn') : null,
        );
    });
    await this.db.batch(statements);
  }

  async getObservations(workspaceId: string, leadId: string): Promise<ObservationSet | null> {
    if ((await this.leadRow(workspaceId, leadId)) === null) return null;
    const { results } = await this.db
      .prepare('SELECT item_id, value, evidence_url, observed_on FROM observations WHERE lead_id = ?')
      .bind(leadId)
      .all<ObservationRow>();
    const set: Record<string, Observation<unknown>> = {};
    for (const itemId of OBSERVATION_ITEM_IDS) set[itemId] = { status: 'unconfirmed' };
    for (const row of results) {
      if (row.evidence_url === null || row.observed_on === null) continue;
      set[row.item_id] = {
        status: 'confirmed',
        value: fromJson(row.value),
        evidenceUrl: row.evidence_url,
        observedOn: row.observed_on,
      };
    }
    return set as ObservationSet;
  }

  // -- Diagnoses (4.3 to 4.5). The stored envelope carries the Core fields that have no column. --

  async saveDiagnosis(
    workspaceId: string,
    leadId: string,
    input: { readonly id: string; readonly diagnosis: Diagnosis; readonly createdAt: Instant },
  ): Promise<void> {
    await this.requireLead(workspaceId, leadId);
    const { diagnosis } = input;
    const { fit, primaryAxis } = fitToDb(diagnosis.fit);
    const envelope = toJson({
      industry: diagnosis.industry,
      diagnosedOn: assertCalendarDate(diagnosis.diagnosedOn, 'diagnosedOn'),
      axes: diagnosis.axes,
    });
    await this.db
      .prepare(
        `INSERT INTO diagnoses (id, lead_id, axis_severities, primary_axis, fit, valid_until, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        input.id,
        leadId,
        envelope,
        primaryAxis === null ? null : axisToDb(primaryAxis),
        fit,
        assertCalendarDate(diagnosis.validUntil, 'validUntil'),
        assertJstInstant(input.createdAt, 'createdAt'),
      )
      .run();
  }

  async latestDiagnosis(workspaceId: string, leadId: string): Promise<Diagnosis | null> {
    if ((await this.leadRow(workspaceId, leadId)) === null) return null;
    const row = await this.db
      .prepare(
        `SELECT id, axis_severities, primary_axis, fit, valid_until FROM diagnoses
         WHERE lead_id = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .bind(leadId)
      .first<DiagnosisRow>();
    if (row === null) return null;
    const envelope = fromJson<Pick<Diagnosis, 'industry' | 'diagnosedOn' | 'axes'>>(row.axis_severities);
    return {
      industry: envelope.industry,
      diagnosedOn: envelope.diagnosedOn,
      validUntil: row.valid_until,
      axes: envelope.axes,
      fit: fitFromDb(row.fit, row.primary_axis),
    };
  }

  // -- Drafts (5). -------------------------------------------------------------------------------

  async createDraft(
    workspaceId: string,
    leadId: string,
    input: {
      readonly id: string;
      readonly channel: Channel;
      readonly result: DraftResult;
      readonly validation: ValidationResult;
      readonly aiBody?: string | null;
    },
  ): Promise<void> {
    await this.requireLead(workspaceId, leadId);
    await this.insertDraft(leadId, input).run();
  }

  private insertDraft(
    leadId: string,
    input: {
      readonly id: string;
      readonly channel: Channel;
      readonly result: DraftResult;
      readonly validation: ValidationResult;
      readonly aiBody?: string | null;
    },
  ): D1Statement {
    return this.db
      .prepare(
        'INSERT INTO drafts (id, lead_id, channel, body, claims, validation, ai_body) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        input.id,
        leadId,
        input.channel,
        input.result.body,
        toJson(input.result.claims),
        toJson(input.validation),
        input.aiBody ?? null,
      );
  }

  /**
   * Creates the current draft of a lead and replaces its stop-page token hash in one batch (10): earlier unsent
   * drafts carry the old token, so they are voided (kept, not deleted) in the same batch.
   */
  async createDraftWithOptOutHash(
    workspaceId: string,
    leadId: string,
    input: {
      readonly id: string;
      readonly channel: Channel;
      readonly result: DraftResult;
      readonly validation: ValidationResult;
      readonly aiBody?: string | null;
      /** A new hash replaces the lead's; null keeps it (a follow-up reuses the token already sent). */
      readonly optOutTokenHash: string | null;
      /** True when the token is unchanged and earlier unsent drafts stay valid (they are voided when one is sent). */
      readonly keepEarlierDrafts?: boolean;
    },
  ): Promise<void> {
    await this.requireLead(workspaceId, leadId);
    const hashUpdate =
      input.optOutTokenHash === null
        ? []
        : [
            this.db
              .prepare('UPDATE leads SET optout_token_hash = ? WHERE id = ? AND workspace_id = ?')
              .bind(input.optOutTokenHash, leadId, workspaceId),
          ];
    const voidEarlier =
      input.keepEarlierDrafts === true
        ? []
        : [
            this.db
              .prepare(
                "UPDATE drafts SET status = 'voided' WHERE lead_id = ? AND sent_at IS NULL AND status = 'active'",
              )
              .bind(leadId),
          ];
    await this.db.batch([...voidEarlier, this.insertDraft(leadId, input), ...hashUpdate]);
  }

  /** The stored hash of the lead's stop-page token (never the token). Null when the lead is not in the workspace. */
  async getOptOutTokenHash(workspaceId: string, leadId: string): Promise<string | null> {
    const row = await this.db
      .prepare('SELECT optout_token_hash FROM leads WHERE id = ? AND workspace_id = ?')
      .bind(leadId, workspaceId)
      .first<{ optout_token_hash: string }>();
    return row === null ? null : row.optout_token_hash;
  }

  private async draftRow(workspaceId: string, draftId: string): Promise<DraftRow | null> {
    return this.db
      .prepare(
        `SELECT ${DRAFT_COLUMNS} FROM drafts d JOIN leads l ON l.id = d.lead_id WHERE d.id = ? AND l.workspace_id = ?`,
      )
      .bind(draftId, workspaceId)
      .first<DraftRow>();
  }

  private static toStoredDraft(row: DraftRow): StoredDraft {
    return {
      id: row.id,
      leadId: row.lead_id,
      channel: row.channel,
      result: { body: row.body, claims: fromJson(row.claims ?? 'null') ?? [] },
      validation: fromJson(row.validation ?? 'null'),
      editRatio: row.edit_ratio,
      sentAt: row.sent_at,
      status: row.status,
      aiBody: row.ai_body,
    };
  }

  async getDraft(workspaceId: string, draftId: string): Promise<StoredDraft | null> {
    const row = await this.draftRow(workspaceId, draftId);
    return row === null ? null : D1LeadRepository.toStoredDraft(row);
  }

  private async latestDraft(workspaceId: string, leadId: string, sent: boolean): Promise<StoredDraft | null> {
    const unsent = `SELECT ${DRAFT_COLUMNS} FROM drafts d JOIN leads l ON l.id = d.lead_id
         WHERE d.lead_id = ? AND l.workspace_id = ? AND d.sent_at IS NULL AND d.status = 'active'
         ORDER BY d.rowid DESC LIMIT 1`;
    const sentOnes = `SELECT ${DRAFT_COLUMNS} FROM drafts d JOIN leads l ON l.id = d.lead_id
         WHERE d.lead_id = ? AND l.workspace_id = ? AND d.sent_at IS NOT NULL
         ORDER BY d.rowid DESC LIMIT 1`;
    const row = await this.db
      .prepare(sent ? sentOnes : unsent)
      .bind(leadId, workspaceId)
      .first<DraftRow>();
    return row === null ? null : D1LeadRepository.toStoredDraft(row);
  }

  /** The current unsent draft: the newest active one. Null when none exists. */
  async latestActiveDraft(workspaceId: string, leadId: string): Promise<StoredDraft | null> {
    return this.latestDraft(workspaceId, leadId, false);
  }

  /** The newest draft that was marked as sent. Null when nothing was sent. */
  async latestSentDraft(workspaceId: string, leadId: string): Promise<StoredDraft | null> {
    return this.latestDraft(workspaceId, leadId, true);
  }

  /** Writes the edited text and its validation. Only an unsent active draft changes; true when one did (5.4). */
  async updateUnsentDraft(
    workspaceId: string,
    draftId: string,
    input: { readonly body: string; readonly claims?: readonly Claim[]; readonly validation: ValidationResult },
  ): Promise<boolean> {
    // The claims are replaced only when given: an edit that re-enters them stores them with the text.
    const result = await this.db
      .prepare(
        `UPDATE drafts SET body = ?, claims = COALESCE(?, claims), validation = ? WHERE id = ? AND sent_at IS NULL AND status = 'active'
           AND lead_id IN (SELECT id FROM leads WHERE workspace_id = ?)`,
      )
      .bind(
        input.body,
        input.claims === undefined ? null : toJson(input.claims),
        toJson(input.validation),
        draftId,
        workspaceId,
      )
      .run();
    return changesOf(result) === 1;
  }

  /**
   * Marks an unsent active draft as sent, once. True when this call did it; false when the draft was already sent,
   * voided or not in the workspace (the caller refuses). The edit ratio is null for a hand-written draft.
   */
  async markDraftSent(
    workspaceId: string,
    draftId: string,
    input: { readonly sentAt: Instant; readonly editRatio: number | null },
  ): Promise<boolean> {
    const result = await this.db
      .prepare(
        `UPDATE drafts SET sent_at = ?, edit_ratio = ? WHERE id = ? AND sent_at IS NULL AND status = 'active'
           AND lead_id IN (SELECT id FROM leads WHERE workspace_id = ?)`,
      )
      .bind(assertJstInstant(input.sentAt, 'sentAt'), input.editRatio, draftId, workspaceId)
      .run();
    return changesOf(result) === 1;
  }

  /**
   * Marks the draft sent, appends the contact event and moves the lead as ONE D1 batch. The conditional draft update is
   * the guard: when it does not match (already sent, voided, other workspace), every later statement is gated on
   * changes() and writes nothing, and this returns false (the caller refuses explicitly).
   */
  async recordDraftSent(
    workspaceId: string,
    leadId: string,
    draftId: string,
    input: {
      /** The state the send decision was made in. A lead that moved meanwhile (e.g. stopped) refuses the send. */
      readonly expectedState: LeadState;
      readonly sentAt: Instant;
      readonly editRatio: number | null;
      readonly event: {
        readonly id: string;
        readonly kind: ContactKind;
        readonly channel: Channel | null;
        readonly occurredOn: CalendarDate;
      };
      readonly status: LeadStatusPatch;
    },
  ): Promise<boolean> {
    const results = await this.db.batch([
      this.db
        .prepare(
          `UPDATE drafts SET sent_at = ?, edit_ratio = ? WHERE id = ? AND lead_id = ? AND sent_at IS NULL AND status = 'active'
             AND lead_id IN (SELECT id FROM leads WHERE workspace_id = ? AND state = ?)`,
        )
        .bind(
          assertJstInstant(input.sentAt, 'sentAt'),
          input.editRatio,
          draftId,
          leadId,
          workspaceId,
          input.expectedState,
        ),
      this.db
        .prepare(
          `INSERT INTO contact_events (id, lead_id, kind, channel, occurred_on, recorded_at)
           SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1`,
        )
        .bind(
          input.event.id,
          leadId,
          input.event.kind,
          input.event.channel,
          assertCalendarDate(input.event.occurredOn, 'occurredOn'),
          this.stamp(),
        ),
      ...this.statusStatements(workspaceId, leadId, input.status, GATE_ON_PREVIOUS_WRITE),
      // Other unsent drafts of this contact round must not be sent afterwards (as a stray duplicate or follow-up).
      this.db
        .prepare(
          "UPDATE drafts SET status = 'voided' WHERE lead_id = ? AND sent_at IS NULL AND status = 'active' AND changes() = 1",
        )
        .bind(leadId),
    ]);
    const claimed = changesOf(results[0]) === 1;
    if (claimed && (changesOf(results[1]) !== 1 || changesOf(results[2]) !== 1)) {
      throw new NotInWorkspaceError('lead', leadId);
    }
    return claimed;
  }

  // -- Contact events (5.4). ---------------------------------------------------------------------

  /**
   * Records a first contact made by phone or visit (4.6): the lead moves and the contact event is appended as ONE
   * D1 batch. The lead UPDATE is the claim (it matches only while the lead is still in `expectedState`); when it
   * does not match, the event is not written and this returns false. The event kind is `sent_initial` because the
   * contact opens the contact round; it has no draft and no sent text. Unsent active drafts of the lead are voided in
   * the same batch (kept, not deleted), as when a draft is marked sent.
   */
  async recordPhoneVisitContact(
    workspaceId: string,
    leadId: string,
    input: {
      readonly expectedState: LeadState;
      readonly eventId: string;
      readonly occurredOn: CalendarDate;
      readonly status: LeadStatusPatch;
    },
  ): Promise<boolean> {
    const at = this.stamp();
    const results = await this.db.batch([
      this.db
        .prepare(
          `UPDATE leads SET state = ?, eligibility = COALESCE(?, eligibility),
             eligibility_at = CASE WHEN ? IS NULL THEN eligibility_at ELSE ? END, lock_until = ?, next_due_on = ?,
             dormant_count = ? WHERE id = ? AND workspace_id = ? AND state = ?`,
        )
        .bind(
          input.status.state,
          input.status.eligibility ?? null,
          input.status.eligibility ?? null,
          at,
          assertOptionalCalendarDate(input.status.lockUntil, 'lockUntil'),
          assertOptionalCalendarDate(input.status.nextDueOn, 'nextDueOn'),
          input.status.dormantCount,
          leadId,
          workspaceId,
          input.expectedState,
        ),
      stateHistoryStatement(this.db, leadId, input.status.state, at),
      this.db
        .prepare(
          `INSERT INTO contact_events (id, lead_id, kind, channel, occurred_on, recorded_at)
           SELECT ?, ?, 'sent_initial', 'phone_visit', ?, ? WHERE changes() = 1`,
        )
        .bind(input.eventId, leadId, assertCalendarDate(input.occurredOn, 'occurredOn'), at),
      // The contact closes the first-message round: an unsent draft of it must never be sent afterwards (for example
      // as follow-up 1). Voided rows are kept. Gated on the event insert, so a failed claim voids nothing.
      this.db
        .prepare(
          "UPDATE drafts SET status = 'voided' WHERE lead_id = ? AND sent_at IS NULL AND status = 'active' AND changes() = 1",
        )
        .bind(leadId),
    ]);
    const claimed = changesOf(results[0]) === 1;
    if (claimed && changesOf(results[2]) !== 1) throw new NotInWorkspaceError('lead', leadId);
    return claimed;
  }

  async appendContactEvent(
    workspaceId: string,
    leadId: string,
    input: {
      readonly id: string;
      readonly kind: ContactKind;
      readonly channel: Channel | null;
      readonly occurredOn: CalendarDate;
    },
  ): Promise<void> {
    await this.requireLead(workspaceId, leadId);
    await this.db
      .prepare(
        'INSERT INTO contact_events (id, lead_id, kind, channel, occurred_on, recorded_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .bind(
        input.id,
        leadId,
        input.kind,
        input.channel,
        assertCalendarDate(input.occurredOn, 'occurredOn'),
        this.stamp(),
      )
      .run();
  }

  async listContactEvents(workspaceId: string, leadId: string): Promise<ContactEventRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT c.id, c.kind, c.channel, c.occurred_on FROM contact_events c JOIN leads l ON l.id = c.lead_id
         WHERE c.lead_id = ? AND l.workspace_id = ? ORDER BY c.occurred_on, c.id`,
      )
      .bind(leadId, workspaceId)
      .all<{ id: string; kind: ContactKind; channel: Channel | null; occurred_on: string }>();
    return results.map((row) => ({ id: row.id, kind: row.kind, channel: row.channel, occurredOn: row.occurred_on }));
  }

  // -- Reply classification (7). The reply body is never a parameter, so it is never stored. ----

  async saveReplyClassification(
    workspaceId: string,
    leadId: string,
    id: string,
    classification: ReplyClassification,
  ): Promise<void> {
    await this.requireLead(workspaceId, leadId);
    await this.db
      .prepare(
        `INSERT INTO reply_classifications
           (id, lead_id, intent, confidence, stop_probability, model, human_confirmed, classified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        leadId,
        classification.intent,
        classification.confidence,
        classification.stopProbability,
        classification.model,
        classification.humanConfirmed ? 1 : 0,
        assertJstInstant(classification.classifiedAt, 'classifiedAt'),
      )
      .run();
  }

  async latestReplyClassification(workspaceId: string, leadId: string): Promise<ReplyClassification | null> {
    if ((await this.leadRow(workspaceId, leadId)) === null) return null;
    const row = await this.db
      .prepare(
        `SELECT id, intent, confidence, stop_probability, model, human_confirmed, classified_at
         FROM reply_classifications WHERE lead_id = ? ORDER BY classified_at DESC, rowid DESC LIMIT 1`,
      )
      .bind(leadId)
      .first<ReplyRow>();
    if (row === null) return null;
    return {
      intent: row.intent,
      confidence: row.confidence,
      stopProbability: row.stop_probability,
      model: row.model,
      classifiedAt: row.classified_at,
      humanConfirmed: row.human_confirmed === 1,
    };
  }

  async confirmReplyClassification(workspaceId: string, classificationId: string): Promise<void> {
    const owned = await this.db
      .prepare(
        `SELECT r.id FROM reply_classifications r JOIN leads l ON l.id = r.lead_id
         WHERE r.id = ? AND l.workspace_id = ?`,
      )
      .bind(classificationId, workspaceId)
      .first<{ id: string }>();
    if (owned === null) throw new NotInWorkspaceError('reply_classification', classificationId);
    await this.db
      .prepare('UPDATE reply_classifications SET human_confirmed = 1 WHERE id = ?')
      .bind(classificationId)
      .run();
  }

  /** Marks the lead's newest classification as confirmed by a human. Returns false when there is none. */
  async confirmLatestReplyClassification(workspaceId: string, leadId: string): Promise<boolean> {
    const latest = await this.db
      .prepare(
        `SELECT r.id FROM reply_classifications r JOIN leads l ON l.id = r.lead_id
         WHERE r.lead_id = ? AND l.workspace_id = ? ORDER BY r.classified_at DESC, r.rowid DESC LIMIT 1`,
      )
      .bind(leadId, workspaceId)
      .first<{ id: string }>();
    if (latest === null) return false;
    await this.confirmReplyClassification(workspaceId, latest.id);
    return true;
  }

  // -- Meetings (8). ------------------------------------------------------------------------------

  /**
   * Creates a meeting only while the lead has none open (no outcome yet): one conditional INSERT, so a double submit
   * cannot create two. True when created; false when one is already open (the caller refuses as a conflict).
   */
  async createMeeting(
    workspaceId: string,
    leadId: string,
    input: { readonly id: string; readonly scheduledOn: CalendarDate | null },
  ): Promise<boolean> {
    await this.requireLead(workspaceId, leadId);
    const result = await this.db
      .prepare(
        `INSERT INTO meetings (id, lead_id, scheduled_on, recorded_at)
         SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM meetings WHERE lead_id = ? AND outcome IS NULL)`,
      )
      .bind(input.id, leadId, assertOptionalCalendarDate(input.scheduledOn, 'scheduledOn'), this.stamp(), leadId)
      .run();
    return changesOf(result) === 1;
  }

  /**
   * Records the outcome. For 'continued', the next date is stored on the meeting (meetings.next_on)
   * and also written to leads.next_due_on, the lead's current next step.
   */
  async setMeetingOutcome(workspaceId: string, meetingId: string, outcome: MeetingOutcome): Promise<void> {
    const owner = await this.db
      .prepare(
        `SELECT m.lead_id FROM meetings m JOIN leads l ON l.id = m.lead_id
         WHERE m.id = ? AND l.workspace_id = ?`,
      )
      .bind(meetingId, workspaceId)
      .first<{ lead_id: string }>();
    if (owner === null) throw new NotInWorkspaceError('meeting', meetingId);
    const lostReason = outcome.result === 'lost' ? lostReasonToDb(outcome.reason) : null;
    const nextOn = outcome.result === 'continued' ? assertCalendarDate(outcome.nextOn, 'nextOn') : null;
    const statements: D1Statement[] = [
      this.db
        .prepare('UPDATE meetings SET outcome = ?, lost_reason = ?, next_on = ?, outcome_recorded_at = ? WHERE id = ?')
        .bind(outcome.result, lostReason, nextOn, this.stamp(), meetingId),
    ];
    if (nextOn !== null) {
      statements.push(
        this.db
          .prepare('UPDATE leads SET next_due_on = ? WHERE id = ? AND workspace_id = ?')
          .bind(nextOn, owner.lead_id, workspaceId),
      );
    }
    await this.db.batch(statements);
  }

  /**
   * Records a meeting outcome, the next meeting (for 'continued') and the lead move as ONE D1 batch. The guard is the
   * meeting update: it matches only an undecided meeting of a lead that is still in `expectedState`. When it does not
   * match, every later statement is gated on changes() and writes nothing, and this returns false.
   */
  async recordMeetingOutcome(
    workspaceId: string,
    leadId: string,
    meetingId: string,
    input: {
      readonly expectedState: LeadState;
      readonly outcome: MeetingOutcome;
      readonly nextMeetingId: string | null;
      readonly status: LeadStatusPatch;
    },
  ): Promise<boolean> {
    const { outcome } = input;
    const lostReason = outcome.result === 'lost' ? lostReasonToDb(outcome.reason) : null;
    const nextOn = outcome.result === 'continued' ? assertCalendarDate(outcome.nextOn, 'nextOn') : null;
    if ((nextOn === null) !== (input.nextMeetingId === null)) throw new TypeError('next_meeting_mismatch');
    const statements: D1Statement[] = [
      this.db
        .prepare(
          `UPDATE meetings SET outcome = ?, lost_reason = ?, next_on = ?, outcome_recorded_at = ?
            WHERE id = ? AND lead_id = ? AND outcome IS NULL
              AND EXISTS (SELECT 1 FROM leads WHERE id = ? AND workspace_id = ? AND state = ?)`,
        )
        .bind(
          outcome.result,
          lostReason,
          nextOn,
          this.stamp(),
          meetingId,
          leadId,
          leadId,
          workspaceId,
          input.expectedState,
        ),
      ...this.statusStatements(workspaceId, leadId, input.status, GATE_ON_PREVIOUS_WRITE),
    ];
    if (nextOn !== null && input.nextMeetingId !== null) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO meetings (id, lead_id, scheduled_on, recorded_at)
             SELECT ?, ?, ?, ? WHERE changes() = 1`,
          )
          .bind(input.nextMeetingId, leadId, nextOn, this.stamp()),
      );
    }
    const results = await this.db.batch(statements);
    const claimed = changesOf(results[0]) === 1;
    if (claimed && results.slice(1).some((result) => changesOf(result) !== 1))
      throw new NotInWorkspaceError('lead', leadId);
    return claimed;
  }

  async listMeetings(workspaceId: string, leadId: string): Promise<MeetingRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT m.id, m.scheduled_on, m.outcome, m.lost_reason, m.next_on
         FROM meetings m JOIN leads l ON l.id = m.lead_id
         WHERE m.lead_id = ? AND l.workspace_id = ? ORDER BY m.recorded_at, m.rowid`,
      )
      .bind(leadId, workspaceId)
      .all<MeetingRow>();
    return results.map((row) => ({
      id: row.id,
      scheduledOn: row.scheduled_on,
      outcome: toMeetingOutcome(row),
    }));
  }

  // -- Stop ledger (10, 6.3). One entry per workspace and store; a repeat is ignored. -----------

  async recordOptOut(entry: OptOutEntry): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO opt_outs (workspace_id, store_url, source, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (workspace_id, store_url) DO NOTHING`,
      )
      .bind(
        entry.workspaceId,
        entry.storeUrl,
        optOutSourceToDb(entry.source),
        assertJstInstant(entry.createdAt, 'createdAt'),
      )
      .run();
  }

  async getOptOut(workspaceId: string, storeUrl: string): Promise<OptOutEntry | null> {
    const row = await this.db
      .prepare(
        'SELECT workspace_id, store_url, source, created_at FROM opt_outs WHERE workspace_id = ? AND store_url = ?',
      )
      .bind(workspaceId, storeUrl)
      .first<OptOutRow>();
    return row === null
      ? null
      : {
          workspaceId: row.workspace_id,
          storeUrl: row.store_url,
          source: optOutSourceFromDb(row.source),
          createdAt: row.created_at,
        };
  }

  // -- Weekly reports (9). One report per workspace, rep and week. ------------------------------

  /** Saves a draft report. A confirmed report is never overwritten (use confirmWeeklyReport to confirm). */
  async upsertWeeklyReport(workspaceId: string, report: WeeklyReportRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO weekly_reports
           (id, workspace_id, rep_sub, week_start, aggregates, narrative, status, retroactive_recorded, confirmed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (workspace_id, rep_sub, week_start) DO UPDATE SET
           aggregates = excluded.aggregates, narrative = excluded.narrative, status = excluded.status,
           retroactive_recorded = excluded.retroactive_recorded, confirmed_at = excluded.confirmed_at
         WHERE weekly_reports.confirmed_at IS NULL`,
      )
      .bind(
        report.id,
        workspaceId,
        report.repSub,
        assertCalendarDate(report.weekStart, 'weekStart'),
        toJson(report.aggregates),
        report.narrative,
        report.status,
        report.retroactiveRecorded,
        report.status === 'confirmed' ? this.stamp() : null,
      )
      .run();
  }

  /**
   * Confirms a report with one conditional write: the row is created or a draft is updated only while
   * confirmed_at IS NULL. Returns false when the report was already confirmed (nothing is changed).
   */
  async confirmWeeklyReport(workspaceId: string, report: WeeklyReportRecord): Promise<boolean> {
    const result = await this.db
      .prepare(
        `INSERT INTO weekly_reports
           (id, workspace_id, rep_sub, week_start, aggregates, narrative, status, retroactive_recorded, confirmed_at)
         VALUES (?, ?, ?, ?, ?, ?, 'confirmed', ?, ?)
         ON CONFLICT (workspace_id, rep_sub, week_start) DO UPDATE SET
           aggregates = excluded.aggregates, narrative = excluded.narrative, status = 'confirmed',
           retroactive_recorded = excluded.retroactive_recorded, confirmed_at = excluded.confirmed_at
         WHERE weekly_reports.confirmed_at IS NULL`,
      )
      .bind(
        report.id,
        workspaceId,
        report.repSub,
        assertCalendarDate(report.weekStart, 'weekStart'),
        toJson(report.aggregates),
        report.narrative,
        report.retroactiveRecorded,
        this.stamp(),
      )
      .run();
    return changesOf(result) === 1;
  }

  /**
   * The workspace's Reps (active Reps, plus any rep who still has a confirmed report) and every confirmed
   * week. Drafts are never read here: this is the Owner's view.
   */
  async listConfirmedWeeklyReports(workspaceId: string): Promise<ConfirmedReportsOverview> {
    const reps = await this.db
      .prepare(
        `SELECT u.sub AS sub, u.display_name AS display_name FROM users u
         WHERE u.sub IN (
           SELECT user_sub FROM memberships WHERE workspace_id = ? AND role = 'Rep' AND left_at IS NULL
           UNION
           SELECT rep_sub FROM weekly_reports WHERE workspace_id = ? AND confirmed_at IS NOT NULL
         )
         ORDER BY u.display_name, u.sub`,
      )
      .bind(workspaceId, workspaceId)
      .all<{ sub: string; display_name: string }>();
    const weeks = await this.db
      .prepare(
        `SELECT rep_sub, week_start FROM weekly_reports
         WHERE workspace_id = ? AND confirmed_at IS NOT NULL ORDER BY week_start DESC`,
      )
      .bind(workspaceId)
      .all<{ rep_sub: string; week_start: string }>();
    return {
      reps: reps.results.map((row) => ({
        sub: row.sub,
        displayName: row.display_name,
        confirmedWeeks: weeks.results.filter((week) => week.rep_sub === row.sub).map((week) => week.week_start),
      })),
    };
  }

  async getWeeklyReport(
    workspaceId: string,
    repSub: string,
    weekStart: CalendarDate,
  ): Promise<WeeklyReportRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT id, rep_sub, week_start, aggregates, narrative, status, confirmed_at, retroactive_recorded
         FROM weekly_reports WHERE workspace_id = ? AND rep_sub = ? AND week_start = ?`,
      )
      .bind(workspaceId, repSub, weekStart)
      .first<WeeklyRow>();
    return row === null
      ? null
      : {
          id: row.id,
          repSub: row.rep_sub,
          weekStart: row.week_start,
          aggregates: fromJson<WeeklyAggregates>(row.aggregates),
          narrative: row.narrative,
          status: row.status,
          retroactiveRecorded: row.retroactive_recorded,
          confirmedAt: row.confirmed_at,
        };
  }
}

/** Number of rows a write changed (D1 reports it in meta.changes). Anything else is an explicit error. */
function changesOf(result: unknown): number {
  const meta = (result as { meta?: { changes?: unknown } } | null)?.meta;
  if (typeof meta?.changes !== 'number') throw new TypeError('d1_result_without_changes');
  return meta.changes;
}

export function toMeetingOutcome(row: MeetingRow): MeetingOutcome | null {
  if (row.outcome === null) return null;
  if (row.outcome === 'won') return { result: 'won' };
  if (row.outcome === 'lost') return { result: 'lost', reason: lostReasonFromDb(row.lost_reason ?? '') };
  if (row.next_on === null) throw new TypeError(`continued_meeting_without_next_date:${row.id}`);
  return { result: 'continued', nextOn: row.next_on };
}
