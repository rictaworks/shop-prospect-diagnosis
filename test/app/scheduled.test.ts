import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { D1Like, D1Statement } from '../../src/app/adapters/d1/database';
import { D1LeadRepository, D1StoreRepository } from '../../src/app/adapters/d1/leads';
import { D1WorkspaceRepository } from '../../src/app/adapters/d1/workspaces';
import { releaseDuplicateLocks } from '../../src/app/jobs/lock-release';
import { ScheduledRunError, handleScheduled } from '../../src/app/scheduled';
import { createLogger } from '../../src/app/logger';
import { loadRules } from '../../src/core/config';
import rulesJson from '../../config/rules.json';
import type { Diagnosis } from '../../src/core/types';

// Requirements 4.5 (diagnosis expiry), 6.2 (dormant, duplicate lock, daily JST judgement, idempotency),
// 11.1 (Cron Triggers). The clock is the event's scheduledTime, never Date.now().

const MIGRATION = ['0001_init.sql', '0002_meeting_next_on.sql', '0003_notifications.sql', '0005_notifications_recipient_unique.sql', '0007_weekly_retroactive.sql', '0010_workspace_store_profiles.sql', '0011_lead_state_history.sql']
  .map((name) => readFileSync(resolve(__dirname, '../../migrations', name), 'utf8'))
  .join('\n');

interface FakeD1Options {
  /** Throws on UPDATE leads for a bound lead id, to exercise per-lead failure isolation. */
  readonly failUpdateFor?: string;
}

function d1Over(db: DatabaseSync, options: FakeD1Options = {}): D1Like {
  return {
    prepare(sql: string): D1Statement {
      const stmt = db.prepare(sql);
      let bound: SQLInputValue[] = [];
      const isLeadUpdate = sql.trimStart().startsWith('UPDATE leads');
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
          if (isLeadUpdate && options.failUpdateFor !== undefined && bound.includes(options.failUpdateFor)) {
            throw new Error('simulated D1 failure');
          }
          return stmt.run(...bound);
        },
      };
      return statement;
    },
    async batch(statements: D1Statement[]) {
      const out: unknown[] = [];
      for (const s of statements) out.push(await s.run());
      return out;
    },
  };
}

const STORE_URL = 'https://shop.example.jp/';
const JST = '2026-12-01T09:00:00+09:00';
// 2026-12-10 00:05 JST, the daily trigger (wrangler.toml crons = "5 15 * * *").
const SCHEDULED_TIME = Date.parse('2026-12-10T00:05:00+09:00');

function controller(scheduledTime: number = SCHEDULED_TIME) {
  return { scheduledTime, cron: '5 15 * * *', noRetry: () => undefined };
}

function diagnosisFixture(validUntil: string): Diagnosis {
  const axis = (name: 'discovery' | 'selection' | 'action' | 'return') => ({
    axis: name,
    severity: 'none' as const,
    evidence: [],
  });
  return {
    industry: 'hair_salon',
    diagnosedOn: '2026-11-01',
    validUntil,
    axes: {
      discovery: axis('discovery'),
      selection: axis('selection'),
      action: axis('action'),
      return: axis('return'),
    },
    fit: { status: 'fit', primaryAxis: 'discovery' },
  };
}

let db: DatabaseSync;
let leads: D1LeadRepository;
let logLines: string[];

function sink(line: string): void {
  logLines.push(line);
}

async function seedLead(
  id: string,
  workspaceId: string,
  state: Parameters<D1LeadRepository['createLead']>[0]['state'],
  patch: { lockUntil: string | null; nextDueOn: string | null; dormantCount: 0 | 1 | 2 },
): Promise<void> {
  await leads.createLead({
    id,
    workspaceId,
    storeUrl: STORE_URL,
    repId: 'sub-rep',
    state,
    optOutTokenHash: `hash-${id}`,
  });
  await leads.updateLeadStatus(workspaceId, id, { state, ...patch });
}

async function snapshot(): Promise<string> {
  const rows = db.prepare('SELECT id, state, lock_until, next_due_on, dormant_count FROM leads ORDER BY id').all();
  const notices = db.prepare('SELECT lead_id, kind, due_on FROM notifications ORDER BY id').all();
  return JSON.stringify({ rows, notices });
}

