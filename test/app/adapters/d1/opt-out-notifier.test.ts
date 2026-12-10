import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotInWorkspaceError, type D1Like, type D1Statement } from '../../../../src/app/adapters/d1/database';
import { D1OptOutNotifier } from '../../../../src/app/adapters/d1/opt-out-notifier';

// Requirements 6.2, 4.5, 10 (in-app notifications), 2 (workspace isolation), 11.4 (no free text).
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


const NOW = '2026-12-10T09:00:00+09:00';
let db: DatabaseSync;

function seed(): void {
  db.exec(`INSERT INTO users (sub, display_name) VALUES ('rep-sub', 'Rep');
    INSERT INTO workspaces (id, name, created_at) VALUES ('ws-1', 'A', '${NOW}'), ('ws-2', 'B', '${NOW}');
    INSERT INTO memberships (id, workspace_id, user_sub, role, joined_at) VALUES ('m-1', 'ws-1', 'rep-sub', 'Rep', '${NOW}');
    INSERT INTO stores (normalized_url) VALUES ('example-shop.jp');
    INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, optout_token_hash)
      VALUES ('lead-1', 'ws-1', 'example-shop.jp', 'rep-sub', 'Stopped', 'h');`);
}

function stored(): unknown[] {
  return db.prepare('SELECT workspace_id, user_sub, kind, lead_id, due_on FROM notifications ORDER BY kind').all();
}

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(MIGRATION);
  seed();
});
afterEach(() => db.close());

describe('D1OptOutNotifier (6.3, 10)', () => {
  it('stores each planned notice for its recipient, dated by the JST day', async () => {
    const notifier = new D1OptOutNotifier(d1Over(db));
    await notifier.notify('ws-1', 'lead-1', NOW, [
      { kind: 'opt_out_received', userSub: 'rep-sub' },
      { kind: 'meeting_cancel_required', userSub: 'rep-sub' },
    ]);
    expect(stored()).toEqual([
      { workspace_id: 'ws-1', user_sub: 'rep-sub', kind: 'meeting_cancel_required', lead_id: 'lead-1', due_on: '2026-12-10' },
      { workspace_id: 'ws-1', user_sub: 'rep-sub', kind: 'opt_out_received', lead_id: 'lead-1', due_on: '2026-12-10' },
    ]);
  });

  it('is idempotent: notifying twice for the same day stores one row per kind', async () => {
    const notifier = new D1OptOutNotifier(d1Over(db));
    const notices = [{ kind: 'opt_out_received', userSub: 'rep-sub' }] as const;
    await notifier.notify('ws-1', 'lead-1', NOW, notices);
    await notifier.notify('ws-1', 'lead-1', NOW, notices);
    expect(stored()).toHaveLength(1);
  });

  it('refuses a lead outside the workspace and stores nothing', async () => {
    const notifier = new D1OptOutNotifier(d1Over(db));
    await expect(
      notifier.notify('ws-2', 'lead-1', NOW, [{ kind: 'opt_out_received', userSub: 'rep-sub' }]),
    ).rejects.toBeInstanceOf(NotInWorkspaceError);
    expect(stored()).toEqual([]);
  });

  it('still notifies the Owner when the Rep has left, and reports the recipient that is no longer a member', async () => {
    db.exec(`INSERT INTO users (sub, display_name) VALUES ('owner-sub', 'Owner');
      INSERT INTO memberships (id, workspace_id, user_sub, role, joined_at) VALUES ('m-2', 'ws-1', 'owner-sub', 'Owner', '${NOW}');
      UPDATE memberships SET left_at = '${NOW}' WHERE id = 'm-1';`);
    const notifier = new D1OptOutNotifier(d1Over(db));
    const result = await notifier.notify('ws-1', 'lead-1', NOW, [
      { kind: 'opt_out_received', userSub: 'rep-sub' },
      { kind: 'opt_out_received', userSub: 'owner-sub' },
    ]);
    expect(result).toEqual({ notMembers: 1 });
    expect(stored()).toEqual([{ workspace_id: 'ws-1', user_sub: 'owner-sub', kind: 'opt_out_received', lead_id: 'lead-1', due_on: '2026-12-10' }]);
  });
});
