import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { D1Like, D1Statement } from '../../../../src/app/adapters/d1/database';
import { D1LeadRepository, D1StoreRepository } from '../../../../src/app/adapters/d1/leads';
import { D1WorkspaceRepository } from '../../../../src/app/adapters/d1/workspaces';
import type { Diagnosis, ObservationSet, ValidationResult } from '../../../../src/core/types';

// Requirements 4 (observations, diagnosis), 5 (drafts), 6 (states), 7 (reply), 8 (meeting),
// 10 (stop ledger), 9 (weekly report), 11.4 (no reply body, no personal data), 2 (isolation).
const MIGRATION = ['0001_init.sql', '0002_meeting_next_on.sql', '0003_notifications.sql', '0005_notifications_recipient_unique.sql', '0006_banned_phrases.sql', '0007_weekly_retroactive.sql', '0008_reply_manual_classification.sql', '0009_draft_ai_body.sql', '0010_workspace_store_profiles.sql', '0011_lead_state_history.sql']
  .map((name) => readFileSync(resolve(__dirname, '../../../../migrations', name), 'utf8'))
  .join('\n');

function d1Over(db: DatabaseSync): D1Like {
  return {
    prepare(sql: string): D1Statement {
      const stmt = db.prepare(sql);
      let bound: SQLInputValue[] = [];
      const statement: D1Statement = {
        bind(...values: unknown[]) {
          bound = values as SQLInputValue[];
          return statement;
        },
        async first<T>() {
          return (stmt.get(...bound) as T | undefined) ?? null;
        },
        async all<T>() {
          return { results: stmt.all(...bound) as T[] };
        },
        async run() {
          return { success: true, meta: { changes: Number(stmt.run(...bound).changes) } };
        },
      };
      return statement;
    },
    async batch(statements: D1Statement[]) {
      db.exec('BEGIN');
      try {
        const out: unknown[] = [];
        for (const s of statements) out.push(await s.run());
        db.exec('COMMIT');
        return out;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

const JST = '2026-12-10T09:00:00+09:00';
const STORE_URL = 'https://shop.example.jp/';

let db: DatabaseSync;
let leads: D1LeadRepository;
let stores: D1StoreRepository;

function unconfirmedSet(): ObservationSet {
  const ids = [
    'E1',
    'E2',
    'E3',
    'M1',
    'M2',
    'M3',
    'D1',
    'D2',
    'D3',
    'D4',
    'C1',
    'C2',
    'C3',
    'A1',
    'A2',
    'A3',
    'R1',
  ] as const;
  return Object.fromEntries(ids.map((id) => [id, { status: 'unconfirmed' as const }])) as ObservationSet;
}

function confirmedSet(): ObservationSet {
  return {
    ...unconfirmedSet(),
    E1: { status: 'confirmed', value: 'yes', evidenceUrl: STORE_URL, observedOn: '2026-12-09' },
    M1: { status: 'confirmed', value: 'store_site', evidenceUrl: `${STORE_URL}contact`, observedOn: '2026-12-09' },
    D2: { status: 'confirmed', value: 12, evidenceUrl: STORE_URL, observedOn: '2026-12-09' },
    D4: { status: 'confirmed', value: '2026-11-01', evidenceUrl: STORE_URL, observedOn: '2026-12-09' },
    C2: { status: 'confirmed', value: 3, evidenceUrl: STORE_URL, observedOn: '2026-12-09' },
    C3: { status: 'confirmed', value: [40, 55], evidenceUrl: STORE_URL, observedOn: '2026-12-09' },
  };
}

beforeEach(async () => {
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(MIGRATION);
  const handle = d1Over(db);
  const workspaces = new D1WorkspaceRepository(handle);
  leads = new D1LeadRepository(handle);
  stores = new D1StoreRepository(handle);
  await workspaces.upsertUser({ sub: 'sub-rep', displayName: 'Rep' });
  await workspaces.upsertUser({ sub: 'sub-rep-2', displayName: 'Rep Two' });
  await workspaces.createWorkspace({ id: 'ws-1', name: 'One', createdAt: JST });
  await workspaces.createWorkspace({ id: 'ws-2', name: 'Two', createdAt: JST });
  await stores.upsertStore('ws-1', {
    normalizedUrl: STORE_URL,
    tradeName: 'Salon Example',
    industry: 'hair_salon',
    municipality: 'Sample City',
  });
  await leads.createLead({
    id: 'lead-1',
    workspaceId: 'ws-1',
    storeUrl: STORE_URL,
    repId: 'sub-rep',
    state: 'Candidate',
    optOutTokenHash: 'hash-lead-1',
  });
});

afterEach(() => {
  db.close();
});

describe('D1StoreRepository', () => {
  it('upserts a store identity and reads it back', async () => {
    await stores.upsertStore('ws-1', {
      normalizedUrl: STORE_URL,
      tradeName: 'Salon Renamed',
      industry: 'hair_salon',
      municipality: 'Sample City',
    });
    expect(await stores.getStore('ws-1', STORE_URL)).toEqual({
      normalizedUrl: STORE_URL,
      tradeName: 'Salon Renamed',
      industry: 'hair_salon',
      municipality: 'Sample City',
    });
  });

  // Issue #53: store details are per workspace. Another workspace's entry for the same URL is never returned.
  it('returns each workspace its own details for the same store URL', async () => {
    await stores.upsertStore('ws-2', {
      normalizedUrl: STORE_URL,
      tradeName: 'Other Name',
      industry: 'restaurant',
      municipality: 'Elsewhere',
    });
    expect(await stores.getStore('ws-1', STORE_URL)).toMatchObject({ tradeName: 'Salon Example', industry: 'hair_salon' });
    expect(await stores.getStore('ws-2', STORE_URL)).toMatchObject({ tradeName: 'Other Name', industry: 'restaurant' });
  });

  it('returns null for a workspace that has no profile of the store', async () => {
    expect(await stores.getStore('ws-2', STORE_URL)).toBeNull();
  });

  it('a later upsert in one workspace leaves another workspace profile unchanged', async () => {
    await stores.upsertStore('ws-2', {
      normalizedUrl: STORE_URL,
      tradeName: 'Other Name',
      industry: 'restaurant',
      municipality: 'Elsewhere',
    });
    await stores.upsertStore('ws-1', {
      normalizedUrl: STORE_URL,
      tradeName: 'Salon Renamed',
      industry: 'hair_salon',
      municipality: 'Sample City',
    });
    expect(await stores.getStore('ws-2', STORE_URL)).toMatchObject({ tradeName: 'Other Name' });
  });
});

describe('D1LeadRepository leads', () => {
  it('reads a lead in Core shape and updates its state, due date and lock', async () => {
    expect(await leads.getLead('ws-1', 'lead-1')).toEqual({
      id: 'lead-1',
      workspaceId: 'ws-1',
      storeUrl: STORE_URL,
      repId: 'sub-rep',
      state: 'Candidate',
      lockUntil: null,
      nextDueOn: null,
      dormantCount: 0,
    });
    await leads.updateLeadStatus('ws-1', 'lead-1', {
      state: 'Contacted',
      eligibility: 'eligible',
      lockUntil: '2027-01-10',
      nextDueOn: '2026-12-17',
      dormantCount: 1,
    });
    expect(await leads.getLead('ws-1', 'lead-1')).toMatchObject({
      state: 'Contacted',
      lockUntil: '2027-01-10',
      nextDueOn: '2026-12-17',
      dormantCount: 1,
    });
  });

  it('updateLeadStatusIfState writes only while the stored state is the expected one', async () => {
    const patch = { state: 'NotFit', lockUntil: null, nextDueOn: null, dormantCount: 0 } as const;
    // Another user moved the lead after the caller read it as Candidate.
    await leads.updateLeadStatus('ws-1', 'lead-1', { ...patch, state: 'Ready' });
    expect(await leads.updateLeadStatusIfState('ws-1', 'lead-1', 'Candidate', patch)).toBe(false);
    expect(await leads.getLead('ws-1', 'lead-1')).toMatchObject({ state: 'Ready' });
    expect(await leads.updateLeadStatusIfState('ws-1', 'lead-1', 'Ready', patch)).toBe(true);
    expect(await leads.getLead('ws-1', 'lead-1')).toMatchObject({ state: 'NotFit' });
  });

  // Issue 101: Ready is written only while the lead is Candidate and the validated draft is still its latest active,
  // sendable draft, decided in the same batch as the write. A refused write leaves no history row.
  describe('updateLeadStatusIfState with a required sendable latest draft (issue 101)', () => {
    const ready = { state: 'Ready', lockUntil: null, nextDueOn: null, dormantCount: 0 } as const;
    const result = { body: 'Hello', claims: [] };
    const passing: ValidationResult = { sendable: true };
    const failing: ValidationResult = { sendable: false, violations: [{ rule: 'banned_phrase' }] };
    const historyOf = () =>
      (
        db.prepare('SELECT state FROM lead_state_history WHERE lead_id = ? ORDER BY rowid').all('lead-1') as {
          state: string;
        }[]
      ).map((row) => row.state);

    it('moves Candidate to Ready and records the history row when the draft is the latest sendable one', async () => {
      await leads.createDraft('ws-1', 'lead-1', { id: 'dr-1', channel: 'email', result, validation: passing });
      expect(
        await leads.updateLeadStatusIfState('ws-1', 'lead-1', 'Candidate', ready, { sendableLatestDraftId: 'dr-1' }),
      ).toBe(true);
      expect(await leads.getLead('ws-1', 'lead-1')).toMatchObject({ state: 'Ready' });
      expect(historyOf()).toEqual(['Candidate', 'Ready']);
    });

    it('writes nothing when a newer active draft was saved after the validated one', async () => {
      await leads.createDraft('ws-1', 'lead-1', { id: 'dr-1', channel: 'email', result, validation: passing });
      await leads.createDraft('ws-1', 'lead-1', { id: 'dr-2', channel: 'email', result, validation: failing });
      expect(
        await leads.updateLeadStatusIfState('ws-1', 'lead-1', 'Candidate', ready, { sendableLatestDraftId: 'dr-1' }),
      ).toBe(false);
      expect(await leads.getLead('ws-1', 'lead-1')).toMatchObject({ state: 'Candidate' });
      expect(historyOf()).toEqual(['Candidate']);
    });

    it('writes nothing when the validated draft now stores a failing result', async () => {
      await leads.createDraft('ws-1', 'lead-1', { id: 'dr-1', channel: 'email', result, validation: passing });
      await leads.updateUnsentDraft('ws-1', 'dr-1', { body: 'Hello again', validation: failing });
      expect(
        await leads.updateLeadStatusIfState('ws-1', 'lead-1', 'Candidate', ready, { sendableLatestDraftId: 'dr-1' }),
      ).toBe(false);
      expect(await leads.getLead('ws-1', 'lead-1')).toMatchObject({ state: 'Candidate' });
      expect(historyOf()).toEqual(['Candidate']);
    });

    it('writes nothing when the lead is no longer Candidate', async () => {
      await leads.createDraft('ws-1', 'lead-1', { id: 'dr-1', channel: 'email', result, validation: passing });
      db.prepare("UPDATE leads SET state = 'Stopped' WHERE id = 'lead-1'").run();
      expect(
        await leads.updateLeadStatusIfState('ws-1', 'lead-1', 'Candidate', ready, { sendableLatestDraftId: 'dr-1' }),
      ).toBe(false);
      expect(await leads.getLead('ws-1', 'lead-1')).toMatchObject({ state: 'Stopped' });
      expect(historyOf()).toEqual(['Candidate']);
    });

    it('writes nothing for a draft of another lead or one that was voided', async () => {
      await leads.createLead({
        id: 'lead-2',
        workspaceId: 'ws-1',
        storeUrl: STORE_URL,
        repId: 'sub-rep',
        state: 'Candidate',
        optOutTokenHash: 'hash-lead-2',
      });
      await leads.createDraft('ws-1', 'lead-2', { id: 'dr-other', channel: 'email', result, validation: passing });
      expect(
        await leads.updateLeadStatusIfState('ws-1', 'lead-1', 'Candidate', ready, {
          sendableLatestDraftId: 'dr-other',
        }),
      ).toBe(false);
      await leads.createDraft('ws-1', 'lead-1', { id: 'dr-1', channel: 'email', result, validation: passing });
      db.prepare("UPDATE drafts SET status = 'voided' WHERE id = 'dr-1'").run();
      expect(
        await leads.updateLeadStatusIfState('ws-1', 'lead-1', 'Candidate', ready, { sendableLatestDraftId: 'dr-1' }),
      ).toBe(false);
      expect(await leads.getLead('ws-1', 'lead-1')).toMatchObject({ state: 'Candidate' });
      expect(historyOf()).toEqual(['Candidate']);
    });
  });

  it('never returns a lead of another workspace', async () => {
    expect(await leads.getLead('ws-2', 'lead-1')).toBeNull();
    expect(await leads.listLeads('ws-2')).toEqual([]);
    await expect(
      leads.updateLeadStatus('ws-2', 'lead-1', {
        state: 'Lost',
        lockUntil: null,
        nextDueOn: null,
        dormantCount: 0,
      }),
    ).rejects.toThrow();
    expect((await leads.getLead('ws-1', 'lead-1'))?.state).toBe('Candidate');
  });

  it('finds the lead by the hash of its opt-out token and stores only the hash', async () => {
    expect((await leads.getLeadByOptOutTokenHash('hash-lead-1'))?.id).toBe('lead-1');
    const columns = (db.prepare('PRAGMA table_info(leads)').all() as { name: string }[]).map((c) => c.name);
    expect(columns).toContain('optout_token_hash');
    expect(columns).not.toContain('optout_token');
  });

  it('rejects a non-date due day', async () => {
    await expect(
      leads.updateLeadStatus('ws-1', 'lead-1', {
        state: 'Contacted',
        lockUntil: null,
        nextDueOn: '2026/12/17',
        dormantCount: 0,
      }),
    ).rejects.toThrow(TypeError);
  });
});

describe('observations', () => {
  it('round-trips all 17 items, keeping unconfirmed distinct from a confirmed no', async () => {
    await leads.saveObservations('ws-1', 'lead-1', confirmedSet());
    const read = await leads.getObservations('ws-1', 'lead-1');
    expect(read).toEqual(confirmedSet());
    expect(read?.E2).toEqual({ status: 'unconfirmed' });
  });

  it('stores a confirmed "no" as a confirmed value, not as unconfirmed', async () => {
    const set = unconfirmedSet();
    await leads.saveObservations('ws-1', 'lead-1', {
      ...set,
      D1: { status: 'confirmed', value: 'no', evidenceUrl: STORE_URL, observedOn: '2026-12-09' },
    });
    expect((await leads.getObservations('ws-1', 'lead-1'))?.D1).toEqual({
      status: 'confirmed',
      value: 'no',
      evidenceUrl: STORE_URL,
      observedOn: '2026-12-09',
    });
  });

  it('returns null for observations of a lead in another workspace and refuses to write them', async () => {
    expect(await leads.getObservations('ws-2', 'lead-1')).toBeNull();
    await expect(leads.saveObservations('ws-2', 'lead-1', confirmedSet())).rejects.toThrow();
    expect((await leads.getObservations('ws-1', 'lead-1'))?.E1).toEqual({ status: 'unconfirmed' });
  });
});

describe('diagnoses', () => {
  const diagnosis: Diagnosis = {
    industry: 'hair_salon',
    diagnosedOn: '2026-12-10',
    validUntil: '2027-03-10',
    axes: {
      discovery: { axis: 'discovery', severity: 'high', evidence: ['D1', 'D2'] },
      selection: { axis: 'selection', severity: 'none', evidence: [] },
      action: { axis: 'action', severity: 'cannot_assess', evidence: [] },
      return: { axis: 'return', severity: 'low', evidence: ['R1'] },
    },
    fit: { status: 'fit', primaryAxis: 'discovery' },
  };

  it('round-trips a diagnosis with its axes and fit', async () => {
    await leads.saveDiagnosis('ws-1', 'lead-1', { id: 'dg-1', diagnosis, createdAt: JST });
    expect(await leads.latestDiagnosis('ws-1', 'lead-1')).toEqual(diagnosis);
  });

  it('maps not-fit reasons to the stored fit values', async () => {
    const notFit: Diagnosis = {
      ...diagnosis,
      fit: { status: 'not_fit', reason: 'minor_issue', primaryAxis: 'return' },
    };
    await leads.saveDiagnosis('ws-1', 'lead-1', { id: 'dg-2', diagnosis: notFit, createdAt: JST });
    const row = db.prepare("SELECT fit, primary_axis FROM diagnoses WHERE id = 'dg-2'").get() as {
      fit: string;
      primary_axis: string;
    };
    expect(row).toEqual({ fit: 'not_fit_low', primary_axis: 'repeat' });
    expect(await leads.latestDiagnosis('ws-1', 'lead-1')).toEqual(notFit);
  });

  it('returns null for another workspace', async () => {
    await leads.saveDiagnosis('ws-1', 'lead-1', { id: 'dg-1', diagnosis, createdAt: JST });
    expect(await leads.latestDiagnosis('ws-2', 'lead-1')).toBeNull();
  });
});

describe('drafts and contact events', () => {
  const result = {
    body: 'Hello {tradeName}',
    claims: [{ sentence: 'A sentence', itemId: 'D2' as const, figure: 12 }],
  };
  const validation = { sendable: true as const };

  it('creates a draft, marks it sent with the edit ratio, and reads it back', async () => {
    await leads.createDraft('ws-1', 'lead-1', { id: 'dr-1', channel: 'email', result, validation });
    await leads.markDraftSent('ws-1', 'dr-1', { sentAt: JST, editRatio: 0.25 });
    expect(await leads.getDraft('ws-1', 'dr-1')).toEqual({
      id: 'dr-1',
      leadId: 'lead-1',
      channel: 'email',
      result,
      validation,
      editRatio: 0.25,
      sentAt: JST,
      status: 'active',
      aiBody: null,
    });
    expect(await leads.getDraft('ws-2', 'dr-1')).toBeNull();
  });

  it('keeps the AI text next to the edited text, and the latest active unsent draft is the current one', async () => {
    await leads.createDraft('ws-1', 'lead-1', { id: 'dr-1', channel: 'email', result, validation, aiBody: 'ai one' });
    await leads.createDraft('ws-1', 'lead-1', { id: 'dr-2', channel: 'contact_form', result, validation });
    expect((await leads.latestActiveDraft('ws-1', 'lead-1'))?.id).toBe('dr-2');
    expect((await leads.getDraft('ws-1', 'dr-1'))?.aiBody).toBe('ai one');
    expect(await leads.latestActiveDraft('ws-2', 'lead-1')).toBeNull();
  });

  it('creating a draft with a new opt-out hash voids earlier unsent drafts and replaces the hash in one batch', async () => {
    await leads.createDraft('ws-1', 'lead-1', { id: 'dr-1', channel: 'email', result, validation });
    await leads.createDraftWithOptOutHash('ws-1', 'lead-1', {
      id: 'dr-2',
      channel: 'email',
      result,
      validation,
      aiBody: 'ai',
      optOutTokenHash: 'new-hash',
    });
    expect((await leads.getDraft('ws-1', 'dr-1'))?.status).toBe('voided');
    expect((await leads.latestActiveDraft('ws-1', 'lead-1'))?.id).toBe('dr-2');
    expect(await leads.getOptOutTokenHash('ws-1', 'lead-1')).toBe('new-hash');
    expect((await leads.getLeadByOptOutTokenHash('new-hash'))?.id).toBe('lead-1');
    expect(await leads.getOptOutTokenHash('ws-2', 'lead-1')).toBeNull();
  });

  it('a null opt-out hash keeps the lead hash (a follow-up reuses the token already sent)', async () => {
    await leads.createDraftWithOptOutHash('ws-1', 'lead-1', {
      id: 'dr-1', channel: 'email', result, validation, optOutTokenHash: 'h-one',
    });
    await leads.createDraftWithOptOutHash('ws-1', 'lead-1', {
      id: 'dr-2', channel: 'email', result, validation, optOutTokenHash: null,
    });
    expect(await leads.getOptOutTokenHash('ws-1', 'lead-1')).toBe('h-one');
    expect((await leads.latestActiveDraft('ws-1', 'lead-1'))?.id).toBe('dr-2');
  });

  it('updates only an unsent active draft, and a sent draft is immutable', async () => {
    await leads.createDraft('ws-1', 'lead-1', { id: 'dr-1', channel: 'email', result, validation });
    expect(await leads.updateUnsentDraft('ws-1', 'dr-1', { body: 'edited', validation })).toBe(true);
    expect((await leads.getDraft('ws-1', 'dr-1'))?.result.body).toBe('edited');
    expect(await leads.updateUnsentDraft('ws-2', 'dr-1', { body: 'x', validation })).toBe(false);
    expect(await leads.markDraftSent('ws-1', 'dr-1', { sentAt: JST, editRatio: null })).toBe(true);
    expect(await leads.markDraftSent('ws-1', 'dr-1', { sentAt: JST, editRatio: 0.5 })).toBe(false);
    expect(await leads.updateUnsentDraft('ws-1', 'dr-1', { body: 'after', validation })).toBe(false);
    expect((await leads.getDraft('ws-1', 'dr-1'))?.result.body).toBe('edited');
    expect((await leads.latestSentDraft('ws-1', 'lead-1'))?.id).toBe('dr-1');
    expect(await leads.latestActiveDraft('ws-1', 'lead-1')).toBeNull();
  });

  it('a voided draft cannot be edited or marked sent', async () => {
    await leads.createDraft('ws-1', 'lead-1', { id: 'dr-1', channel: 'email', result, validation });
    db.prepare("UPDATE drafts SET status = 'voided' WHERE id = 'dr-1'").run();
    expect(await leads.updateUnsentDraft('ws-1', 'dr-1', { body: 'x', validation })).toBe(false);
    expect(await leads.markDraftSent('ws-1', 'dr-1', { sentAt: JST, editRatio: null })).toBe(false);
  });

  it('records contact events and lists them for the lead in its workspace only', async () => {
    await leads.appendContactEvent('ws-1', 'lead-1', {
      id: 'ce-1',
      kind: 'sent_initial',
      channel: 'email',
      occurredOn: '2026-12-10',
    });
    expect(await leads.listContactEvents('ws-1', 'lead-1')).toEqual([
      { id: 'ce-1', kind: 'sent_initial', channel: 'email', occurredOn: '2026-12-10' },
    ]);
    expect(await leads.listContactEvents('ws-2', 'lead-1')).toEqual([]);
  });
});

describe('reply classification', () => {
  it('stores the classification without any reply body column', async () => {
    await leads.saveReplyClassification('ws-1', 'lead-1', 'rc-1', {
      intent: 'question',
      confidence: 0.9,
      stopProbability: 0.05,
      model: 'jev-1.13.0',
      classifiedAt: JST,
      humanConfirmed: false,
    });
    expect(await leads.latestReplyClassification('ws-1', 'lead-1')).toEqual({
      intent: 'question',
      confidence: 0.9,
      stopProbability: 0.05,
      model: 'jev-1.13.0',
      classifiedAt: JST,
      humanConfirmed: false,
    });
    const columns = (db.prepare('PRAGMA table_info(reply_classifications)').all() as { name: string }[]).map(
      (c) => c.name,
    );
    expect(columns.filter((c) => /body|text|content|email|phone/i.test(c))).toEqual([]);
  });

  it('marks a classification as human-confirmed only inside its workspace', async () => {
    await leads.saveReplyClassification('ws-1', 'lead-1', 'rc-1', {
      intent: 'interested',
      confidence: 0.8,
      stopProbability: 0.1,
      model: 'jev-1.13.0',
      classifiedAt: JST,
      humanConfirmed: false,
    });
    await expect(leads.confirmReplyClassification('ws-2', 'rc-1')).rejects.toThrow();
    expect((await leads.latestReplyClassification('ws-1', 'lead-1'))?.humanConfirmed).toBe(false);
    await leads.confirmReplyClassification('ws-1', 'rc-1');
    expect((await leads.latestReplyClassification('ws-1', 'lead-1'))?.humanConfirmed).toBe(true);
  });
});

describe('meetings', () => {
  it('maps lost reasons to stored values and reads the outcome back', async () => {
    await leads.createMeeting('ws-1', 'lead-1', { id: 'mt-1', scheduledOn: '2026-12-15' });
    await leads.setMeetingOutcome('ws-1', 'mt-1', { result: 'lost', reason: 'doubt_about_effect' });
    const row = db.prepare("SELECT lost_reason FROM meetings WHERE id = 'mt-1'").get() as { lost_reason: string };
    expect(row.lost_reason).toBe('doubts_on_effect');
    expect(await leads.listMeetings('ws-1', 'lead-1')).toEqual([
      { id: 'mt-1', scheduledOn: '2026-12-15', outcome: { result: 'lost', reason: 'doubt_about_effect' } },
    ]);
  });

  it('keeps a separate next date for each continued meeting', async () => {
    await leads.createMeeting('ws-1', 'lead-1', { id: 'mt-1', scheduledOn: '2026-12-15' });
    await leads.setMeetingOutcome('ws-1', 'mt-1', { result: 'continued', nextOn: '2026-12-22' });
    await leads.createMeeting('ws-1', 'lead-1', { id: 'mt-2', scheduledOn: '2026-12-22' });
    await leads.setMeetingOutcome('ws-1', 'mt-2', { result: 'continued', nextOn: '2027-01-12' });
    expect(await leads.listMeetings('ws-1', 'lead-1')).toEqual([
      { id: 'mt-1', scheduledOn: '2026-12-15', outcome: { result: 'continued', nextOn: '2026-12-22' } },
      { id: 'mt-2', scheduledOn: '2026-12-22', outcome: { result: 'continued', nextOn: '2027-01-12' } },
    ]);
  });

  it('creates a meeting only while none is open for the lead (a second one is refused and writes nothing)', async () => {
    expect(await leads.createMeeting('ws-1', 'lead-1', { id: 'mt-1', scheduledOn: '2026-12-15' })).toBe(true);
    expect(await leads.createMeeting('ws-1', 'lead-1', { id: 'mt-2', scheduledOn: '2026-12-16' })).toBe(false);
    expect((await leads.listMeetings('ws-1', 'lead-1')).map((m) => m.id)).toEqual(['mt-1']);
    await leads.setMeetingOutcome('ws-1', 'mt-1', { result: 'lost', reason: 'budget' });
    expect(await leads.createMeeting('ws-1', 'lead-1', { id: 'mt-3', scheduledOn: '2026-12-20' })).toBe(true);
  });

  it('lists meetings in the order they were created, not by id', async () => {
    const created: [string, string][] = [
      ['zz-first', '2026-12-01T00:00:00.000Z'],
      ['aa-second', '2026-12-02T00:00:00.000Z'],
      ['mm-third', '2026-12-03T00:00:00.000Z'],
    ];
    for (const [id, recordedAt] of created) {
      db.prepare("INSERT INTO meetings (id, lead_id, scheduled_on, recorded_at, outcome) VALUES (?, 'lead-1', '2026-12-15', ?, 'won')").run(id, recordedAt);
    }
    expect((await leads.listMeetings('ws-1', 'lead-1')).map((m) => m.id)).toEqual(['zz-first', 'aa-second', 'mm-third']);
  });

  it('still lists a continued meeting after the lead next_due_on is cleared', async () => {
    await leads.createMeeting('ws-1', 'lead-1', { id: 'mt-1', scheduledOn: '2026-12-15' });
    await leads.setMeetingOutcome('ws-1', 'mt-1', { result: 'continued', nextOn: '2026-12-22' });
    db.prepare("UPDATE leads SET next_due_on = NULL WHERE id = 'lead-1'").run();
    expect((await leads.listMeetings('ws-1', 'lead-1'))[0]?.outcome).toEqual({
      result: 'continued',
      nextOn: '2026-12-22',
    });
  });

  it('refuses to change a meeting of another workspace', async () => {
    await leads.createMeeting('ws-1', 'lead-1', { id: 'mt-1', scheduledOn: '2026-12-15' });
    await expect(leads.setMeetingOutcome('ws-2', 'mt-1', { result: 'won' })).rejects.toThrow();
    expect((await leads.listMeetings('ws-1', 'lead-1'))[0]?.outcome).toBeNull();
  });
});

describe('atomic multi-write operations (guard failure aborts everything)', () => {
  const sentEvent = { id: 'ce-1', kind: 'sent_initial' as const, channel: 'email' as const, occurredOn: '2026-12-10' };
  const contacted = { state: 'Contacted' as const, lockUntil: null, nextDueOn: '2026-12-17', dormantCount: 0 as const };
  const leadRow = () => db.prepare("SELECT state, next_due_on FROM leads WHERE id = 'lead-1'").get() as { state: string; next_due_on: string | null };
  const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  const draft = {
    id: 'dr-1',
    channel: 'email' as const,
    result: { body: 'hello', claims: [] },
    validation: { sendable: true, checks: [], violations: [] } as never,
  };

  it('recordDraftSent marks the draft, appends the contact event and moves the lead in one go', async () => {
    await leads.createDraft('ws-1', 'lead-1', draft);
    const done = await leads.recordDraftSent('ws-1', 'lead-1', 'dr-1', { expectedState: 'Candidate', sentAt: JST, editRatio: 0.1, event: sentEvent, status: contacted });
    expect(done).toBe(true);
    expect(count('contact_events')).toBe(1);
    expect(leadRow()).toEqual({ state: 'Contacted', next_due_on: '2026-12-17' });
    expect((await leads.latestSentDraft('ws-1', 'lead-1'))?.id).toBe('dr-1');
  });

  it('recordDraftSent with a failed guard (already sent) writes nothing at all', async () => {
    await leads.createDraft('ws-1', 'lead-1', draft);
    await leads.recordDraftSent('ws-1', 'lead-1', 'dr-1', { expectedState: 'Candidate', sentAt: JST, editRatio: null, event: sentEvent, status: contacted });
    const again = await leads.recordDraftSent('ws-1', 'lead-1', 'dr-1', {
      expectedState: 'Contacted',
      sentAt: JST,
      editRatio: null,
      event: { ...sentEvent, id: 'ce-2' },
      status: { ...contacted, state: 'FollowedUp1' as const },
    });
    expect(again).toBe(false);
    expect(count('contact_events')).toBe(1);
    expect(leadRow().state).toBe('Contacted');
  });

  it('recordDraftSent with a voided draft writes nothing', async () => {
    await leads.createDraft('ws-1', 'lead-1', draft);
    db.prepare("UPDATE drafts SET status = 'voided' WHERE id = 'dr-1'").run();
    expect(await leads.recordDraftSent('ws-1', 'lead-1', 'dr-1', { expectedState: 'Candidate', sentAt: JST, editRatio: null, event: sentEvent, status: contacted })).toBe(false);
    expect(count('contact_events')).toBe(0);
    expect(leadRow().state).toBe('Candidate');
  });

  it('recordDraftSent refuses when the lead is no longer in the expected state (stopped meanwhile) and writes nothing', async () => {
    await leads.createDraft('ws-1', 'lead-1', draft);
    db.prepare("UPDATE leads SET state = 'Stopped', next_due_on = NULL WHERE id = 'lead-1'").run();
    const done = await leads.recordDraftSent('ws-1', 'lead-1', 'dr-1', { expectedState: 'Candidate', sentAt: JST, editRatio: null, event: sentEvent, status: contacted });
    expect(done).toBe(false);
    expect(count('contact_events')).toBe(0);
    expect(leadRow()).toEqual({ state: 'Stopped', next_due_on: null });
    expect((await leads.latestSentDraft('ws-1', 'lead-1'))).toBeNull();
  });

  it('stopLead moves the lead and voids its unsent active drafts in one batch, keeping sent ones', async () => {
    await leads.createDraft('ws-1', 'lead-1', draft);
    await leads.recordDraftSent('ws-1', 'lead-1', 'dr-1', { expectedState: 'Candidate', sentAt: JST, editRatio: null, event: sentEvent, status: contacted });
    await leads.createDraft('ws-1', 'lead-1', { ...draft, id: 'dr-2' });
    await leads.stopLead('ws-1', 'lead-1', { state: 'Stopped', lockUntil: null, nextDueOn: null, dormantCount: 0 });
    expect(leadRow()).toEqual({ state: 'Stopped', next_due_on: null });
    expect(db.prepare('SELECT id, status FROM drafts ORDER BY id').all()).toEqual([
      { id: 'dr-1', status: 'active' },
      { id: 'dr-2', status: 'voided' },
    ]);
  });

  // Issue 75: a phone or visit first contact closes the first-message round, like a sent draft (5.4, 6.2).
  it('recordPhoneVisitContact voids the unsent active drafts in the same batch, keeping their rows', async () => {
    await leads.createDraft('ws-1', 'lead-1', draft);
    const ok = await leads.recordPhoneVisitContact('ws-1', 'lead-1', {
      expectedState: 'Candidate',
      eventId: 'ce-pv',
      occurredOn: '2026-12-10',
      status: contacted,
    });
    expect(ok).toBe(true);
    expect(db.prepare('SELECT id, status, sent_at FROM drafts').all()).toEqual([{ id: 'dr-1', status: 'voided', sent_at: null }]);
    expect(await leads.latestActiveDraft('ws-1', 'lead-1')).toBeNull();
  });

  it('recordPhoneVisitContact with a stale state writes nothing and leaves the draft active', async () => {
    await leads.createDraft('ws-1', 'lead-1', draft);
    const ok = await leads.recordPhoneVisitContact('ws-1', 'lead-1', {
      expectedState: 'Ready',
      eventId: 'ce-pv',
      occurredOn: '2026-12-10',
      status: contacted,
    });
    expect(ok).toBe(false);
    expect(count('contact_events')).toBe(0);
    expect(db.prepare('SELECT id, status FROM drafts').all()).toEqual([{ id: 'dr-1', status: 'active' }]);
  });

  const done = { state: 'Won' as const, lockUntil: null, nextDueOn: null, dormantCount: 0 as const };

  it('recordMeetingOutcome sets the outcome, creates the next meeting and moves the lead together', async () => {
    db.prepare("UPDATE leads SET state = 'MeetingDone' WHERE id = 'lead-1'").run();
    await leads.createMeeting('ws-1', 'lead-1', { id: 'mt-1', scheduledOn: '2026-12-15' });
    const ok = await leads.recordMeetingOutcome('ws-1', 'lead-1', 'mt-1', {
      expectedState: 'MeetingDone',
      outcome: { result: 'continued', nextOn: '2026-12-22' },
      nextMeetingId: 'mt-2',
      status: { state: 'MeetingSet', lockUntil: null, nextDueOn: '2026-12-22', dormantCount: 0 },
    });
    expect(ok).toBe(true);
    expect(count('meetings')).toBe(2);
    expect(leadRow()).toEqual({ state: 'MeetingSet', next_due_on: '2026-12-22' });
  });

  it('recordMeetingOutcome with an already decided meeting writes nothing', async () => {
    db.prepare("UPDATE leads SET state = 'MeetingDone' WHERE id = 'lead-1'").run();
    await leads.createMeeting('ws-1', 'lead-1', { id: 'mt-1', scheduledOn: '2026-12-15' });
    const input = {
      expectedState: 'MeetingDone' as const,
      outcome: { result: 'won' as const },
      nextMeetingId: null,
      status: done,
    };
    expect(await leads.recordMeetingOutcome('ws-1', 'lead-1', 'mt-1', input)).toBe(true);
    db.prepare("UPDATE leads SET state = 'MeetingDone' WHERE id = 'lead-1'").run();
    const second = await leads.recordMeetingOutcome('ws-1', 'lead-1', 'mt-1', {
      ...input,
      outcome: { result: 'continued', nextOn: '2026-12-30' },
      nextMeetingId: 'mt-9',
      status: { state: 'MeetingSet', lockUntil: null, nextDueOn: '2026-12-30', dormantCount: 0 },
    });
    expect(second).toBe(false);
    expect(count('meetings')).toBe(1);
    expect(leadRow().state).toBe('MeetingDone');
  });

  it('recordMeetingOutcome with the lead in another state writes nothing', async () => {
    await leads.createMeeting('ws-1', 'lead-1', { id: 'mt-1', scheduledOn: '2026-12-15' });
    expect(
      await leads.recordMeetingOutcome('ws-1', 'lead-1', 'mt-1', { expectedState: 'MeetingDone', outcome: { result: 'won' }, nextMeetingId: null, status: done }),
    ).toBe(false);
    expect((await leads.listMeetings('ws-1', 'lead-1'))[0]?.outcome).toBeNull();
    expect(leadRow().state).toBe('Candidate');
  });
});

describe('stop ledger (opt_outs)', () => {
  const entry = {
    workspaceId: 'ws-1',
    storeUrl: STORE_URL,
    source: 'opt_out_page' as const,
    createdAt: JST,
  };

  it('records an entry once; a repeat is ignored', async () => {
    await leads.recordOptOut(entry);
    await leads.recordOptOut({ ...entry, source: 'reply_classification', createdAt: '2026-12-11T09:00:00+09:00' });
    expect(await leads.getOptOut('ws-1', STORE_URL)).toEqual(entry);
  });

  it('is not shared with another workspace', async () => {
    await leads.recordOptOut(entry);
    expect(await leads.getOptOut('ws-2', STORE_URL)).toBeNull();
  });
});

describe('weekly reports', () => {
  const aggregates = {
    newLeads: 3,
    excludedByReason: { stop_requested: 0, refused: 0, closed_or_long_leave: 1, solicitation_refused: 0, duplicate: 0 },
    hqRoute: 0,
    notFitByReason: { minor_issue: 1, no_candidate: 0 },
    sentByChannel: { email: 2, contact_form: 0, instagram_dm: 0 },
    followUps: 0,
    repliesByIntent: { interested: 1, question: 0, considering: 0, decline: 0, stop: 0, auto_reply: 0, other: 0 },
    meetingsSet: 1,
    meetingsHeld: 0,
    outcomes: { won: 0, lost: 0, continued: 0 },
    lostByReason: { budget: 0, timing: 0, doubt_about_effect: 0, existing_vendor: 0, not_seen_as_issue: 0, other: 0 },
    stopRequests: 0,
    declines: 0,
    leadsByState: {},
    primaryAxisCounts: { discovery: 2, selection: 0, action: 0, return: 0 },
  } as unknown as import('../../../../src/core/types').WeeklyAggregates;

  it('upserts one report per workspace, rep and week', async () => {
    await leads.upsertWeeklyReport('ws-1', {
      id: 'wr-1',
      repSub: 'sub-rep',
      weekStart: '2026-12-07',
      aggregates,
      narrative: null,
      status: 'draft',
      retroactiveRecorded: 0,
    });
    await leads.upsertWeeklyReport('ws-1', {
      id: 'wr-2',
      repSub: 'sub-rep',
      weekStart: '2026-12-07',
      aggregates,
      narrative: 'Summary',
      status: 'confirmed',
      retroactiveRecorded: 0,
    });
    expect(await leads.getWeeklyReport('ws-1', 'sub-rep', '2026-12-07')).toMatchObject({
      repSub: 'sub-rep',
      weekStart: '2026-12-07',
      narrative: 'Summary',
      status: 'confirmed',
      retroactiveRecorded: 0,
      aggregates,
    });
    expect(await leads.getWeeklyReport('ws-2', 'sub-rep', '2026-12-07')).toBeNull();
    const count = db.prepare('SELECT COUNT(*) AS n FROM weekly_reports').get() as { n: number };
    expect(count.n).toBe(1);
  });
});

describe('storage boundaries', () => {
  it('stores no email, phone or reply text in any lead-related table', () => {
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(
      (t) => t.name,
    );
    const columns = tables.flatMap((table) =>
      (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => `${table}.${c.name}`),
    );
    expect(columns.filter((c) => /email|phone|tel_|reply_text|reply_body|mail_address/i.test(c))).toEqual([]);
  });

  it('propagates D1 failures without swallowing them', async () => {
    const failing: D1Like = {
      prepare() {
        throw new Error('D1 unavailable');
      },
      async batch() {
        throw new Error('D1 unavailable');
      },
    };
    await expect(new D1LeadRepository(failing).getLead('ws-1', 'lead-1')).rejects.toThrow('D1 unavailable');
  });
});
