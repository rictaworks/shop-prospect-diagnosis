import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { D1LeadRegistry } from '../../../../src/app/adapters/d1/lead-registry';
import { createTestDb, d1Over } from '../../auth/harness';

// Registration (requirements 6.2, 10): a refused registration must leave no store row behind.
const JST = '2026-12-10T09:00:00+09:00';
let db: DatabaseSync;

beforeEach(() => {
  db = createTestDb();
  db.prepare('INSERT INTO users (sub, display_name) VALUES (?, ?)').run('rep', 'Rep');
  db.prepare('INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)').run('ws', 'W', JST);
});

afterEach(() => db.close());

const input = (storeUrl: string) => ({
  store: { normalizedUrl: storeUrl, tradeName: 'Shop', industry: 'restaurant' as const, municipality: 'X' },
  leadId: 'lead-new',
  workspaceId: 'ws',
  storeUrl,
  repSub: 'rep',
  lockUntil: '2027-03-01',
  optOutTokenHash: 'hash',
  today: '2026-12-10',
  recordedAt: '2026-12-10T00:00:00.000Z',
});

describe('D1LeadRegistry.registerLead', () => {
  it('creates the store and the lead when nothing blocks it', async () => {
    expect(await new D1LeadRegistry(d1Over(db)).registerLead(input('new.jp'))).toBe(true);
    expect((db.prepare('SELECT COUNT(*) AS n FROM stores').get() as { n: number }).n).toBe(1);
  });

  it('stamps the lead with the instant it was registered (UTC), so weekly reports can place it', async () => {
    await new D1LeadRegistry(d1Over(db)).registerLead(input('stamped.jp'));
    expect(db.prepare('SELECT recorded_at FROM leads').get()).toEqual({ recorded_at: '2026-12-10T00:00:00.000Z' });
  });

  it('leaves no store row when the guard refuses the lead (stop ledger)', async () => {
    // Foreign keys off so that a stop entry can name a store that has no stores row yet.
    db.exec('PRAGMA foreign_keys = OFF');
    db.prepare("INSERT INTO opt_outs (workspace_id, store_url, source, created_at) VALUES ('ws', 'blocked.jp', 'opt_out_page', ?)").run(JST);
    expect(await new D1LeadRegistry(d1Over(db)).registerLead(input('blocked.jp'))).toBe(false);
    expect((db.prepare('SELECT COUNT(*) AS n FROM stores').get() as { n: number }).n).toBe(0);
    expect((db.prepare('SELECT COUNT(*) AS n FROM leads').get() as { n: number }).n).toBe(0);
  });
});

// Issue #53: store details (trade name, industry, municipality) belong to the workspace that registered them.
describe('store details are kept per workspace (issue #53)', () => {
  const filter = {
    repSub: null,
    state: null,
    primaryAxis: null,
    due: null,
    today: '2026-12-10' as const,
    windowEnd: '2026-12-17' as const,
    storeNameContains: null,
    limit: 50,
  };

  beforeEach(async () => {
    db.prepare('INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)').run('ws-b', 'B', JST);
    expect(await new D1LeadRegistry(d1Over(db)).registerLead(input('shared.jp'))).toBe(true);
    expect(
      await new D1LeadRegistry(d1Over(db)).registerLead({
        ...input('shared.jp'),
        workspaceId: 'ws-b',
        leadId: 'lead-b',
        optOutTokenHash: 'hash-b',
        store: { normalizedUrl: 'shared.jp', tradeName: 'Ricta Cafe', industry: 'hair_salon', municipality: 'Shibuya' },
      }),
    ).toBe(true);
  });

  it('lists each workspace lead with that workspace own store details', async () => {
    const registry = new D1LeadRegistry(d1Over(db));
    const a = await registry.listLeads('ws', filter);
    const b = await registry.listLeads('ws-b', filter);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ storeName: 'Shop', industry: 'restaurant', municipality: 'X' });
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ storeName: 'Ricta Cafe', industry: 'hair_salon', municipality: 'Shibuya' });
  });

  it('matches the store name search only against the workspace own name', async () => {
    const registry = new D1LeadRegistry(d1Over(db));
    expect(await registry.listLeads('ws', { ...filter, storeNameContains: 'cafe' })).toHaveLength(0);
    expect(await registry.listLeads('ws-b', { ...filter, storeNameContains: 'cafe' })).toHaveLength(1);
  });

  it('keeps the first workspace profile unchanged when another workspace registers the same URL', () => {
    expect(db.prepare("SELECT trade_name FROM workspace_store_profiles WHERE workspace_id = 'ws'").get()).toEqual({
      trade_name: 'Shop',
    });
  });
});

// Issue #63: the list shows how many leads match, even when the list itself is cut at the row limit.
describe('lead counts are not capped by the list limit (issue #63)', () => {
  const countFilter = {
    repSub: null,
    state: null,
    primaryAxis: null,
    due: null,
    today: '2026-12-10' as const,
    windowEnd: '2026-12-17' as const,
    storeNameContains: null,
  };

  beforeEach(async () => {
    for (const n of [1, 2, 3]) {
      expect(
        await new D1LeadRegistry(d1Over(db)).registerLead({
          ...input(`count-${n}.jp`),
          leadId: `lead-count-${n}`,
          optOutTokenHash: `hash-count-${n}`,
        }),
      ).toBe(true);
    }
  });

  it('counts every matching lead in the workspace, beyond the list limit', async () => {
    const registry = new D1LeadRegistry(d1Over(db));
    expect(await registry.listLeads('ws', { ...countFilter, limit: 2 })).toHaveLength(2);
    expect(await registry.countLeads('ws', countFilter)).toBe(3);
  });

  it('counts only the leads that match the filters', async () => {
    const registry = new D1LeadRegistry(d1Over(db));
    expect(await registry.countLeads('ws', { ...countFilter, state: 'Candidate' })).toBe(3);
    expect(await registry.countLeads('ws', { ...countFilter, state: 'Ready' })).toBe(0);
    expect(await registry.countLeads('ws', { ...countFilter, storeNameContains: 'no-such-store' })).toBe(0);
  });

  it('counts only the leads assigned to the given Rep', async () => {
    const registry = new D1LeadRegistry(d1Over(db));
    expect(await registry.countLeads('ws', { ...countFilter, repSub: 'rep' })).toBe(3);
    expect(await registry.countLeads('ws', { ...countFilter, repSub: 'someone-else' })).toBe(0);
  });

  it('counts leads of its own workspace only', async () => {
    expect(await new D1LeadRegistry(d1Over(db)).countLeads('ws-b', countFilter)).toBe(0);
  });
});