async function notificationsOf(
  leadId: string,
): Promise<{ kind: string; user_sub: string; due_on: string; workspace_id: string }[]> {
  return db
    .prepare('SELECT kind, user_sub, due_on, workspace_id FROM notifications WHERE lead_id = ? ORDER BY kind, due_on')
    .all(leadId) as { kind: string; user_sub: string; due_on: string; workspace_id: string }[];
}

async function sentInitial(leadId: string, channel: 'email' | 'contact_form' | 'instagram_dm', on: string) {
  await leads.appendContactEvent('ws-1', leadId, {
    id: `${leadId}-initial`,
    kind: 'sent_initial',
    channel,
    occurredOn: on,
  });
}

beforeEach(async () => {
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(MIGRATION);
  logLines = [];
  const handle = d1Over(db);
  const workspaces = new D1WorkspaceRepository(handle);
  leads = new D1LeadRepository(handle);
  await workspaces.upsertUser({ sub: 'sub-rep', displayName: 'Rep' });
  await workspaces.createWorkspace({ id: 'ws-1', name: 'One', createdAt: JST });
  await workspaces.createWorkspace({ id: 'ws-2', name: 'Two', createdAt: JST });
  for (const ws of ['ws-1', 'ws-2']) {
    db.prepare('INSERT INTO memberships (id, workspace_id, user_sub, role, joined_at) VALUES (?, ?, ?, ?, ?)').run(`m-${ws}`, ws, 'sub-rep', 'Rep', JST);
  }
  await new D1StoreRepository(handle).upsertStore('ws-1', {
    normalizedUrl: STORE_URL,
    tradeName: 'Salon Example',
    industry: 'hair_salon',
    municipality: 'Sample City',
  });
});

afterEach(() => {
  db.close();
});

describe('handleScheduled: duplicate lock release (6.2)', () => {
  it('releases a pre-contact lock after 30 days and keeps a lock that is still active', async () => {
    await seedLead('lead-lock-expired', 'ws-1', 'Candidate', {
      lockUntil: '2026-12-09',
      nextDueOn: null,
      dormantCount: 0,
    });
    await seedLead('lead-lock-active', 'ws-1', 'OnHold', {
      lockUntil: '2026-12-10',
      nextDueOn: null,
      dormantCount: 0,
    });

    await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-lock' });

    expect((await leads.getLead('ws-1', 'lead-lock-expired'))?.lockUntil).toBeNull();
    expect((await leads.getLead('ws-1', 'lead-lock-active'))?.lockUntil).toBe('2026-12-10');
  });

  it('only reads leads whose lock actually needs release, so the scan stays bounded', async () => {
    await seedLead('lead-contacted', 'ws-1', 'Contacted', { lockUntil: '2026-12-01', nextDueOn: '2026-12-15', dormantCount: 0 });
    await seedLead('lead-active', 'ws-1', 'OnHold', { lockUntil: '2026-12-20', nextDueOn: null, dormantCount: 0 });
    await seedLead('lead-expired', 'ws-1', 'NotFit', { lockUntil: '2026-12-09', nextDueOn: null, dormantCount: 0 });
    await seedLead('lead-dormant2', 'ws-1', 'Dormant', { lockUntil: '2027-01-08', nextDueOn: null, dormantCount: 2 });
    await seedLead('lead-dormant1', 'ws-1', 'Dormant', { lockUntil: '2027-01-08', nextDueOn: '2027-03-10', dormantCount: 1 });
    await seedLead('lead-won', 'ws-1', 'Won', { lockUntil: '2027-01-08', nextDueOn: null, dormantCount: 0 });

    const outcome = await releaseDuplicateLocks({
      db: d1Over(db),
      now: '2026-12-10T00:05:00+09:00',
      today: '2026-12-10',
      rules: loadRules(rulesJson),
      log: createLogger({ requestId: 'req-scan', sink }),
    });

    expect(outcome.scanned).toBe(3);
    expect(outcome.changed).toBe(3);
    expect((await leads.getLead('ws-1', 'lead-contacted'))?.lockUntil).toBe('2026-12-01');
    expect((await leads.getLead('ws-1', 'lead-dormant1'))?.lockUntil).toBe('2027-01-08');
  });

  it('releases the lock of a lead that reached a terminal state', async () => {
    await seedLead('lead-stopped', 'ws-1', 'Stopped', {
      lockUntil: '2027-01-08',
      nextDueOn: null,
      dormantCount: 0,
    });

    await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-terminal' });

    expect((await leads.getLead('ws-1', 'lead-stopped'))?.lockUntil).toBeNull();
  });
});

