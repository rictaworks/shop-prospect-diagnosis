import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { D1Like, D1Statement } from '../../../../src/app/adapters/d1/database';
import { D1WorkspaceRepository } from '../../../../src/app/adapters/d1/workspaces';

// Requirements 2 (roles, workspace isolation), 11.4 (personal data), 12 (ER).
const MIGRATION = ['0001_init.sql', '0002_meeting_next_on.sql', '0003_notifications.sql', '0005_notifications_recipient_unique.sql', '0007_weekly_retroactive.sql', '0010_workspace_store_profiles.sql', '0011_lead_state_history.sql']
  .map((name) => readFileSync(resolve(__dirname, '../../../../migrations', name), 'utf8'))
  .join('\n');

// In-memory SQLite with the migration applied, exposed through the D1 statement shape.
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

let db: DatabaseSync;
let repo: D1WorkspaceRepository;

const JST = '2026-12-10T09:00:00+09:00';

beforeEach(async () => {
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(MIGRATION);
  repo = new D1WorkspaceRepository(d1Over(db));
  await repo.upsertUser({ sub: 'sub-owner', displayName: 'Owner' });
  await repo.upsertUser({ sub: 'sub-rep', displayName: 'Rep' });
});

afterEach(() => {
  db.close();
});

describe('D1WorkspaceRepository', () => {
  it('creates and reads a workspace, user and active membership in Core shapes', async () => {
    await repo.createWorkspace({ id: 'ws-1', name: 'Workspace One', createdAt: JST });
    await repo.addMembership({ id: 'm-1', workspaceId: 'ws-1', userSub: 'sub-owner', role: 'Owner', joinedAt: JST });

    expect(await repo.getWorkspace('ws-1')).toEqual({ id: 'ws-1', name: 'Workspace One', createdAt: JST });
    expect(await repo.getUser('sub-owner')).toEqual({ sub: 'sub-owner', displayName: 'Owner' });
    expect(await repo.listActiveMemberships('sub-owner')).toEqual([
      { id: 'm-1', workspaceId: 'ws-1', userSub: 'sub-owner', role: 'Owner', joinedAt: JST, leftAt: null },
    ]);
    expect(await repo.getWorkspace('missing')).toBeNull();
  });

  it('keeps a membership history: leaving sets leftAt and rejoining adds a new row', async () => {
    await repo.createWorkspace({ id: 'ws-1', name: 'Workspace One', createdAt: JST });
    await repo.addMembership({ id: 'm-1', workspaceId: 'ws-1', userSub: 'sub-rep', role: 'Rep', joinedAt: JST });
    await repo.leaveWorkspace('ws-1', 'sub-rep', '2026-12-11T09:00:00+09:00');
    expect(await repo.listActiveMemberships('sub-rep')).toEqual([]);

    await repo.addMembership({ id: 'm-2', workspaceId: 'ws-1', userSub: 'sub-rep', role: 'Rep', joinedAt: JST });
    expect((await repo.listActiveMemberships('sub-rep')).map((m) => m.id)).toEqual(['m-2']);
  });

  it('rejects a second active membership for the same user and workspace', async () => {
    await repo.createWorkspace({ id: 'ws-1', name: 'Workspace One', createdAt: JST });
    await repo.addMembership({ id: 'm-1', workspaceId: 'ws-1', userSub: 'sub-rep', role: 'Rep', joinedAt: JST });
    await expect(
      repo.addMembership({ id: 'm-dup', workspaceId: 'ws-1', userSub: 'sub-rep', role: 'Rep', joinedAt: JST }),
    ).rejects.toThrow();
  });

  it('isolates sender profiles and service offerings per workspace', async () => {
    await repo.createWorkspace({ id: 'ws-1', name: 'One', createdAt: JST });
    await repo.createWorkspace({ id: 'ws-2', name: 'Two', createdAt: JST });
    await repo.upsertSenderProfile('ws-1', {
      businessName: 'Sender One',
      addressOrSourceUrl: 'https://example.jp/address',
      contactUrl: 'https://example.jp/contact',
    });
    await repo.upsertServiceOffering('ws-1', {
      id: 'svc-1',
      axis: 'discovery',
      priority: 1,
      description: 'Discovery service',
    });
    await repo.upsertServiceOffering('ws-1', {
      id: 'svc-1b',
      axis: 'discovery',
      priority: 2,
      description: 'Updated discovery service',
    });

    expect(await repo.getSenderProfile('ws-2')).toBeNull();
    expect(await repo.listServiceOfferings('ws-2')).toEqual([]);
    expect(await repo.getSenderProfile('ws-1')).toEqual({
      businessName: 'Sender One',
      addressOrSourceUrl: 'https://example.jp/address',
      contactUrl: 'https://example.jp/contact',
    });
    expect(await repo.listServiceOfferings('ws-1')).toEqual([
      { id: 'svc-1b', axis: 'discovery', priority: 2, description: 'Updated discovery service' },
    ]);
  });

  it('maps the return axis to the stored repeat value and back', async () => {
    await repo.createWorkspace({ id: 'ws-1', name: 'One', createdAt: JST });
    await repo.upsertServiceOffering('ws-1', { id: 'svc-r', axis: 'return', priority: 3, description: 'Return' });
    const row = db.prepare("SELECT axis FROM service_offerings WHERE id = 'svc-r'").get() as { axis: string };
    expect(row.axis).toBe('repeat');
    expect(await repo.listServiceOfferings('ws-1')).toEqual([
      { id: 'svc-r', axis: 'return', priority: 3, description: 'Return' },
    ]);
  });

  it('requires JST (+09:00) instants and rejects UTC or offset-less timestamps', async () => {
    await expect(repo.createWorkspace({ id: 'ws-x', name: 'X', createdAt: '2026-12-10T00:00:00Z' })).rejects.toThrow(
      TypeError,
    );
    await expect(repo.createWorkspace({ id: 'ws-y', name: 'Y', createdAt: '2026-12-10T09:00:00' })).rejects.toThrow(
      TypeError,
    );
  });

  it('propagates D1 failures to the caller without swallowing them', async () => {
    const failing: D1Like = {
      prepare() {
        throw new Error('D1 unavailable');
      },
      async batch() {
        throw new Error('D1 unavailable');
      },
    };
    const broken = new D1WorkspaceRepository(failing);
    await expect(broken.getWorkspace('ws-1')).rejects.toThrow('D1 unavailable');
  });

  it('stores no email, phone or free-text columns for users, workspaces or sender data', () => {
    const tables = ['users', 'workspaces', 'memberships', 'sender_profiles', 'service_offerings'];
    const columns = tables.flatMap((table) =>
      (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => `${table}.${c.name}`),
    );
    expect(columns.filter((c) => /email|phone|tel|reply|body|memo|note/i.test(c))).toEqual([]);
  });

});

describe('D1WorkspaceRepository.listOwnerSubs', () => {
  it('returns the active Owners of the workspace only', async () => {
    const at = '2026-12-10T09:00:00+09:00';
    await repo.createWorkspace({ id: 'wo-1', name: 'A', createdAt: at });
    await repo.createWorkspace({ id: 'wo-2', name: 'B', createdAt: at });
    for (const sub of ['o1', 'o2', 'r1', 'o3']) await repo.upsertUser({ sub, displayName: sub });
    await repo.addMembership({ id: 'mo1', workspaceId: 'wo-1', userSub: 'o1', role: 'Owner', joinedAt: at });
    await repo.addMembership({ id: 'mo2', workspaceId: 'wo-1', userSub: 'o2', role: 'Owner', joinedAt: at });
    await repo.addMembership({ id: 'mr1', workspaceId: 'wo-1', userSub: 'r1', role: 'Rep', joinedAt: at });
    await repo.addMembership({ id: 'mo3', workspaceId: 'wo-2', userSub: 'o3', role: 'Owner', joinedAt: at });
    await repo.leaveWorkspace('wo-1', 'o2', at);
    expect(await repo.listOwnerSubs('wo-1')).toEqual(['o1']);
  });
});
