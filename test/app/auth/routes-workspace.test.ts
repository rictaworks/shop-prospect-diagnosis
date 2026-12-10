import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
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

// Requirements 2 (Owner and Rep roles, workspace isolation), 11.1, 11.4.
// Every workspace-scoped route checks membership; Rep admin actions return 403.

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

async function createWorkspace(cookie: string, name: string): Promise<string> {
  const res = await postForm(app(), env, '/workspaces', { name }, { cookie });
  expect(res.status).toBe(303);
  return res.headers.get('location')?.split('/')[2] ?? '';
}

async function inviteToken(cookie: string, workspaceId: string): Promise<string> {
  const res = await postForm(app(), env, `/workspaces/${workspaceId}/invitations`, {}, { cookie });
  expect(res.status).toBe(200);
  const html = await res.text();
  const match = html.match(/\/invite\/([A-Za-z0-9_-]{43})/);
  expect(match).not.toBeNull();
  return match?.[1] ?? '';
}

async function joinAsRep(cookie: string, token: string): Promise<void> {
  const res = await postForm(
    app(),
    env,
    `/invite/${token}/accept`,
    { 'cf-turnstile-response': 'turnstile-ok' },
    { cookie },
  );
  expect(res.status).toBe(303);
}

describe('creating and listing workspaces', () => {
  it('creates a workspace with the creator as Owner and redirects to it', async () => {
    const cookie = await loginAs(app(), env, mock, 'owner-1', 'Owen');
    const res = await postForm(app(), env, '/workspaces', { name: 'Shop Team A' }, { cookie });
    expect(res.status).toBe(303);
    const location = res.headers.get('location') ?? '';
    expect(location).toMatch(/^\/workspaces\/[0-9a-f-]{36}$/);
    const role = db.prepare("SELECT role FROM memberships WHERE user_sub = 'owner-1' AND left_at IS NULL").get();
    expect(role).toEqual({ role: 'Owner' });
  });

  it('rejects an empty or over-long workspace name', async () => {
    const cookie = await loginAs(app(), env, mock, 'owner-2', 'Owen');
    expect((await postForm(app(), env, '/workspaces', { name: '   ' }, { cookie })).status).toBe(400);
    expect((await postForm(app(), env, '/workspaces', { name: 'x'.repeat(200) }, { cookie })).status).toBe(400);
    expect(db.prepare('SELECT COUNT(*) AS n FROM workspaces').get()).toEqual({ n: 0 });
  });

  it('lists every workspace a user belongs to, and only those', async () => {
    const owner = await loginAs(app(), env, mock, 'multi-1', 'Multi');
    await createWorkspace(owner, 'First Team');
    await createWorkspace(owner, 'Second Team');
    const other = await loginAs(app(), env, mock, 'stranger-1', 'Stranger');
    await createWorkspace(other, 'Not Yours');

    const html = await (await getPage(app(), env, '/workspaces', owner)).text();
    expect(html).toContain('First Team');
    expect(html).toContain('Second Team');
    expect(html).not.toContain('Not Yours');
  });
});

describe('workspace isolation', () => {
  it('does not show a workspace or its members to a user outside it (404, no existence leak)', async () => {
    const owner = await loginAs(app(), env, mock, 'iso-owner', 'Owen');
    const id = await createWorkspace(owner, 'Private Team');
    const outsider = await loginAs(app(), env, mock, 'iso-outsider', 'Outside');

    expect((await getPage(app(), env, `/workspaces/${id}`, outsider)).status).toBe(404);
    expect((await getPage(app(), env, `/workspaces/${id}/members`, outsider)).status).toBe(404);
    expect((await postForm(app(), env, `/workspaces/${id}/invitations`, {}, { cookie: outsider })).status).toBe(404);
  });

  it('lets a user who is a member of two workspaces see each one separately', async () => {
    const owner1 = await loginAs(app(), env, mock, 'split-1', 'One');
    const owner2 = await loginAs(app(), env, mock, 'split-2', 'Two');
    const id1 = await createWorkspace(owner1, 'Alpha');
    const id2 = await createWorkspace(owner2, 'Beta');
    const token = await inviteToken(owner2, id2);
    const shared = await loginAs(app(), env, mock, 'split-shared', 'Shared');
    await createWorkspace(shared, 'Shared Home');
    await joinAsRep(shared, token);

    expect((await getPage(app(), env, `/workspaces/${id2}`, shared)).status).toBe(200);
    expect((await getPage(app(), env, `/workspaces/${id1}`, shared)).status).toBe(404);
  });
});