describe('handleScheduled: dormant judgement (6.2)', () => {
  it('moves a FollowedUp2 lead with no reply for 14 days to Dormant and sets the 90-day re-engagement date', async () => {
    await seedLead('lead-due', 'ws-1', 'FollowedUp2', {
      lockUntil: '2027-01-08',
      nextDueOn: '2026-12-10',
      dormantCount: 0,
    });
    await seedLead('lead-not-due', 'ws-1', 'FollowedUp2', {
      lockUntil: '2027-01-08',
      nextDueOn: '2026-12-11',
      dormantCount: 0,
    });

    await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-dormant' });

    const due = await leads.getLead('ws-1', 'lead-due');
    expect(due?.state).toBe('Dormant');
    expect(due?.dormantCount).toBe(1);
    expect(due?.nextDueOn).toBe('2027-03-10');
    expect(due?.lockUntil).toBe('2027-01-08');
    expect((await leads.getLead('ws-1', 'lead-not-due'))?.state).toBe('FollowedUp2');
  });

  it('makes the second Dormant terminal and releases the duplicate lock', async () => {
    await seedLead('lead-second', 'ws-1', 'FollowedUp2', {
      lockUntil: '2027-01-08',
      nextDueOn: '2026-12-09',
      dormantCount: 1,
    });

    await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-second' });

    const lead = await leads.getLead('ws-1', 'lead-second');
    expect(lead).toMatchObject({ state: 'Dormant', dormantCount: 2, nextDueOn: null, lockUntil: null });
  });

  it('processes leads in every workspace', async () => {
    await seedLead('lead-ws2', 'ws-2', 'FollowedUp2', {
      lockUntil: null,
      nextDueOn: '2026-12-10',
      dormantCount: 0,
    });

    await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-ws2' });

    expect((await leads.getLead('ws-2', 'lead-ws2'))?.state).toBe('Dormant');
  });
});

describe('handleScheduled: follow-up due notification (6.2)', () => {
  it('creates an in-app notification for the assigned rep of a lead whose follow-up date has come', async () => {
    await seedLead('lead-fu-due', 'ws-1', 'Contacted', { lockUntil: null, nextDueOn: '2026-12-10', dormantCount: 0 });
    await sentInitial('lead-fu-due', 'email', '2026-12-03');
    await seedLead('lead-fu-late', 'ws-1', 'FollowedUp1', {
      lockUntil: null,
      nextDueOn: '2026-12-08',
      dormantCount: 0,
    });
    await seedLead('lead-fu-future', 'ws-1', 'Contacted', {
      lockUntil: null,
      nextDueOn: '2026-12-11',
      dormantCount: 0,
    });
    await sentInitial('lead-fu-future', 'email', '2026-12-04');

    const summary = await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-fu' });

    expect(await notificationsOf('lead-fu-due')).toEqual([
      { kind: 'follow_up_due', user_sub: 'sub-rep', due_on: '2026-12-10', workspace_id: 'ws-1' },
    ]);
    expect(await notificationsOf('lead-fu-late')).toEqual([
      { kind: 'follow_up_due', user_sub: 'sub-rep', due_on: '2026-12-08', workspace_id: 'ws-1' },
    ]);
    expect(await notificationsOf('lead-fu-future')).toEqual([]);
    expect(summary.jobs.find((job) => job.job === 'follow_up_due')?.flagged).toBe(2);
    // The lead state is untouched: the rep sends the follow-up.
    expect((await leads.getLead('ws-1', 'lead-fu-due'))?.state).toBe('Contacted');
  });

  it('does not notify for a lead whose only contact channel is the initial Instagram DM', async () => {
    await seedLead('lead-dm', 'ws-1', 'Contacted', { lockUntil: null, nextDueOn: '2026-12-10', dormantCount: 0 });
    await sentInitial('lead-dm', 'instagram_dm', '2026-12-03');

    await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-fu-dm' });

    expect(await notificationsOf('lead-dm')).toEqual([]);
  });

  it('writes one notification per day even when the job runs again', async () => {
    await seedLead('lead-fu-due', 'ws-1', 'Contacted', { lockUntil: null, nextDueOn: '2026-12-10', dormantCount: 0 });
    await sentInitial('lead-fu-due', 'email', '2026-12-03');

    await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-1' });
    const second = await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-2' });

    expect(await notificationsOf('lead-fu-due')).toHaveLength(1);
    expect(second.jobs.find((job) => job.job === 'follow_up_due')?.flagged).toBe(0);
  });
});

