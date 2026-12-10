import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  TURNSTILE_SITE_KEY,
  TURNSTILE_SECRET_KEY,
  createGoogleKeys,
  createGoogleMock,
  createTestApp,
  createTestDb,
  type GoogleMock,
  getPage,
  loginAs,
  postForm,
  type TestEnv,
  testEnv,
} from './harness';

// Requirements 2 (Owner invites, Rep joins), 11.1 (Turnstile on the invite page), 11.4 (token stored as hash only).

let keys: Awaited<ReturnType<typeof createGoogleKeys>>;
let db: DatabaseSync;
let mock: GoogleMock;
let clock: { now: Date };
let env: TestEnv;

beforeAll(async () => {
  keys = await createGoogleKeys();
});

beforeEach(() => {
  db = createTestDb();
  env = testEnv(db);
  mock = createGoogleMock(keys.privateKey, keys.jwks);
  clock = { now: new Date('2026-12-10T09:00:00+09:00') };
});

afterEach(() => {
  db.close();
});

function app() {
  return createTestApp({ fetch: mock.fetch, now: () => clock.now });
}

async function setupWorkspace(): Promise<{ owner: string; workspaceId: string }> {
  const owner = await loginAs(app(), env, mock, 'inv-owner', 'Owen');
  const res = await postForm(app(), env, '/workspaces', { name: 'Invite Team' }, { cookie: owner });
  return { owner, workspaceId: (res.headers.get('location') ?? '').split('/')[2] ?? '' };
}

async function issueInvite(owner: string, workspaceId: string): Promise<string> {
  const html = await (await postForm(app(), env, `/workspaces/${workspaceId}/invitations`, {}, { cookie: owner })).text();
  return html.match(/\/invite\/([A-Za-z0-9_-]{43})/)?.[1] ?? '';
}

function acceptForm(turnstile: string | null = 'turnstile-ok'): Record<string, string> {
  return turnstile === null ? {} : { 'cf-turnstile-response': turnstile };
}

describe('issuing invitations (Owner)', () => {
  it('stores only a SHA-256 hash of the random token, never the token itself', async () => {
    const { owner, workspaceId } = await setupWorkspace();
    const token = await issueInvite(owner, workspaceId);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const rows = db.prepare('SELECT * FROM invitations').all() as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain(token);
    expect(rows[0]?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0]?.role).toBe('Rep');
  });

  it('gives each invitation a different token and an expiry 7 days ahead (from config)', async () => {
    const { owner, workspaceId } = await setupWorkspace();
    const a = await issueInvite(owner, workspaceId);
    const b = await issueInvite(owner, workspaceId);
    expect(a).not.toBe(b);
    const rows = db.prepare('SELECT created_at, expires_at FROM invitations ORDER BY created_at').all() as {
      created_at: string;
      expires_at: string;
    }[];
    expect(rows[0]?.expires_at).toBe('2026-12-17T09:00:00+09:00');
  });
});

