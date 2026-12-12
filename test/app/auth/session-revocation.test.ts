import type { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppEnvironment } from '../../../src/app/env';
import { createSessionToken } from '../../../src/app/auth/session';
import { sealToken } from '../../../src/app/auth/token';
import { createWeeklyReportRoutes, type WeeklyAggregateSource } from '../../../src/app/routes/weekly-report';
import { loadRules } from '../../../src/core/config';
import type { WeeklyNarrativeWriter } from '../../../src/core/ports';
import rawRules from '../../../config/rules.json';
import {
  ORIGIN,
  SESSION_COOKIE,
  SESSION_SECRET,
  cookieFrom,
  createTestApp,
  createTestDb,
  decodePayload,
  getPage,
  postForm,
  setCookieLines,
  testEnv,
  type TestEnv,
} from './harness';

// Issue 135: sign-out ends the session on the server too, so a copy of the cookie taken before sign-out
// no longer signs anyone in. Real routers over in-memory SQLite in production mode; no request leaves the test.

const SUB = 'revocation-sub';
const WORKSPACE_ID = 'ws-revocation';
const DAY = 24 * 60 * 60;
const RULES = loadRules(rawRules);
const unused = () => Promise.reject(new Error('not used by these tests'));
const source: WeeklyAggregateSource = { aggregate: unused };
const writer: WeeklyNarrativeWriter = { summarize: unused };

let db: DatabaseSync;
let env: TestEnv;
let clock: { now: Date };

beforeEach(() => {
  db = createTestDb();
  env = testEnv(db);
  clock = { now: new Date('2026-12-10T09:00:00+09:00') };
  db.prepare('INSERT INTO users (sub, display_name) VALUES (?, ?)').run(SUB, 'Rae Tester');
  db.prepare('INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)').run(
    WORKSPACE_ID,
    'Shop Team',
    '2026-12-10T09:00:00+09:00',
  );
  db.prepare("INSERT INTO memberships (id, workspace_id, user_sub, role, joined_at) VALUES ('m1', ?, ?, 'Rep', ?)").run(
    WORKSPACE_ID,
    SUB,
    '2026-12-10T09:00:00+09:00',
  );
});

afterEach(() => {
  db.close();
});

function app(): Hono<AppEnvironment> {
  const deps = { fetch: unused as unknown as typeof fetch, now: () => clock.now };
  const router = createTestApp(deps);
  router.route(
    '/',
    createWeeklyReportRoutes(deps, () => source, {
      writer,
      limits: RULES.weeklyReport,
      narrativeMaxChars: RULES.weeklyReport.narrativeMaxChars,
    }),
  );
  return router;
}

function now(): number {
  return Math.floor(clock.now.getTime() / 1000);
}

function advance(seconds: number): void {
  clock.now = new Date(clock.now.getTime() + seconds * 1000);
}

async function signedIn(): Promise<{ cookie: string; sid: string; exp: number }> {
  const token = await createSessionToken(SUB, SESSION_SECRET, now());
  const payload = decodePayload(token);
  return { cookie: `${SESSION_COOKIE}=${token}`, sid: String(payload.sid), exp: Number(payload.exp) };
}

function signOut(cookie: string | undefined, origin: string | null = ORIGIN): Promise<Response> {
  return postForm(app(), env, '/logout', {}, cookie === undefined ? { origin } : { cookie, origin });
}

function revokedRows(): unknown[] {
  return db.prepare('SELECT sid, expires_at FROM revoked_sessions ORDER BY expires_at, sid').all();
}

function clearedCookieLine(res: Response): string | undefined {
  return setCookieLines(res).find((line) => line.startsWith(`${SESSION_COOKIE}=`));
}

function expectLoginRedirect(res: Response): void {
  expect(res.status).toBe(303);
  expect(res.headers.get('location')).toBe('/login');
}

describe('a cookie replayed after sign-out', () => {
  it('is redirected to /login on a page route', async () => {
    const { cookie } = await signedIn();
    expect((await getPage(app(), env, '/workspaces', cookie)).status).toBe(200);
    const res = await signOut(cookie);
    expect(res.status).toBe(303);
    expect(cookieFrom(res, SESSION_COOKIE)).toBe(`${SESSION_COOKIE}=`);

    expectLoginRedirect(await getPage(app(), env, '/workspaces', cookie));
  });

  it('is not treated as signed in by the login page either', async () => {
    const { cookie } = await signedIn();
    await signOut(cookie);
    expect((await getPage(app(), env, '/login', cookie)).status).toBe(200);
  });

  it('is refused on a JSON route', async () => {
    const { cookie } = await signedIn();
    const path = `/workspaces/${WORKSPACE_ID}/weekly-report/summary`;
    const before = await postForm(app(), env, path, {}, { cookie });
    expect(await before.json()).toEqual({ status: 'bad_request' });
    await signOut(cookie);

    const after = await postForm(app(), env, path, {}, { cookie });
    expectLoginRedirect(after);
    expect(await after.text()).toBe('');
  });
});