describe('handleScheduled: initial Instagram DM lead goes Dormant (6.2, 16)', () => {
  it('moves Contacted to Dormant 14 days after the initial DM when no other follow-up channel exists', async () => {
    await seedLead('lead-dm', 'ws-1', 'Contacted', {
      lockUntil: '2027-01-08',
      nextDueOn: '2026-12-07',
      dormantCount: 0,
    });
    await sentInitial('lead-dm', 'instagram_dm', '2026-11-26');
    await seedLead('lead-dm-early', 'ws-1', 'Contacted', { lockUntil: null, nextDueOn: '2026-12-08', dormantCount: 0 });
    await sentInitial('lead-dm-early', 'instagram_dm', '2026-11-27');

    await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-dm' });

    const lead = await leads.getLead('ws-1', 'lead-dm');
    expect(lead).toMatchObject({ state: 'Dormant', dormantCount: 1, nextDueOn: '2027-03-10' });
    expect((await leads.getLead('ws-1', 'lead-dm-early'))?.state).toBe('Contacted');
  });

  it('keeps a Contacted lead when the initial channel is not Instagram DM', async () => {
    await seedLead('lead-mail', 'ws-1', 'Contacted', { lockUntil: null, nextDueOn: '2026-12-01', dormantCount: 0 });
    await sentInitial('lead-mail', 'email', '2026-11-20');

    await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-mail' });

    expect((await leads.getLead('ws-1', 'lead-mail'))?.state).toBe('Contacted');
  });

  it('keeps a Contacted DM lead when a contact form is confirmed as another follow-up channel', async () => {
    await seedLead('lead-dm-form', 'ws-1', 'Contacted', { lockUntil: null, nextDueOn: '2026-12-01', dormantCount: 0 });
    await sentInitial('lead-dm-form', 'instagram_dm', '2026-11-20');
    db.prepare(
      'INSERT INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES (?, ?, ?, ?, ?, ?)',
    ).run('obs-m2', 'lead-dm-form', 'M2', '"yes"', 'https://shop.example.jp/contact', '2026-11-19');

    await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-form' });

    expect((await leads.getLead('ws-1', 'lead-dm-form'))?.state).toBe('Contacted');
    // The follow-up is possible, so the rep is notified instead.
    expect((await notificationsOf('lead-dm-form')).map((n) => n.kind)).toEqual(['follow_up_due']);
  });

  it('judges a re-engaged lead by its newest initial contact, not the first round', async () => {
    await seedLead('lead-round2-recent', 'ws-1', 'Contacted', { lockUntil: null, nextDueOn: '2026-12-20', dormantCount: 1 });
    await leads.appendContactEvent('ws-1', 'lead-round2-recent', {
      id: 'r1', kind: 'sent_initial', channel: 'instagram_dm', occurredOn: '2026-09-01',
    });
    await leads.appendContactEvent('ws-1', 'lead-round2-recent', {
      id: 'r2', kind: 'sent_initial', channel: 'instagram_dm', occurredOn: '2026-12-09',
    });
    await seedLead('lead-round2-dm', 'ws-1', 'Contacted', { lockUntil: null, nextDueOn: '2026-12-01', dormantCount: 1 });
    await leads.appendContactEvent('ws-1', 'lead-round2-dm', {
      id: 'q1', kind: 'sent_initial', channel: 'email', occurredOn: '2026-09-01',
    });
    await leads.appendContactEvent('ws-1', 'lead-round2-dm', {
      id: 'q2', kind: 'sent_initial', channel: 'instagram_dm', occurredOn: '2026-11-20',
    });

    await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-round2' });

    expect((await leads.getLead('ws-1', 'lead-round2-recent'))?.state).toBe('Contacted');
    expect((await leads.getLead('ws-1', 'lead-round2-dm'))?.state).toBe('Dormant');
  });

  it('reports a Contacted lead with no initial contact event as a failure for that lead only', async () => {
    await seedLead('lead-broken', 'ws-1', 'Contacted', { lockUntil: null, nextDueOn: '2026-12-01', dormantCount: 0 });
    await seedLead('lead-ok', 'ws-1', 'FollowedUp2', { lockUntil: null, nextDueOn: '2026-12-10', dormantCount: 0 });

    const error = await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-broken' }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(ScheduledRunError);
    expect((await leads.getLead('ws-1', 'lead-ok'))?.state).toBe('Dormant');
  });
});

