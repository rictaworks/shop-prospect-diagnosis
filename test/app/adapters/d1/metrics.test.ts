import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotInWorkspaceError, type D1Like, type D1Statement } from '../../../../src/app/adapters/d1/database';
import {
  METRIC_EVENT_NAMES,
  latestSentPrimaryAxis,
  recordMetricEvent,
  type MetricEvent,
} from '../../../../src/app/adapters/d1/metrics';
import { D1LeadRepository, D1StoreRepository } from '../../../../src/app/adapters/d1/leads';
import { D1WorkspaceRepository } from '../../../../src/app/adapters/d1/workspaces';

// Requirements 11.6 (measurement axes), 11.4 (no personal data in payloads).
const MIGRATION = ['0001_init.sql', '0002_meeting_next_on.sql', '0003_notifications.sql', '0005_notifications_recipient_unique.sql', '0007_weekly_retroactive.sql', '0010_workspace_store_profiles.sql', '0011_lead_state_history.sql']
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

const JST = '2026-12-10T09:00:00+09:00';
let db: DatabaseSync;
let handle: D1Like;

beforeEach(async () => {
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(MIGRATION);
  handle = d1Over(db);
  const workspaces = new D1WorkspaceRepository(handle);
  await workspaces.upsertUser({ sub: 'sub-rep', displayName: 'Rep' });
  await workspaces.createWorkspace({ id: 'ws-1', name: 'One', createdAt: JST });
  await new D1StoreRepository(handle).upsertStore('ws-1', {
    normalizedUrl: 'https://shop.example.jp/',
    tradeName: 'Salon Example',
    industry: 'hair_salon',
    municipality: 'Sample City',
  });
  await new D1LeadRepository(handle).createLead({
    id: 'lead-1',
    workspaceId: 'ws-1',
    storeUrl: 'https://shop.example.jp/',
    repId: 'sub-rep',
    state: 'Candidate',
    optOutTokenHash: 'hash-lead-1',
  });
});

afterEach(() => {
  db.close();
});

function storedRows(): { name: string; payload: string; occurred_at: string }[] {
  return db.prepare('SELECT name, payload, occurred_at FROM metric_events ORDER BY rowid').all() as {
    name: string;
    payload: string;
    occurred_at: string;
  }[];
}

const SAMPLES: readonly MetricEvent[] = [
  { name: 'registered', payload: {} },
  { name: 'eligible', payload: {} },
  { name: 'fit', payload: { primaryAxis: 'discovery' } },
  { name: 'sent', payload: { channel: 'email', primaryAxis: 'discovery' } },
  { name: 'replied', payload: { channel: 'email', primaryAxis: 'discovery' } },
  { name: 'meeting_set', payload: { primaryAxis: 'selection' } },
  { name: 'meeting_held', payload: { primaryAxis: 'selection' } },
  { name: 'won', payload: { primaryAxis: 'action' } },
  { name: 'excluded', payload: { reason: 'refused' } },
  { name: 'not_fit', payload: { reason: 'no_candidate' } },
  { name: 'draft_violation', payload: { rule: 'banned_phrase', bannedCategory: 'guarantee' } },
  { name: 'draft_edit_ratio', payload: { ratio: 0.35 } },
  { name: 'reply_reviewed', payload: { humanConfirmed: true } },
  { name: 'observation_time', payload: { seconds: 180 } },
  { name: 'opt_out_page_viewed', payload: {} },
  { name: 'opt_out_stopped', payload: { source: 'opt_out_page' } },
  { name: 'no_progress_lost', payload: { reason: 'timing' } },
];

