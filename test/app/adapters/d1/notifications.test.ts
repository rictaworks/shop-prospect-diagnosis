import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotInWorkspaceError, type D1Like, type D1Statement } from '../../../../src/app/adapters/d1/database';
import { D1NotificationRepository } from '../../../../src/app/adapters/d1/notifications';
import { D1LeadRepository, D1StoreRepository } from '../../../../src/app/adapters/d1/leads';
import { D1WorkspaceRepository } from '../../../../src/app/adapters/d1/workspaces';
import { D1DashboardRepository } from '../../../../src/app/adapters/d1/dashboard';

// Requirements 6.2, 4.5, 10 (in-app notifications), 2 (workspace isolation), 11.4 (no free text).
const MIGRATION = ['0001_init.sql', '0002_meeting_next_on.sql', '0003_notifications.sql', '0005_notifications_recipient_unique.sql', '0006_banned_phrases.sql', '0007_weekly_retroactive.sql', '0010_workspace_store_profiles.sql', '0011_lead_state_history.sql']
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
let notifications: D1NotificationRepository;

function input(overrides: Partial<Parameters<D1NotificationRepository['create']>[0]> = {}) {
  return {
    id: 'n-1',
    workspaceId: 'ws-1',
    userSub: 'sub-rep',
    kind: 'follow_up_due' as const,
    leadId: 'lead-1',
    dueOn: '2026-12-10',
    createdAt: JST,
    ...overrides,
  };
}

beforeEach(async () => {
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(MIGRATION);
  const handle = d1Over(db);
  const workspaces = new D1WorkspaceRepository(handle);
  await workspaces.upsertUser({ sub: 'sub-rep', displayName: 'Rep' });
  await workspaces.upsertUser({ sub: 'sub-other', displayName: 'Other' });
  await workspaces.upsertUser({ sub: 'sub-stranger', displayName: 'Stranger' });
  await workspaces.createWorkspace({ id: 'ws-1', name: 'One', createdAt: JST });
  await workspaces.createWorkspace({ id: 'ws-2', name: 'Two', createdAt: JST });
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
    state: 'Contacted',
    optOutTokenHash: 'hash-lead-1',
  });
  db.prepare("INSERT INTO memberships (id, workspace_id, user_sub, role, joined_at) VALUES ('m-1', 'ws-1', 'sub-rep', 'Rep', ?)").run(JST);
  db.prepare("INSERT INTO memberships (id, workspace_id, user_sub, role, joined_at) VALUES ('m-2', 'ws-1', 'sub-other', 'Rep', ?)").run(JST);
  notifications = new D1NotificationRepository(handle);
});

afterEach(() => {
  db.close();
});

describe('D1NotificationRepository.create', () => {
  it('stores a notification and reports that it was created', async () => {
    expect(await notifications.create(input())).toBe(true);
    const rows = db.prepare('SELECT * FROM notifications').all();
    expect(rows).toEqual([
      {
        id: 'n-1',
        workspace_id: 'ws-1',
        user_sub: 'sub-rep',
        kind: 'follow_up_due',
        lead_id: 'lead-1',
        due_on: '2026-12-10',
        created_at: JST,
        read_at: null,
      },
    ]);
  });

  it('is idempotent per lead, kind and due date and reports false the second time', async () => {
    await notifications.create(input());
    expect(await notifications.create(input({ id: 'n-2' }))).toBe(false);
    expect(await notifications.create(input({ id: 'n-3', dueOn: '2026-12-17' }))).toBe(true);
    expect(await notifications.create(input({ id: 'n-4', kind: 'diagnosis_expired' }))).toBe(true);
    expect((db.prepare('SELECT COUNT(*) AS c FROM notifications').get() as { c: number }).c).toBe(3);
  });

  it('refuses a recipient who is not an active member of the workspace', async () => {
    await expect(notifications.create(input({ userSub: 'sub-stranger' }))).rejects.toBeInstanceOf(NotInWorkspaceError);
    db.prepare("UPDATE memberships SET left_at = ? WHERE id = 'm-1'").run(JST);
    await expect(notifications.create(input())).rejects.toBeInstanceOf(NotInWorkspaceError);
    expect((db.prepare('SELECT COUNT(*) AS c FROM notifications').get() as { c: number }).c).toBe(0);
  });

  it('refuses a lead of another workspace', async () => {
    await expect(notifications.create(input({ workspaceId: 'ws-2' }))).rejects.toBeInstanceOf(NotInWorkspaceError);
  });

  it('rejects a malformed date, an unknown kind and a non-JST timestamp', async () => {
    await expect(notifications.create(input({ dueOn: '2026/12/10' }))).rejects.toThrow('dueOn:not_calendar_date');
    await expect(notifications.create(input({ createdAt: '2026-12-10T00:00:00Z' }))).rejects.toThrow(
      'createdAt:not_jst_instant',
    );
    await expect(notifications.create(input({ kind: 'free_text' as never }))).rejects.toThrow(
      'unknown_notification_kind',
    );
  });
});