describe('handleScheduled: batch limits (11.1)', () => {
  it('pages through all leads when there are more than one batch', async () => {
    for (const n of ['a', 'b', 'c', 'd', 'e']) {
      await seedLead(`lead-${n}`, 'ws-1', 'FollowedUp2', { lockUntil: null, nextDueOn: '2026-12-10', dormantCount: 0 });
    }
    const raw = { ...rulesJson, cron: { batchSize: 2, maxBatchesPerJob: 3 } };

    await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-page', rules: raw });

    for (const n of ['a', 'b', 'c', 'd', 'e']) {
      expect((await leads.getLead('ws-1', `lead-${n}`))?.state).toBe('Dormant');
    }
  });

  it('fails explicitly when a job would exceed the batch limit, after processing what fits', async () => {
    for (const n of ['a', 'b', 'c']) {
      await seedLead(`lead-${n}`, 'ws-1', 'FollowedUp2', { lockUntil: null, nextDueOn: '2026-12-10', dormantCount: 0 });
    }
    const raw = { ...rulesJson, cron: { batchSize: 1, maxBatchesPerJob: 2 } };

    const error = await handleScheduled(
      controller(),
      { DB: d1Over(db) },
      { sink, requestId: 'req-limit', rules: raw },
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ScheduledRunError);
    expect((error as ScheduledRunError).jobErrors).toEqual([{ job: 'dormant', code: 'batch_limit_reached' }]);
    expect((await leads.getLead('ws-1', 'lead-a'))?.state).toBe('Dormant');
    expect((await leads.getLead('ws-1', 'lead-b'))?.state).toBe('Dormant');
    expect((await leads.getLead('ws-1', 'lead-c'))?.state).toBe('FollowedUp2');
  });
});

