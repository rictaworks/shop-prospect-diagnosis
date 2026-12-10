import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  GOOGLE_CLIENT_ID,
  ORIGIN,
  SESSION_COOKIE,
  createGoogleKeys,
  createGoogleMock,
  createTestApp,
  createTestDb,
  cookieFrom,
  decodePayload,
  defaultClaims,
  getPage,
  loginAs,
  postForm,
  setCookieLines,
  testEnv,
  type GoogleMock,
} from './harness';
import { sealToken } from '../../../src/app/auth/token';

// Requirements 11.1 (session cookie), 11.4 (sub and display name only), 2 (login), 11.5 (no dev shortcut in production).
// Google is mocked: no request leaves the test process.

let keys: Awaited<ReturnType<typeof createGoogleKeys>>;
let db: DatabaseSync;
let mock: GoogleMock;
let clock: { now: Date };

beforeAll(async () => {
  keys = await createGoogleKeys();
});

beforeEach(() => {
  db = createTestDb();
  mock = createGoogleMock(keys.privateKey, keys.jwks);
  clock = { now: new Date('2026-12-10T09:00:00+09:00') };
});

afterEach(() => {
  db.close();
});

function app() {
  return createTestApp({ fetch: mock.fetch, now: () => clock.now });
}

describe('starting Google sign-in', () => {
  it('redirects to Google with the code flow, openid and profile only, and sets a signed short-lived state cookie', async () => {
    const res = await getPage(app(), testEnv(db), '/auth/google');
    expect(res.status).toBe(303);
    const location = new URL(res.headers.get('location') ?? '');
    expect(location.host).toBe('accounts.google.com');
    expect(location.searchParams.get('scope')).toBe('openid profile');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.get('client_id')).toBe(GOOGLE_CLIENT_ID);
    expect(location.searchParams.get('state')?.length).toBeGreaterThan(20);

    const cookie = setCookieLines(res).find((line) => line.startsWith('__Host-sp_oauth='));
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/; Path=\/(;|$)/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Max-Age=600/);
  });

  it('ignores an external next target and lands on the workspace list instead', async () => {
    const env = testEnv(db);
    const a = app();
    const start = await getPage(a, env, '/auth/google?next=https://evil.example/x');
    const location = new URL(start.headers.get('location') ?? '');
    mock.setNonce(location.searchParams.get('nonce') ?? '');
    mock.setChallenge(location.searchParams.get('code_challenge') ?? '');
    mock.setClaims({ sub: 'sub-next', name: 'Next Tester' });
    const callback = await getPage(
      a,
      env,
      `/auth/google/callback?code=authcode&state=${location.searchParams.get('state')}`,
      cookieFrom(start, '__Host-sp_oauth'),
    );
    expect(callback.headers.get('location')).toBe('/workspaces');
  });
});

