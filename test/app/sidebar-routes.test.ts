import type { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import en from '../../src/app/i18n/en.json';
import type { AppEnvironment } from '../../src/app/env';
import { createSessionToken } from '../../src/app/auth/session';
import { createDashboardRoutes } from '../../src/app/routes/dashboard';
import { createLeadRoutes } from '../../src/app/routes/leads';
import { createWeeklyReportRoutes } from '../../src/app/routes/weekly-report';
import { AuthRepository } from '../../src/app/auth/repository';
import { SESSION_COOKIE, SESSION_SECRET, createTestApp, createTestDb, d1Over, testEnv, type TestEnv } from './auth/harness';

// Sidebar (requirements 2): real pages, real AuthRepository, in-memory DB.

const NOW = new Date('2026-12-10T09:00:00+09:00');
const NOW_JST = '2026-12-10T09:00:00+09:00';
let db: DatabaseSync;
let env: TestEnv;
let counter = 0;

beforeEach(() => {
  db = createTestDb();
  env = testEnv(db);
  for (const [sub, name] of [['u-1', 'Taro Yamada'], ['u-2', 'Hanako Sato']] as const) {
    db.prepare('INSERT INTO users (sub, display_name) VALUES (?, ?)').run(sub, name);
  }
  for (const [id, name, at] of [['ws-a', 'Alpha Shop', '2026-12-01T00:00:00+09:00'], ['ws-b', 'Beta Shop', '2026-12-02T00:00:00+09:00'], ['ws-c', 'Gamma Shop', '2026-12-03T00:00:00+09:00']] as const) {
    db.prepare('INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)').run(id, name, at);
  }
  member('ws-a', 'u-1', 'Owner');
  member('ws-b', 'u-1', 'Rep');
  member('ws-c', 'u-1', 'Owner', '2026-12-05T00:00:00+09:00'); // left
  member('ws-c', 'u-2', 'Owner');
});

afterEach(() => db.close());

function member(ws: string, sub: string, role: 'Owner' | 'Rep', leftAt: string | null = null): void {
  counter += 1;
  db.prepare('INSERT INTO memberships (id, workspace_id, user_sub, role, joined_at, left_at) VALUES (?, ?, ?, ?, ?, ?)').run(`m-${counter}`, ws, sub, role, NOW_JST, leftAt);
}

function app(): Hono<AppEnvironment> {
  const deps = { fetch: (() => Promise.reject(new Error('unexpected fetch'))) as never, now: () => NOW };
  const built = createTestApp(deps);
  built.route('/', createDashboardRoutes(deps));
  built.route('/', createLeadRoutes(deps));
  built.route('/', createWeeklyReportRoutes(deps, () => { throw new Error('unused'); }, { writer: undefined as never, limits: undefined as never, narrativeMaxChars: 1 }));
  return built;
}

async function get(path: string, sub: string): Promise<Response> {
  const token = await createSessionToken(sub, SESSION_SECRET, Math.floor(NOW.getTime() / 1000));
  return app().request(path, { headers: { cookie: `${SESSION_COOKIE}=${token}` } }, env);
}

describe('AuthRepository.listUserWorkspaces (real queries)', () => {
  it('returns id, name and role for active memberships only, oldest workspace first', async () => {
    const repo = new AuthRepository(d1Over(db));
    expect(await repo.listUserWorkspaces('u-1')).toEqual([
      { id: 'ws-a', name: 'Alpha Shop', role: 'Owner' },
      { id: 'ws-b', name: 'Beta Shop', role: 'Rep' },
    ]);
    expect(await repo.listUserWorkspaces('u-2')).toEqual([{ id: 'ws-c', name: 'Gamma Shop', role: 'Owner' }]);
  });
});

describe('sidebar on real pages', () => {
  for (const path of ['/workspaces', '/workspaces/ws-a/dashboard', '/workspaces/ws-a/weekly-report', '/workspaces/ws-a/settings', '/workspaces/ws-a/leads', '/workspaces/ws-a']) {
    it(`${path} shows the selector, the display name and no workspace the user left`, async () => {
      const res = await get(path, 'u-1');
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain('<select id="ws"');
      expect(html).toContain('Alpha Shop');
      expect(html).toContain('Beta Shop');
      expect(html).not.toContain('Gamma Shop');
      expect(html).toContain('Taro Yamada');
    });
  }

  it('marks the current workspace as selected and shows the role in it', async () => {
    const owner = await (await get('/workspaces/ws-a/dashboard', 'u-1')).text();
    expect(owner).toMatch(/<option value="ws-a" selected(=""|)>/);
    expect(owner).toContain('workspace-role">' + en['role.Owner']);
    const rep = await (await get('/workspaces/ws-b/dashboard', 'u-1')).text();
    expect(rep).toMatch(/<option value="ws-b" selected(=""|)>/);
    expect(rep).toContain('workspace-role">' + en['role.Rep']);
  });

  it('shows the role of the user for each workspace, not another user\'s', async () => {
    const html = await (await get('/workspaces/ws-c/dashboard', 'u-2')).text();
    expect(html).toContain('Hanako Sato');
    expect(html).toContain('workspace-role">' + en['role.Owner']);
    expect(html).not.toContain('Alpha Shop');
  });

  it('the selector form posts to the switch route', async () => {
    const html = await (await get('/workspaces', 'u-1')).text();
    expect(html).toContain('action="/workspaces/switch"');
  });
});

describe('GET /workspaces/switch', () => {
  it('redirects a member to that workspace dashboard', async () => {
    const res = await get('/workspaces/switch?ws=ws-b', 'u-1');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/workspaces/ws-b/dashboard');
  });

  it('returns 404 for a workspace the user does not belong to', async () => {
    expect((await get('/workspaces/switch?ws=ws-c', 'u-1')).status).toBe(404);
  });

  it('returns 404 for an unknown id and for a missing id', async () => {
    expect((await get('/workspaces/switch?ws=nope', 'u-1')).status).toBe(404);
    expect((await get('/workspaces/switch', 'u-1')).status).toBe(404);
  });

  it('redirects to sign-in without a session', async () => {
    const res = await app().request('/workspaces/switch?ws=ws-a', {}, env);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/login');
  });
});