describe('handleScheduled: diagnosis expiry (4.5)', () => {
  it('also notifies for a Candidate lead whose latest diagnosis expired and skips one with no diagnosis', async () => {
    await seedLead('lead-cand', 'ws-1', 'Candidate', { lockUntil: null, nextDueOn: null, dormantCount: 0 });
    await leads.saveDiagnosis('ws-1', 'lead-cand', {
      id: 'diag-c',
      diagnosis: diagnosisFixture('2026-12-01'),
      createdAt: JST,
    });
    await seedLead('lead-new', 'ws-1', 'Candidate', { lockUntil: null, nextDueOn: null, dormantCount: 0 });

    await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-cand' });

    expect((await notificationsOf('lead-cand')).map((n) => n.kind)).toEqual(['diagnosis_expired']);
    expect(await notificationsOf('lead-new')).toEqual([]);
  });

  it('does not notify twice for the same expired diagnosis', async () => {
    await seedLead('lead-ready', 'ws-1', 'Ready', { lockUntil: null, nextDueOn: null, dormantCount: 0 });
    await leads.saveDiagnosis('ws-1', 'lead-ready', {
      id: 'diag-1',
      diagnosis: diagnosisFixture('2026-12-09'),
      createdAt: JST,
    });

    await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-1' });
    const second = await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-2' });

    expect(await notificationsOf('lead-ready')).toHaveLength(1);
    expect(second.jobs.find((job) => job.job === 'diagnosis_expiry')?.flagged).toBe(0);
  });

  it('detects a Ready lead whose diagnosis has expired, logs its id and leaves the state unchanged', async () => {
    await seedLead('lead-ready', 'ws-1', 'Ready', {
      lockUntil: '2027-01-08',
      nextDueOn: null,
      dormantCount: 0,
    });
    await leads.saveDiagnosis('ws-1', 'lead-ready', {
      id: 'diag-1',
      diagnosis: diagnosisFixture('2026-12-09'),
      createdAt: JST,
    });
    await seedLead('lead-ready-valid', 'ws-1', 'Ready', {
      lockUntil: '2027-01-08',
      nextDueOn: null,
      dormantCount: 0,
    });
    await leads.saveDiagnosis('ws-1', 'lead-ready-valid', {
      id: 'diag-2',
      diagnosis: diagnosisFixture('2026-12-10'),
      createdAt: JST,
    });

    const summary = await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-expiry' });

    expect(summary.jobs.find((job) => job.job === 'diagnosis_expiry')?.flagged).toBe(1);
    expect((await leads.getLead('ws-1', 'lead-ready'))?.state).toBe('Ready');
    const expired = logLines.find((line) => line.includes('"event":"diagnosis_expired"'));
    expect(expired).toContain('"leadId":"lead-ready"');
    expect(await notificationsOf('lead-ready')).toEqual([
      { kind: 'diagnosis_expired', user_sub: 'sub-rep', due_on: '2026-12-09', workspace_id: 'ws-1' },
    ]);
    expect(await notificationsOf('lead-ready-valid')).toEqual([]);
    expect(logLines.some((line) => line.includes('lead-ready-valid') && line.includes('diagnosis_expired'))).toBe(
      false,
    );
  });
});