describe('D1NotificationRepository.listUnread and markRead', () => {
  it('lists only the unread notifications of the user in the workspace, oldest first', async () => {
    await notifications.create(input({ id: 'n-b', dueOn: '2026-12-11', createdAt: '2026-12-11T09:00:00+09:00' }));
    await notifications.create(input({ id: 'n-a' }));
    await notifications.create(input({ id: 'n-c', userSub: 'sub-other', kind: 'diagnosis_expired' }));

    const list = await notifications.listUnread('ws-1', 'sub-rep');
    expect(list.map((n) => n.id)).toEqual(['n-a', 'n-b']);
    expect(list[0]).toEqual({
      id: 'n-a',
      kind: 'follow_up_due',
      leadId: 'lead-1',
      dueOn: '2026-12-10',
      createdAt: JST,
    });
    expect(await notifications.listUnread('ws-2', 'sub-rep')).toEqual([]);
  });

  it('marks a notification read inside the workspace and for the user only', async () => {
    await notifications.create(input());
    expect(await notifications.markRead('ws-2', 'sub-rep', 'n-1', JST)).toBe(false);
    expect(await notifications.markRead('ws-1', 'sub-other', 'n-1', JST)).toBe(false);
    expect(await notifications.listUnread('ws-1', 'sub-rep')).toHaveLength(1);
    expect(await notifications.markRead('ws-1', 'sub-rep', 'n-1', JST)).toBe(true);
    expect(await notifications.listUnread('ws-1', 'sub-rep')).toEqual([]);
    expect(await notifications.markRead('ws-1', 'sub-rep', 'n-1', JST)).toBe(false);
  });
});

// Issue 56: a follow-up cancelled by a reply, a stop or a decline (6.2, 6.3) must not leave a follow_up_due notice unread.
describe('follow_up_due notices after the follow-up is cancelled (6.2, 6.3)', () => {
  const leads = () => new D1LeadRepository(d1Over(db));
  const setLead = (state: string, nextDueOn: string | null) =>
    leads().updateLeadStatus('ws-1', 'lead-1', {
      state: state as never,
      lockUntil: null,
      nextDueOn,
      dormantCount: 0,
    });
  const dueRow = () =>
    db.prepare("SELECT read_at FROM notifications WHERE kind = 'follow_up_due' AND lead_id = 'lead-1'").get() as
      | { read_at: string | null }
      | undefined;

  beforeEach(async () => {
    await setLead('Contacted', '2026-12-10');
    expect(await notifications.create(input({ dueOn: '2026-12-10' }))).toBe(true);
  });

  it('marks the notice read when the lead is Replied (reply recorded, follow-up cancelled)', async () => {
    await setLead('Replied', null);
    expect(dueRow()?.read_at).not.toBeNull();
    expect(await notifications.listUnread('ws-1', 'sub-rep')).toEqual([]);
  });

  it('marks the notice read when the lead is Stopped by stopLead', async () => {
    await leads().stopLead('ws-1', 'lead-1', { state: 'Stopped', lockUntil: null, nextDueOn: null, dormantCount: 0 });
    expect(dueRow()?.read_at).not.toBeNull();
    expect(await notifications.listUnread('ws-1', 'sub-rep')).toEqual([]);
  });

  it('marks the notice read when the lead is Declined', async () => {
    await setLead('Declined', null);
    expect(dueRow()?.read_at).not.toBeNull();
  });

  it('keeps the notice unread while the follow-up is still due on the same date', async () => {
    await setLead('Contacted', '2026-12-10');
    expect(dueRow()?.read_at).toBeNull();
    expect(await notifications.listUnread('ws-1', 'sub-rep')).toHaveLength(1);
  });

  it('marks the old notice read when the follow-up is rescheduled to another date', async () => {
    await setLead('FollowedUp1', '2026-12-17');
    expect(dueRow()?.read_at).not.toBeNull();
  });

  it('the dashboard hides a stale unread notice whose lead is no longer due on that date', async () => {
    const dashboard = new D1DashboardRepository(d1Over(db));
    // A notice written before this fix: the lead was changed without the sweep.
    db.prepare("UPDATE leads SET state = 'Replied', next_due_on = NULL WHERE id = 'lead-1'").run();
    const counted = await dashboard.unreadNotifications('ws-1', 'sub-rep', 10);
    expect(counted.total).toBe(0);
    expect(counted.rows).toEqual([]);
  });

  it('the dashboard still shows a due follow-up notice for a lead that is still due', async () => {
    const dashboard = new D1DashboardRepository(d1Over(db));
    const counted = await dashboard.unreadNotifications('ws-1', 'sub-rep', 10);
    expect(counted.total).toBe(1);
    expect(counted.rows.map((row) => row.kind)).toEqual(['follow_up_due']);
  });
});