describe('recordMetricEvent', () => {
  it('covers every measurement axis of requirements 11.6', () => {
    expect([...METRIC_EVENT_NAMES].sort()).toEqual(
      [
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
      ].sort(),
    );
    expect(SAMPLES.map((s) => s.name).sort()).toEqual([...METRIC_EVENT_NAMES].sort());
  });

  it('stores each event with its lead, name, JST time and a JSON payload', async () => {
    for (const [index, event] of SAMPLES.entries()) {
      await recordMetricEvent(handle, {
        id: `me-${index}`,
        workspaceId: 'ws-1',
        leadId: 'lead-1',
        event,
        occurredAt: JST,
      });
    }
    const rows = storedRows();
    expect(rows).toHaveLength(SAMPLES.length);
    expect(rows[3]).toEqual({
      name: 'sent',
      payload: JSON.stringify({ channel: 'email', primaryAxis: 'discovery' }),
      occurred_at: JST,
    });
  });

  it('drops keys outside the closed payload schema instead of storing them', async () => {
    const smuggled = {
      name: 'sent',
      payload: { channel: 'email', primaryAxis: 'discovery', email: 'owner@example.jp', replyBody: 'Hi' },
    } as unknown as MetricEvent;
    await recordMetricEvent(handle, {
      id: 'me-x',
      workspaceId: 'ws-1',
      leadId: 'lead-1',
      event: smuggled,
      occurredAt: JST,
    });
    const payload = storedRows()[0]?.payload ?? '';
    expect(JSON.parse(payload)).toEqual({ channel: 'email', primaryAxis: 'discovery' });
    expect(payload).not.toMatch(/example\.jp|Hi/);
  });

  it('rejects values outside the closed sets and out-of-range numbers', async () => {
    const bad: unknown[] = [
      { name: 'sent', payload: { channel: 'phone_call', primaryAxis: 'discovery' } },
      { name: 'draft_edit_ratio', payload: { ratio: 1.5 } },
      { name: 'observation_time', payload: { seconds: -1 } },
      { name: 'reply_reviewed', payload: { humanConfirmed: 'yes' } },
      { name: 'unknown_event', payload: {} },
      { name: 'not_fit', payload: { reason: 'minor_issue' } },
      { name: 'not_fit', payload: { reason: 'minor_issue', primaryAxis: 'nowhere' } },
      { name: 'no_progress_lost', payload: { reason: 'weather' } },
    ];
    for (const event of bad) {
      await expect(
        recordMetricEvent(handle, {
          id: 'me-bad',
          workspaceId: 'ws-1',
          leadId: 'lead-1',
          event: event as MetricEvent,
          occurredAt: JST,
        }),
      ).rejects.toThrow(TypeError);
    }
    expect(storedRows()).toEqual([]);
  });

  it('stores the primary axis of a minor-issue not-fit and none for no_candidate', async () => {
    await recordMetricEvent(handle, {
      id: 'me-1',
      workspaceId: 'ws-1',
      leadId: 'lead-1',
      event: { name: 'not_fit', payload: { reason: 'minor_issue', primaryAxis: 'return' } },
      occurredAt: JST,
    });
    await recordMetricEvent(handle, {
      id: 'me-2',
      workspaceId: 'ws-1',
      leadId: 'lead-1',
      event: { name: 'not_fit', payload: { reason: 'no_candidate' } },
      occurredAt: JST,
    });
    expect(storedRows().map((r) => r.payload)).toEqual([
      '{"reason":"minor_issue","primaryAxis":"return"}',
      '{"reason":"no_candidate"}',
    ]);
  });

  it('rejects an occurredAt that is not a JST instant', async () => {
    await expect(
      recordMetricEvent(handle, {
        id: 'me-utc',
        workspaceId: 'ws-1',
        leadId: 'lead-1',
        event: { name: 'registered', payload: {} },
        occurredAt: '2026-12-10T00:00:00Z',
      }),
    ).rejects.toThrow(TypeError);
  });

  it('refuses to record an event for a lead of another workspace', async () => {
    await new D1WorkspaceRepository(handle).createWorkspace({ id: 'ws-2', name: 'Two', createdAt: JST });
    await expect(
      recordMetricEvent(handle, {
        id: 'me-cross',
        workspaceId: 'ws-2',
        leadId: 'lead-1',
        event: { name: 'registered', payload: {} },
        occurredAt: JST,
      }),
    ).rejects.toThrow(NotInWorkspaceError);
    expect(storedRows()).toEqual([]);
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
    await expect(
      recordMetricEvent(failing, {
        id: 'me-fail',
        workspaceId: 'ws-1',
        leadId: 'lead-1',
        event: { name: 'registered', payload: {} },
        occurredAt: JST,
      }),
    ).rejects.toThrow('D1 unavailable');
  });
});

describe('phone or visit sends and replies (issue 75)', () => {
  it('accepts the phone/visit channel for sent and replied', async () => {
    for (const name of ['sent', 'replied'] as const) {
      await recordMetricEvent(handle, {
        id: `me-${name}`,
        workspaceId: 'ws-1',
        leadId: 'lead-1',
        event: { name, payload: { channel: 'phone_visit', primaryAxis: 'discovery' } },
        occurredAt: JST,
      });
    }
    expect(storedRows().map((row) => row.payload)).toEqual([
      '{"channel":"phone_visit","primaryAxis":"discovery"}',
      '{"channel":"phone_visit","primaryAxis":"discovery"}',
    ]);
  });

  it('reads the primary axis of the newest sent measurement of a lead, or null when there is none', async () => {
    expect(await latestSentPrimaryAxis(handle, 'ws-1', 'lead-1')).toBeNull();
    await recordMetricEvent(handle, {
      id: 'me-sent-1',
      workspaceId: 'ws-1',
      leadId: 'lead-1',
      event: { name: 'sent', payload: { channel: 'email', primaryAxis: 'selection' } },
      occurredAt: JST,
    });
    expect(await latestSentPrimaryAxis(handle, 'ws-1', 'lead-1')).toBe('selection');
    await new D1WorkspaceRepository(handle).createWorkspace({ id: 'ws-2', name: 'Two', createdAt: JST });
    await expect(latestSentPrimaryAxis(handle, 'ws-2', 'lead-1')).rejects.toThrow(NotInWorkspaceError);
  });
});