describe('handleScheduled: an assigned Rep who left the workspace (owner rule)', () => {
  async function repLeaves(withOwner: boolean): Promise<void> {
    if (withOwner) {
      db.prepare("INSERT INTO users (sub, display_name) VALUES ('sub-owner', 'Owner')").run();
      db.prepare("INSERT INTO memberships (id, workspace_id, user_sub, role, joined_at) VALUES ('m-owner', 'ws-1', 'sub-owner', 'Owner', ?)").run(JST);
    }
    await new D1WorkspaceRepository(d1Over(db)).leaveWorkspace('ws-1', 'sub-rep', JST);
  }

  it('follow-up due: notifies the Owners instead, logs a warning with the lead id only, and the run succeeds', async () => {
    await seedLead('lead-left', 'ws-1', 'Contacted', { lockUntil: null, nextDueOn: '2026-12-10', dormantCount: 0 });
    await sentInitial('lead-left', 'email', '2026-12-03');
    await repLeaves(true);

    const summary = await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-left-fu' });

    expect(summary.jobs.find((job) => job.job === 'follow_up_due')).toMatchObject({ flagged: 1, failures: [] });
    expect(await notificationsOf('lead-left')).toEqual([
      { kind: 'follow_up_due', user_sub: 'sub-owner', due_on: '2026-12-10', workspace_id: 'ws-1' },
    ]);
    const warn = logLines.find((line) => line.includes('"level":"warn"') && line.includes('lead-left'));
    expect(warn).toBeDefined();
    expect(warn).not.toContain('sub-rep');
  });

  it('diagnosis expiry: notifies the Owners instead and the run succeeds', async () => {
    await seedLead('lead-left', 'ws-1', 'Ready', { lockUntil: null, nextDueOn: null, dormantCount: 0 });
    await leads.saveDiagnosis('ws-1', 'lead-left', { id: 'diag-l', diagnosis: diagnosisFixture('2026-12-09'), createdAt: JST });
    await repLeaves(true);

    const summary = await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-left-dx' });

    expect(summary.jobs.find((job) => job.job === 'diagnosis_expiry')).toMatchObject({ flagged: 1, failures: [] });
    expect(await notificationsOf('lead-left')).toEqual([
      { kind: 'diagnosis_expired', user_sub: 'sub-owner', due_on: '2026-12-09', workspace_id: 'ws-1' },
    ]);
  });

  it('a workspace with no active Owner stays an explicit failure', async () => {
    await seedLead('lead-left', 'ws-1', 'Contacted', { lockUntil: null, nextDueOn: '2026-12-10', dormantCount: 0 });
    await sentInitial('lead-left', 'email', '2026-12-03');
    await repLeaves(false);

    await expect(handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-left-none' })).rejects.toBeInstanceOf(ScheduledRunError);
    expect(await notificationsOf('lead-left')).toEqual([]);
  });

  it('running again the same day adds nothing', async () => {
    await seedLead('lead-left', 'ws-1', 'Contacted', { lockUntil: null, nextDueOn: '2026-12-10', dormantCount: 0 });
    await sentInitial('lead-left', 'email', '2026-12-03');
    await repLeaves(true);
    await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-1' });
    const second = await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-2' });
    expect(second.jobs.find((job) => job.job === 'follow_up_due')?.flagged).toBe(0);
    expect(await notificationsOf('lead-left')).toHaveLength(1);
  });
});

describe('handleScheduled: idempotency and clock (6.2, 11.1)', () => {
  it('changes nothing when run a second time on the same JST day', async () => {
    await seedLead('lead-lock-expired', 'ws-1', 'Candidate', {
      lockUntil: '2026-12-09',
      nextDueOn: null,
      dormantCount: 0,
    });
    await seedLead('lead-due', 'ws-1', 'FollowedUp2', {
      lockUntil: '2027-01-08',
      nextDueOn: '2026-12-10',
      dormantCount: 0,
    });

    await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-first' });
    const after = await snapshot();
    const second = await handleScheduled(controller(), { DB: d1Over(db) }, { sink, requestId: 'req-second' });

    expect(await snapshot()).toBe(after);
    expect(second.jobs.every((job) => job.changed === 0)).toBe(true);
  });

  it('decides the JST day from scheduledTime, not from the wall clock', async () => {
    // 2026-12-09 23:59 JST: the 2026-12-10 due date is not yet reached.
    await seedLead('lead-due', 'ws-1', 'FollowedUp2', {
      lockUntil: '2027-01-08',
      nextDueOn: '2026-12-10',
      dormantCount: 0,
    });

    await handleScheduled(
      controller(Date.parse('2026-12-09T23:59:00+09:00')),
      { DB: d1Over(db) },
      { sink, requestId: 'req-early' },
    );
    expect((await leads.getLead('ws-1', 'lead-due'))?.state).toBe('FollowedUp2');
  });
});

describe('handleScheduled: failure isolation (explicit outcome)', () => {
  it('continues past a failing lead, logs only request and lead ids, and throws the aggregate', async () => {
    await seedLead('lead-bad', 'ws-1', 'FollowedUp2', {
      lockUntil: null,
      nextDueOn: '2026-12-10',
      dormantCount: 0,
    });
    await seedLead('lead-good', 'ws-1', 'FollowedUp2', {
      lockUntil: null,
      nextDueOn: '2026-12-10',
      dormantCount: 0,
    });

    const failing = d1Over(db, { failUpdateFor: 'lead-bad' });
    const error = await handleScheduled(controller(), { DB: failing }, { sink, requestId: 'req-fail' }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(ScheduledRunError);
    expect((error as ScheduledRunError).failures).toEqual([
      expect.objectContaining({ job: 'dormant', leadId: 'lead-bad' }),
    ]);
    expect((await leads.getLead('ws-1', 'lead-good'))?.state).toBe('Dormant');
    expect((await leads.getLead('ws-1', 'lead-bad'))?.state).toBe('FollowedUp2');

    const failedLine = logLines.find((line) => line.includes('"event":"lead_failed"'));
    expect(failedLine).toBeDefined();
    expect(failedLine).toContain('"requestId":"req-fail"');
    expect(failedLine).toContain('"leadId":"lead-bad"');
    expect(logLines.join('\n')).not.toContain('simulated D1 failure');
    expect(logLines.join('\n')).not.toContain(STORE_URL);
  });
});