describe('roles', () => {
  it('shows the member list to a Rep but no admin controls', async () => {
    const owner = await loginAs(app(), env, mock, 'role-owner', 'Owen');
    const id = await createWorkspace(owner, 'Role Team');
    const rep = await loginAs(app(), env, mock, 'role-rep', 'Rita');
    await joinAsRep(rep, await inviteToken(owner, id));

    const res = await getPage(app(), env, `/workspaces/${id}/members`, rep);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Rita');
    expect(html).not.toContain('/invitations');
    expect(html).not.toContain('/remove');
  });

  it('returns 403 when a Rep tries to create an invitation', async () => {
    const owner = await loginAs(app(), env, mock, 'rep403-owner', 'Owen');
    const id = await createWorkspace(owner, 'Rep Limits');
    const rep = await loginAs(app(), env, mock, 'rep403-rep', 'Rita');
    await joinAsRep(rep, await inviteToken(owner, id));

    const res = await postForm(app(), env, `/workspaces/${id}/invitations`, {}, { cookie: rep });
    expect(res.status).toBe(403);
    // Only the invitation the Owner issued for the Rep exists; the refused request created none.
    const count = db.prepare('SELECT COUNT(*) AS n FROM invitations WHERE workspace_id = ?').get(id);
    expect(count).toEqual({ n: 1 });
  });

  it('returns 403 when a Rep tries to remove a member', async () => {
    const owner = await loginAs(app(), env, mock, 'rm-owner', 'Owen');
    const id = await createWorkspace(owner, 'Removal Limits');
    const rep = await loginAs(app(), env, mock, 'rm-rep', 'Rita');
    await joinAsRep(rep, await inviteToken(owner, id));
    const other = await loginAs(app(), env, mock, 'rm-other', 'Otto');
    await joinAsRep(other, await inviteToken(owner, id));

    const res = await postForm(app(), env, `/workspaces/${id}/members/rm-other/remove`, {}, { cookie: rep });
    expect(res.status).toBe(403);
    const left = db.prepare("SELECT left_at FROM memberships WHERE user_sub = 'rm-other'").get() as { left_at: unknown };
    expect(left.left_at).toBeNull();
  });
});

describe('owner member management', () => {
  it('records left_at when the Owner removes a Rep, and the removed Rep loses access', async () => {
    const owner = await loginAs(app(), env, mock, 'rem-owner', 'Owen');
    const id = await createWorkspace(owner, 'Remove Team');
    const rep = await loginAs(app(), env, mock, 'rem-rep', 'Rita');
    await joinAsRep(rep, await inviteToken(owner, id));
    expect((await getPage(app(), env, `/workspaces/${id}`, rep)).status).toBe(200);

    const res = await postForm(app(), env, `/workspaces/${id}/members/rem-rep/remove`, {}, { cookie: owner });
    expect(res.status).toBe(303);
    const row = db
      .prepare("SELECT left_at FROM memberships WHERE user_sub = 'rem-rep' AND workspace_id = ?")
      .get(id) as { left_at: string | null };
    expect(row.left_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/);
    expect((await getPage(app(), env, `/workspaces/${id}`, rep)).status).toBe(404);
  });

  it('does not let the Owner remove another Owner', async () => {
    const owner = await loginAs(app(), env, mock, 'keep-owner', 'Owen');
    const id = await createWorkspace(owner, 'Keep Owner');
    const res = await postForm(app(), env, `/workspaces/${id}/members/keep-owner/remove`, {}, { cookie: owner });
    expect(res.status).toBe(409);
    const row = db.prepare("SELECT left_at FROM memberships WHERE user_sub = 'keep-owner'").get() as { left_at: unknown };
    expect(row.left_at).toBeNull();
  });
});

describe('CSRF on state-changing workspace requests', () => {
  it('rejects workspace creation from another origin', async () => {
    const cookie = await loginAs(app(), env, mock, 'csrf-1', 'Csrf');
    const res = await postForm(app(), env, '/workspaces', { name: 'Forged' }, { cookie, origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(db.prepare('SELECT COUNT(*) AS n FROM workspaces').get()).toEqual({ n: 0 });
  });
});