describe('callback', () => {
  it('stores only the sub and display name, sets a signed session cookie, and redirects to the workspace list', async () => {
    const env = testEnv(db);
    const a = app();
    const start = await getPage(a, env, '/auth/google');
    const location = new URL(start.headers.get('location') ?? '');
    mock.setNonce(location.searchParams.get('nonce') ?? '');
    mock.setChallenge(location.searchParams.get('code_challenge') ?? '');
    mock.setClaims({ sub: 'sub-A', name: 'Aoi Tester' });

    const callback = await getPage(
      a,
      env,
      `/auth/google/callback?code=authcode&state=${location.searchParams.get('state')}`,
      cookieFrom(start, '__Host-sp_oauth'),
    );
    expect(callback.status).toBe(303);
    expect(callback.headers.get('location')).toBe('/workspaces');

    const session = setCookieLines(callback).find((line) => line.startsWith(`${SESSION_COOKIE}=`));
    expect(session).toMatch(/HttpOnly/);
    expect(session).toMatch(/Secure/);
    expect(session).toMatch(/SameSite=Lax/i);
    expect(session).toMatch(/; Path=\/(;|$)/);

    const row = db.prepare('SELECT sub, display_name FROM users').get() as Record<string, unknown>;
    expect(row).toEqual({ sub: 'sub-A', display_name: 'Aoi Tester' });
  });

  it('never stores an email address, even though Google sends one in the token', async () => {
    const env = testEnv(db);
    const a = app();
    const start = await getPage(a, env, '/auth/google');
    const location = new URL(start.headers.get('location') ?? '');
    mock.setNonce(location.searchParams.get('nonce') ?? '');
    mock.setChallenge(location.searchParams.get('code_challenge') ?? '');
    mock.setClaims({ ...defaultClaims(), sub: 'sub-B', name: 'Bo Tester', email: 'bo@example.invalid' });
    await getPage(
      a,
      env,
      `/auth/google/callback?code=authcode&state=${location.searchParams.get('state')}`,
      cookieFrom(start, '__Host-sp_oauth'),
    );
    const columns = (db.prepare("PRAGMA table_info('users')").all() as { name: string }[]).map((c) => c.name);
    expect(columns).toEqual(['sub', 'display_name']);
    const dump = JSON.stringify(db.prepare('SELECT * FROM users').all());
    expect(dump).not.toContain('bo@example.invalid');
  });

  it('rejects a callback whose state does not match the sealed state cookie', async () => {
    const env = testEnv(db);
    const a = app();
    const start = await getPage(a, env, '/auth/google');
    const location = new URL(start.headers.get('location') ?? '');
    mock.setNonce(location.searchParams.get('nonce') ?? '');
    mock.setChallenge(location.searchParams.get('code_challenge') ?? '');
    mock.setClaims({ sub: 'sub-C', name: 'Cy Tester' });
    const res = await getPage(
      a,
      env,
      '/auth/google/callback?code=authcode&state=forged-state',
      cookieFrom(start, '__Host-sp_oauth'),
    );
    expect(res.status).toBe(400);
    expect(cookieFrom(res, SESSION_COOKIE)).toBe('');
    expect(db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 0 });
  });

  it('rejects a callback with no state cookie', async () => {
    const res = await getPage(app(), testEnv(db), '/auth/google/callback?code=authcode&state=anything');
    expect(res.status).toBe(400);
    expect(cookieFrom(res, SESSION_COOKIE)).toBe('');
  });

  it('rejects a callback when the PKCE verifier does not match the challenge (token exchange fails)', async () => {
    const env = testEnv(db);
    const a = app();
    const start = await getPage(a, env, '/auth/google');
    const location = new URL(start.headers.get('location') ?? '');
    mock.setNonce(location.searchParams.get('nonce') ?? '');
    mock.setChallenge('a-different-challenge');
    mock.setClaims({ sub: 'sub-D', name: 'Di Tester' });
    const res = await getPage(
      a,
      env,
      `/auth/google/callback?code=authcode&state=${location.searchParams.get('state')}`,
      cookieFrom(start, '__Host-sp_oauth'),
    );
    expect(res.status).toBe(400);
    expect(cookieFrom(res, SESSION_COOKIE)).toBe('');
  });

  it('does not accept the same state cookie twice (the state is consumed by the first callback)', async () => {
    const env = testEnv(db);
    const a = app();
    const start = await getPage(a, env, '/auth/google');
    const location = new URL(start.headers.get('location') ?? '');
    mock.setNonce(location.searchParams.get('nonce') ?? '');
    mock.setChallenge(location.searchParams.get('code_challenge') ?? '');
    mock.setClaims({ sub: 'sub-E', name: 'Ed Tester' });
    const oauth = cookieFrom(start, '__Host-sp_oauth');
    const url = `/auth/google/callback?code=authcode&state=${location.searchParams.get('state')}`;
    expect((await getPage(a, env, url, oauth)).status).toBe(303);
    // The browser clears the cookie after the first callback; a replay without it fails.
    expect((await getPage(a, env, url)).status).toBe(400);
  });

  it('rotates the session identifier on every login', async () => {
    const env = testEnv(db);
    const a = app();
    const first = decodePayload(decodeURIComponent((await loginAs(a, env, mock, 'sub-F', 'Fi')).split('=')[1] ?? ''));
    const second = decodePayload(decodeURIComponent((await loginAs(a, env, mock, 'sub-F', 'Fi')).split('=')[1] ?? ''));
    expect(first.sid).toBeTypeOf('string');
    expect(second.sid).not.toBe(first.sid);
  });
});

describe('session cookie checks', () => {
  it('accepts a valid session cookie on a protected page', async () => {
    const env = testEnv(db, { APP_ENV: 'production' });
    const a = app();
    const cookie = await loginAs(a, env, mock, 'sub-G', 'Gu');
    const res = await getPage(a, env, '/workspaces', cookie);
    expect(res.status).toBe(200);
  });

  it('rejects a session cookie whose payload was edited', async () => {
    const env = testEnv(db);
    const a = app();
    const cookie = await loginAs(a, env, mock, 'sub-H', 'Ha');
    const value = cookie.split('=')[1] ?? '';
    const [, signature] = value.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'someone-else', sid: 'x', exp: 9_999_999_999 })).toString('base64url');
    const res = await getPage(a, env, '/workspaces', `${SESSION_COOKIE}=${forged}.${signature}`);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/login');
  });

  it('rejects an expired session cookie', async () => {
    const env = testEnv(db);
    const a = app();
    const cookie = await loginAs(a, env, mock, 'sub-I', 'Ia');
    clock.now = new Date(clock.now.getTime() + 8 * 24 * 60 * 60 * 1000);
    const res = await getPage(a, env, '/workspaces', cookie);
    expect(res.headers.get('location')).toBe('/login');
  });

  it('sets the session lifetime from config (7 days)', async () => {
    const env = testEnv(db);
    const a = app();
    const start = await getPage(a, env, '/auth/google');
    const location = new URL(start.headers.get('location') ?? '');
    mock.setNonce(location.searchParams.get('nonce') ?? '');
    mock.setChallenge(location.searchParams.get('code_challenge') ?? '');
    mock.setClaims({ sub: 'sub-J', name: 'Ju' });
    const callback = await getPage(
      a,
      env,
      `/auth/google/callback?code=authcode&state=${location.searchParams.get('state')}`,
      cookieFrom(start, '__Host-sp_oauth'),
    );
    expect(setCookieLines(callback).find((l) => l.startsWith(SESSION_COOKIE))).toMatch(/Max-Age=604800/);
  });

  it('does not authenticate a cookie signed with the wrong secret', async () => {
    const forged = await sealToken({ sub: 'sub-K', sid: 'x', exp: 9_999_999_999 }, 'attacker-secret-attacker-secret-00');
    const res = await getPage(app(), testEnv(db), '/workspaces', `${SESSION_COOKIE}=${forged}`);
    expect(res.headers.get('location')).toBe('/login');
  });
});