describe('what sign-out revokes', () => {
  it('records only the sid of the signed-out token, until the token expires', async () => {
    const { cookie, sid, exp } = await signedIn();
    await signOut(cookie);
    expect(revokedRows()).toEqual([{ sid, expires_at: exp }]);
  });

  it('keeps another session of the same user signed in', async () => {
    const first = await signedIn();
    const second = await signedIn();
    await signOut(first.cookie);

    expectLoginRedirect(await getPage(app(), env, '/workspaces', first.cookie));
    expect((await getPage(app(), env, '/workspaces', second.cookie)).status).toBe(200);
  });

  it('accepts a second sign-out with the same cookie and keeps one row', async () => {
    const { cookie, sid, exp } = await signedIn();
    await signOut(cookie);
    const res = await signOut(cookie);
    expect(res.status).toBe(303);
    expect(revokedRows()).toEqual([{ sid, expires_at: exp }]);
  });

  it('keeps a row while its token is still valid and purges it once the token has expired', async () => {
    const first = await signedIn();
    await signOut(first.cookie);

    advance(DAY);
    const second = await signedIn();
    await signOut(second.cookie);
    expect(revokedRows()).toEqual([
      { sid: first.sid, expires_at: first.exp },
      { sid: second.sid, expires_at: second.exp },
    ]);

    advance(first.exp - now());
    const third = await signedIn();
    await signOut(third.cookie);
    expect(revokedRows()).toEqual([
      { sid: second.sid, expires_at: second.exp },
      { sid: third.sid, expires_at: third.exp },
    ]);
  });
});

describe('tokens that cannot be revoked or were never issued', () => {
  it('refuses a correctly signed token that carries no sid', async () => {
    const token = await sealToken({ sub: SUB, exp: now() + DAY }, SESSION_SECRET);
    const cookie = `${SESSION_COOKIE}=${token}`;
    expectLoginRedirect(await getPage(app(), env, '/workspaces', cookie));
    expect((await signOut(cookie)).status).toBe(303);
    expect(revokedRows()).toEqual([]);
  });

  it.each([
    ['no cookie', async () => undefined],
    [
      'a cookie signed with another secret',
      async () => `${SESSION_COOKIE}=${await createSessionToken(SUB, 'attacker-secret-attacker-secret-00', now())}`,
    ],
    ['an unreadable cookie', async () => `${SESSION_COOKIE}=not-a-token`],
    [
      'an expired cookie',
      async () => `${SESSION_COOKIE}=${await createSessionToken(SUB, SESSION_SECRET, now() - 8 * DAY)}`,
    ],
  ])('writes nothing on sign-out with %s, and still clears the cookie', async (_label, build) => {
    const res = await signOut(await build());
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/login');
    expect(clearedCookieLine(res)).toMatch(/Max-Age=0/);
    expect(revokedRows()).toEqual([]);
  });

  it.each([
    ['another origin', 'https://evil.example'],
    ['no Origin header', null],
  ])('writes nothing on sign-out from %s, and the session stays valid', async (_label, origin) => {
    const { cookie } = await signedIn();
    const res = await signOut(cookie, origin);
    expect(res.status).toBe(403);
    expect(setCookieLines(res)).toEqual([]);
    expect(revokedRows()).toEqual([]);
    expect((await getPage(app(), env, '/workspaces', cookie)).status).toBe(200);
  });
});

describe('sign-out in development', () => {
  // No cookie signs anyone in there (see resolveUser), so sign-out has no session to end.
  it.each([
    ['with a session secret', SESSION_SECRET],
    ['without a session secret', undefined],
  ])('only clears a leftover session cookie %s', async (_label, secret) => {
    const { cookie } = await signedIn();
    env = testEnv(db, { APP_ENV: 'development', SESSION_SECRET: secret });

    const res = await signOut(cookie);
    expect(res.status).toBe(303);
    expect(clearedCookieLine(res)).toMatch(/Max-Age=0/);
    expect(revokedRows()).toEqual([]);
  });
});

describe('when the revocation table cannot be used', () => {
  it('fails the request instead of signing the visitor in', async () => {
    const { cookie } = await signedIn();
    db.exec('DROP TABLE revoked_sessions');
    expect((await getPage(app(), env, '/workspaces', cookie)).status).toBe(500);
  });

  it('fails sign-out instead of reporting success', async () => {
    const { cookie } = await signedIn();
    db.exec('DROP TABLE revoked_sessions');
    const res = await signOut(cookie);
    expect(res.status).toBe(500);
    expect(setCookieLines(res)).toEqual([]);
  });
});
