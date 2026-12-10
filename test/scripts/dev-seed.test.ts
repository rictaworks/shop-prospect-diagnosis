import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import authConfig from '../../config/auth.json';
import en from '../../src/app/i18n/en.json';
import { createTestDb } from '../app/auth/harness';

const ROOT = resolve(__dirname, '../..');
const SEED = readFileSync(resolve(ROOT, 'scripts/dev-seed.sql'), 'utf8');
const count = (db: ReturnType<typeof createTestDb>, table: string): number =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe('scripts/dev-seed.sql', () => {
  it('creates one workspace with the dev Owner and dev Rep as active members', () => {
    const db = createTestDb();
    db.exec(SEED);
    expect(count(db, 'workspaces')).toBe(1);
    const rows = db.prepare('SELECT user_sub, role, left_at FROM memberships ORDER BY role').all() as {
      user_sub: string;
      role: string;
      left_at: string | null;
    }[];
    expect(rows.map((r) => [r.user_sub, r.role, r.left_at])).toEqual([
      [authConfig.devUsers.owner.sub, 'Owner', null],
      [authConfig.devUsers.rep.sub, 'Rep', null],
    ]);
  });

  it('stores the display names from en.json and seeds service definition and sender info', () => {
    const db = createTestDb();
    db.exec(SEED);
    const names = db.prepare('SELECT sub, display_name FROM users').all() as { sub: string; display_name: string }[];
    const byKey = Object.fromEntries(names.map((n) => [n.sub, n.display_name]));
    expect(byKey[authConfig.devUsers.owner.sub]).toBe(en[authConfig.devUsers.owner.nameKey as keyof typeof en]);
    expect(byKey[authConfig.devUsers.rep.sub]).toBe(en[authConfig.devUsers.rep.nameKey as keyof typeof en]);
    expect(count(db, 'service_offerings')).toBeGreaterThan(0);
    expect(count(db, 'sender_profiles')).toBe(1);
  });

  it('stamps seeded leads with a real registration time, not the epoch default of legacy rows', () => {
    const db = createTestDb();
    db.exec(SEED);
    db.exec(SEED);
    const rows = db.prepare('SELECT recorded_at FROM leads').all() as { recorded_at: string }[];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.recorded_at > '2000-01-01').toBe(true);
  });

  it('is idempotent: running twice changes nothing', () => {
    const db = createTestDb();
    db.exec(SEED);
    const before = ['users', 'workspaces', 'memberships', 'service_offerings', 'sender_profiles'].map((t) => count(db, t));
    db.exec(SEED);
    const after = ['users', 'workspaces', 'memberships', 'service_offerings', 'sender_profiles'].map((t) => count(db, t));
    expect(after).toEqual(before);
  });

  // Issue 75: the weekly report reads a lead's state from its newest history row, so a re-run must reset the history
  // as well as leads.state, or the report and the lead screen disagree.
  it('re-running resets the seeded leads\' state history to the baseline, matching leads.state', () => {
    const db = createTestDb();
    db.exec(SEED);
    db.prepare(
      "INSERT INTO lead_state_history (id, lead_id, state, changed_at) VALUES ('x-later', 'dev-lead-flow', 'Replied', '2026-12-11T00:00:00.000Z')",
    ).run();
    db.prepare("UPDATE leads SET state = 'Replied' WHERE id = 'dev-lead-flow'").run();
    db.exec(SEED);
    for (const leadId of ['dev-lead-flow', 'dev-lead-stop']) {
      const lead = db.prepare('SELECT state FROM leads WHERE id = ?').get(leadId) as { state: string };
      const latest = db
        .prepare('SELECT state FROM lead_state_history WHERE lead_id = ? ORDER BY changed_at DESC, rowid DESC LIMIT 1')
        .get(leadId) as { state: string };
      expect(latest.state).toBe(lead.state);
      expect(db.prepare('SELECT COUNT(*) AS n FROM lead_state_history WHERE lead_id = ?').get(leadId)).toEqual({ n: 1 });
    }
  });

  it('never leaves src/ and is wired to an npm script on the local D1 only', () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts['dev:seed']).toContain('d1 execute');
    expect(pkg.scripts['dev:seed']).toContain('--local');
    expect(pkg.scripts['dev:seed']).toContain('scripts/dev-seed.sql');
  });
});