describe('accepting an invitation', () => {
  it('asks the visitor to sign in first, and returns to the invite after login', async () => {
    const { owner, workspaceId } = await setupWorkspace();
    const token = await issueInvite(owner, workspaceId);
    const res = await getPage(app(), env, `/invite/${token}`);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/login?next=${encodeURIComponent(`/invite/${token}`)}`);
  });

  it('shows the Turnstile widget with the site key on the accept page', async () => {
    const { owner, workspaceId } = await setupWorkspace();
    const token = await issueInvite(owner, workspaceId);
    const rep = await loginAs(app(), env, mock, 'inv-rep', 'Rita');
    const html = await (await getPage(app(), env, `/invite/${token}`, rep)).text();
    expect(html).toContain('cf-turnstile');
    expect(html).toContain(`data-sitekey="${TURNSTILE_SITE_KEY}"`);
    expect(html).toContain('https://challenges.cloudflare.com/turnstile/v0/api.js');
  });

  it('adds a Rep membership, marks the invitation used, and redirects to the workspace', async () => {
    const { owner, workspaceId } = await setupWorkspace();
    const token = await issueInvite(owner, workspaceId);
    const rep = await loginAs(app(), env, mock, 'inv-rep-ok', 'Rita');
    const res = await postForm(app(), env, `/invite/${token}/accept`, acceptForm(), { cookie: rep });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/workspaces/${workspaceId}`);
    expect(db.prepare("SELECT role FROM memberships WHERE user_sub = 'inv-rep-ok' AND left_at IS NULL").get()).toEqual({
      role: 'Rep',
    });
    const used = db.prepare('SELECT used_by, used_at FROM invitations').get() as { used_by: string; used_at: string };
    expect(used.used_by).toBe('inv-rep-ok');
    expect(used.used_at).toMatch(/\+09:00$/);
  });

  it('verifies the Turnstile token with the secret key before accepting', async () => {
    const { owner, workspaceId } = await setupWorkspace();
    const token = await issueInvite(owner, workspaceId);
    const rep = await loginAs(app(), env, mock, 'inv-rep-ts', 'Rita');
    await postForm(app(), env, `/invite/${token}/accept`, acceptForm('cf-token-123'), { cookie: rep });
    const verify = mock.calls.find((c) => c.url.endsWith('/siteverify'));
    expect(verify?.method).toBe('POST');
    expect(verify?.body).toContain(TURNSTILE_SECRET_KEY);
    expect(verify?.body).toContain('cf-token-123');
  });

  it('rejects the accept when Turnstile fails, and does not use up the invitation', async () => {
    const { owner, workspaceId } = await setupWorkspace();
    const token = await issueInvite(owner, workspaceId);
    mock.setTurnstileSuccess(false);
    const rep = await loginAs(app(), env, mock, 'inv-rep-bot', 'Bot');
    const res = await postForm(app(), env, `/invite/${token}/accept`, acceptForm('bad'), { cookie: rep });
    expect(res.status).toBe(403);
    expect(db.prepare("SELECT COUNT(*) AS n FROM memberships WHERE user_sub = 'inv-rep-bot'").get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT used_at FROM invitations').get()).toEqual({ used_at: null });
  });

  it('rejects the accept when the Turnstile field is missing', async () => {
    const { owner, workspaceId } = await setupWorkspace();
    const token = await issueInvite(owner, workspaceId);
    const rep = await loginAs(app(), env, mock, 'inv-rep-none', 'None');
    const res = await postForm(app(), env, `/invite/${token}/accept`, acceptForm(null), { cookie: rep });
    expect(res.status).toBe(403);
    expect(mock.calls.some((c) => c.url.endsWith('/siteverify'))).toBe(false);
  });

  it('fails explicitly when the Turnstile secret is not configured (no bypass)', async () => {
    const { owner, workspaceId } = await setupWorkspace();
    const token = await issueInvite(owner, workspaceId);
    const rep = await loginAs(app(), env, mock, 'inv-rep-nosecret', 'Nosecret');
    const noSecret = testEnv(db, { TURNSTILE_SECRET_KEY: '' });
    const res = await postForm(app(), noSecret, `/invite/${token}/accept`, acceptForm(), { cookie: rep });
    expect(res.status).toBe(500);
    expect(db.prepare('SELECT used_at FROM invitations').get()).toEqual({ used_at: null });
  });

  it('rejects a second use of the same invitation', async () => {
    const { owner, workspaceId } = await setupWorkspace();
    const token = await issueInvite(owner, workspaceId);
    const first = await loginAs(app(), env, mock, 'inv-first', 'First');
    expect((await postForm(app(), env, `/invite/${token}/accept`, acceptForm(), { cookie: first })).status).toBe(303);
    const second = await loginAs(app(), env, mock, 'inv-second', 'Second');
    expect((await getPage(app(), env, `/invite/${token}`, second)).status).toBe(404);
    expect((await postForm(app(), env, `/invite/${token}/accept`, acceptForm(), { cookie: second })).status).toBe(404);
    expect(db.prepare("SELECT COUNT(*) AS n FROM memberships WHERE user_sub = 'inv-second'").get()).toEqual({ n: 0 });
  });

  it('rejects an expired invitation', async () => {
    const { owner, workspaceId } = await setupWorkspace();
    const token = await issueInvite(owner, workspaceId);
    clock.now = new Date('2026-12-18T09:00:00+09:00');
    const rep = await loginAs(app(), env, mock, 'inv-late', 'Late');
    expect((await postForm(app(), env, `/invite/${token}/accept`, acceptForm(), { cookie: rep })).status).toBe(404);
    expect(db.prepare("SELECT COUNT(*) AS n FROM memberships WHERE user_sub = 'inv-late'").get()).toEqual({ n: 0 });
  });

  it('rejects an invalid or made-up token', async () => {
    await setupWorkspace();
    const rep = await loginAs(app(), env, mock, 'inv-guess', 'Guess');
    const fake = 'A'.repeat(43);
    expect((await getPage(app(), env, `/invite/${fake}`, rep)).status).toBe(404);
    expect((await postForm(app(), env, `/invite/${fake}/accept`, acceptForm(), { cookie: rep })).status).toBe(404);
  });

  it('does not use up the invitation when the visitor is already a member', async () => {
    const { owner, workspaceId } = await setupWorkspace();
    const token = await issueInvite(owner, workspaceId);
    const res = await postForm(app(), env, `/invite/${token}/accept`, acceptForm(), { cookie: owner });
    expect(res.status).toBe(409);
    expect(db.prepare('SELECT used_at FROM invitations').get()).toEqual({ used_at: null });
  });

  it('rejects a cross-site accept form post', async () => {
    const { owner, workspaceId } = await setupWorkspace();
    const token = await issueInvite(owner, workspaceId);
    const rep = await loginAs(app(), env, mock, 'inv-csrf', 'Csrf');
    const res = await postForm(app(), env, `/invite/${token}/accept`, acceptForm(), {
      cookie: rep,
      origin: 'https://evil.example',
    });
    expect(res.status).toBe(403);
    expect(db.prepare('SELECT used_at FROM invitations').get()).toEqual({ used_at: null });
  });
});