describe('development bypass and production', () => {
  it('keeps the development user authenticated when APP_ENV=development, without any cookie', async () => {
    const res = await getPage(app(), testEnv(db, { APP_ENV: 'development' }), '/workspaces');
    expect(res.status).toBe(200);
  });

  it('does not authenticate anyone in production without a valid session', async () => {
    const res = await getPage(app(), testEnv(db, { APP_ENV: 'production' }), '/workspaces');
    expect(res.headers.get('location')).toBe('/login');
  });

  it('shows no developer shortcut on the production login page', async () => {
    const html = await (await getPage(app(), testEnv(db, { APP_ENV: 'production' }), '/login')).text();
    expect(html).not.toContain('Development user');
    expect(html).not.toContain('development-user');
    expect(html).toContain('/auth/google');
  });

  it('ignores DEV_AUTH_AS in production: still redirected to login, no development identity shown', async () => {
    for (const value of ['rep', 'owner', 'invalid']) {
      const res = await getPage(app(), testEnv(db, { APP_ENV: 'production', DEV_AUTH_AS: value }), '/workspaces');
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe('/login');
    }
    const html = await (await getPage(app(), testEnv(db, { APP_ENV: 'production', DEV_AUTH_AS: 'rep' }), '/login')).text();
    expect(html).not.toContain('DEV_AUTH_AS');
    expect(html).not.toContain('Development sales rep');
    expect(html).not.toContain('development-rep');
  });

  it('authenticates as the development rep when DEV_AUTH_AS=rep and shows the rep name', async () => {
    const res = await getPage(app(), testEnv(db, { APP_ENV: 'development', DEV_AUTH_AS: 'rep' }), '/workspaces');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Development sales rep');
  });

  it('fails explicitly (500) on an unknown DEV_AUTH_AS in development', async () => {
    const res = await getPage(app(), testEnv(db, { APP_ENV: 'development', DEV_AUTH_AS: 'root' }), '/workspaces');
    expect(res.status).toBe(500);
  });

  it('fails explicitly when APP_ENV is unknown', async () => {
    const res = await getPage(app(), testEnv(db, { APP_ENV: 'staging' }), '/workspaces');
    expect(res.status).toBe(500);
  });
});

describe('logout and CSRF', () => {
  it('clears the session cookie and redirects to the login page', async () => {
    const env = testEnv(db);
    const a = app();
    const cookie = await loginAs(a, env, mock, 'sub-L', 'Lo');
    const res = await postForm(a, env, '/logout', {}, { cookie });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/login');
    const cleared = setCookieLines(res).find((l) => l.startsWith(`${SESSION_COOKIE}=`));
    expect(cleared).toMatch(/Max-Age=0/);
    expect(cleared).toMatch(/HttpOnly/);
    expect(cleared).toMatch(/Secure/);
  });

  it('rejects logout from another origin (cross-site form post)', async () => {
    const env = testEnv(db);
    const a = app();
    const cookie = await loginAs(a, env, mock, 'sub-M', 'Mo');
    const res = await postForm(a, env, '/logout', {}, { cookie, origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(setCookieLines(res)).toEqual([]);
  });

  it('rejects a state-changing POST that carries no Origin header', async () => {
    const env = testEnv(db);
    const a = app();
    const cookie = await loginAs(a, env, mock, 'sub-N', 'No');
    const res = await postForm(a, env, '/logout', {}, { cookie, origin: null });
    expect(res.status).toBe(403);
  });

  it('is not affected by a same-origin request with a matching Origin header', async () => {
    const env = testEnv(db);
    const res = await postForm(app(), env, '/logout', {}, { origin: ORIGIN });
    expect(res.status).toBe(303);
  });
});
