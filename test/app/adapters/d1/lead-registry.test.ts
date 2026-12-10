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
