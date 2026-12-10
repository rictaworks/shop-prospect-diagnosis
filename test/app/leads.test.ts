import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import en from '../../src/app/i18n/en.json';
import { AXES, INDUSTRIES, LEAD_STATES } from '../../src/core/types';
import { createSessionToken } from '../../src/app/auth/session';
import { SESSION_COOKIE, SESSION_SECRET, ORIGIN, createTestApp, createTestDb, testEnv, type TestEnv } from './auth/harness';
import { LEADS_CONFIG, createLeadRoutes } from '../../src/app/routes/leads';
import type { AppEnvironment } from '../../src/app/env';
import { findHardcodedStrings, listFiles, scan } from '../conventions/scanner';

// Requirements 2 (roles and workspace isolation), 4.2 (F1 stop ledger and duplicate lock),
// 6.2 (30-day registration lock), 11.4 (no personal data fields), 11.5 (Leads screen).
// The tests seed rows directly and sign in with a session cookie signed by the test secret.

const ROOT = resolve(__dirname, '../..');
const NOW = new Date('2026-12-10T09:00:00+09:00');
const OWNER = 'owner-sub';
const REP_A = 'rep-a-sub';
const REP_B = 'rep-b-sub';
const OUTSIDER = 'outsider-sub';
const W1 = 'ws-1';
const W2 = 'ws-2';
const W_EMPTY = 'ws-empty';
const LIST_PATH = `/workspaces/${W1}/leads`;
const NEW_PATH = `/workspaces/${W1}/leads/new`;

let db: DatabaseSync;
let env: TestEnv;
let counter: number;

beforeEach(() => {
  db = createTestDb();
  env = testEnv(db);
  counter = 0;
  const users: [string, string][] = [
    [OWNER, 'Owner Person'],
    [REP_A, 'Rep A Person'],
    [REP_B, 'Rep B Person'],
    [OUTSIDER, 'Outsider Person'],
  ];
  for (const [sub, name] of users) db.prepare('INSERT INTO users (sub, display_name) VALUES (?, ?)').run(sub, name);
  for (const id of [W1, W2, W_EMPTY]) {
    db.prepare('INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)').run(id, `Workspace ${id}`, NOW_JST);
  }
  membership(W1, OWNER, 'Owner');
  membership(W1, REP_A, 'Rep');
  membership(W1, REP_B, 'Rep');
  membership(W2, OUTSIDER, 'Owner');
  membership(W_EMPTY, OWNER, 'Owner');
});

afterEach(() => {
  db.close();
});

const NOW_JST = '2026-12-10T09:00:00+09:00';

function membership(workspaceId: string, sub: string, role: 'Owner' | 'Rep'): void {
  counter += 1;
  db.prepare(
    'INSERT INTO memberships (id, workspace_id, user_sub, role, joined_at) VALUES (?, ?, ?, ?, ?)',
  ).run(`m-${counter}`, workspaceId, sub, role, NOW_JST);
}

function app(): Hono<AppEnvironment> {
  const built = createTestApp({ fetch: (() => Promise.reject(new Error('unexpected fetch'))) as never, now: () => NOW });
  built.route('/', createLeadRoutes({ fetch: (() => Promise.reject(new Error('unexpected fetch'))) as never, now: () => NOW }));
  return built;
}

async function cookieFor(sub: string): Promise<string> {
  const token = await createSessionToken(sub, SESSION_SECRET, Math.floor(NOW.getTime() / 1000));
  return `${SESSION_COOKIE}=${token}`;
}

interface SeedLead {
  workspaceId?: string;
  storeUrl: string;
  repSub?: string;
  state?: string;
  lockUntil?: string | null;
  nextDueOn?: string | null;
  dormantCount?: number;
  tradeName?: string;
  industry?: string;
  municipality?: string;
  primaryAxis?: string | null;
}

function seedLead(seed: SeedLead): string {
  counter += 1;
  const id = `lead-${counter}`;
  db.prepare('INSERT OR IGNORE INTO stores (normalized_url) VALUES (?)').run(seed.storeUrl);
  db.prepare(
    'INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES (?, ?, ?, ?, ?)',
  ).run(
    seed.workspaceId ?? W1,
    seed.storeUrl,
    seed.tradeName ?? 'Store',
    seed.industry ?? 'restaurant',
    seed.municipality ?? 'Setagaya',
  );
  db.prepare(
    `INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, lock_until, next_due_on, dormant_count, optout_token_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    seed.workspaceId ?? W1,
    seed.storeUrl,
    seed.repSub ?? REP_A,
    seed.state ?? 'Candidate',
    seed.lockUntil ?? null,
    seed.nextDueOn ?? null,
    seed.dormantCount ?? 0,
    `hash-${id}`,
  );
  if (seed.primaryAxis !== undefined && seed.primaryAxis !== null) {
    const severities = JSON.stringify({ axes: { [seed.primaryAxis]: { severity: 'high' } } });
    db.prepare(
      `INSERT INTO diagnoses (id, lead_id, axis_severities, primary_axis, fit, valid_until, created_at)
       VALUES (?, ?, ?, ?, 'fit', '2027-01-09', ?)`,
    ).run(`diag-${id}`, id, severities, seed.primaryAxis, NOW_JST);
  }
  return id;
}

function leadCount(workspaceId: string, storeUrl: string): number {
  const row = db
    .prepare('SELECT COUNT(*) AS n FROM leads WHERE workspace_id = ? AND store_url = ?')
    .get(workspaceId, storeUrl) as { n: number };
  return row.n;
}

async function get(path: string, sub: string | null): Promise<Response> {
  const headers: Record<string, string> = sub === null ? {} : { cookie: await cookieFor(sub) };
  return app().request(path, { headers }, env);
}

async function post(path: string, sub: string, form: Record<string, string>, origin = ORIGIN): Promise<Response> {
  return app().request(
    path,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin,
        cookie: await cookieFor(sub),
      },
      body: new URLSearchParams(form).toString(),
    },
    env,
  );
}

const VALID_FORM = {
  ownSiteUrl: '',
  mapsUrl: 'https://www.google.com/maps/place/Cafe+Hinata',
  tradeName: 'Cafe Hinata',
  industry: 'restaurant',
  municipality: 'Setagaya',
};

describe('lead list: roles and workspace isolation (requirements 2, 11.5)', () => {
  it('a non-member gets 404 and no lead content', async () => {
    seedLead({ storeUrl: 'shop-a.jp', tradeName: 'Visible Store' });
    const res = await get(LIST_PATH, OUTSIDER);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('Visible Store');
  });

  it('a signed-out visitor is redirected to sign-in', async () => {
    const res = await get(LIST_PATH, null);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/login');
  });

  it('a Rep sees only the leads assigned to them', async () => {
    seedLead({ storeUrl: 'mine.jp', repSub: REP_A, tradeName: 'Mine Store' });
    seedLead({ storeUrl: 'theirs.jp', repSub: REP_B, tradeName: 'Other Rep Store' });
    const html = await (await get(LIST_PATH, REP_A)).text();
    expect(html).toContain('Mine Store');
    expect(html).not.toContain('Other Rep Store');
  });

  it('an Owner sees every lead in the workspace', async () => {
    seedLead({ storeUrl: 'mine.jp', repSub: REP_A, tradeName: 'Mine Store' });
    seedLead({ storeUrl: 'theirs.jp', repSub: REP_B, tradeName: 'Other Rep Store' });
    const html = await (await get(LIST_PATH, OWNER)).text();
    expect(html).toContain('Mine Store');
    expect(html).toContain('Other Rep Store');
  });

  it('links each row to the lead detail page of that lead (issue 16)', async () => {
    const leadId = seedLead({ storeUrl: 'linked.jp', repSub: REP_A, tradeName: 'Linked Store' });
    const html = await (await get(LIST_PATH, REP_A)).text();
    expect(html).toMatch(new RegExp(`<a[^>]*href="${LIST_PATH}/${leadId}"[^>]*>\\s*Linked Store`));
  });

  it('leads of another workspace are never shown', async () => {
    seedLead({ storeUrl: 'elsewhere.jp', workspaceId: W2, repSub: OUTSIDER, tradeName: 'Elsewhere Store' });
    const html = await (await get(LIST_PATH, OWNER)).text();
    expect(html).not.toContain('Elsewhere Store');
  });

  it('shows the empty state when the workspace has no leads', async () => {
    const res = await get(`/workspaces/${W_EMPTY}/leads`, OWNER);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(en['leads.empty.title']);
  });

  it('escapes store names rendered from user input', async () => {
    seedLead({ storeUrl: 'xss.jp', tradeName: '<img src=x onerror=alert(1)>' });
    const html = await (await get(LIST_PATH, OWNER)).text();
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x');
  });

  it('shows the register button to a Rep only', async () => {
    const repHtml = await (await get(LIST_PATH, REP_A)).text();
    const ownerHtml = await (await get(LIST_PATH, OWNER)).text();
    expect(repHtml).toContain(`href="${NEW_PATH}"`);
    expect(ownerHtml).not.toContain(`href="${NEW_PATH}"`);
  });

  it('renders no inline style attributes (CSP blocks them)', async () => {
    seedLead({ storeUrl: 'a.jp' });
    const html = await (await get(LIST_PATH, OWNER)).text();
    expect(html).not.toMatch(/\sstyle=/);
  });
});

describe('sidebar Leads link points at the current workspace', () => {
  it('the list, the registration form and the workspace pages link to /workspaces/:id/leads', async () => {
    for (const path of [LIST_PATH, NEW_PATH, `/workspaces/${W1}`, `/workspaces/${W1}/members`]) {
      const html = await (await get(path, path === NEW_PATH ? REP_A : OWNER)).text();
      expect(html, path).toContain(`href="${LIST_PATH}"`);
      expect(html, path).not.toContain('href="/leads"');
    }
  });

  it('pages outside a workspace send the Leads link to the workspace chooser, not a dead URL', async () => {
    const html = await (await get('/workspaces', OWNER)).text();
    expect(html).not.toContain('href="/leads"');
  });
});

describe('lead list: filters (state, primary issue, due, store name)', () => {
  beforeEach(() => {
    seedLead({ storeUrl: 'ready.jp', state: 'Ready', tradeName: 'Ready Store', primaryAxis: 'action', nextDueOn: '2026-12-09' });
    seedLead({ storeUrl: 'contacted.jp', state: 'Contacted', tradeName: 'Contacted Store', primaryAxis: 'discovery', nextDueOn: '2026-12-10' });
    seedLead({ storeUrl: 'replied.jp', state: 'Replied', tradeName: 'Cafe Replied', primaryAxis: 'repeat', nextDueOn: '2026-12-15' });
    seedLead({ storeUrl: 'later.jp', state: 'Candidate', tradeName: 'Later Store', nextDueOn: '2027-01-30' });
  });

  it('filters by state', async () => {
    const html = await (await get(`${LIST_PATH}?state=Ready`, OWNER)).text();
    expect(html).toContain('Ready Store');
    expect(html).not.toContain('Contacted Store');
  });

  it('filters by primary issue, using the stored axis name for return', async () => {
    const action = await (await get(`${LIST_PATH}?axis=action`, OWNER)).text();
    expect(action).toContain('Ready Store');
    expect(action).not.toContain('Contacted Store');
    const ret = await (await get(`${LIST_PATH}?axis=return`, OWNER)).text();
    expect(ret).toContain('Cafe Replied');
    expect(ret).not.toContain('Ready Store');
  });

  it('filters overdue, today and next seven days (JST calendar days)', async () => {
    const overdue = await (await get(`${LIST_PATH}?due=overdue`, OWNER)).text();
    expect(overdue).toContain('Ready Store');
    expect(overdue).not.toContain('Contacted Store');

    const today = await (await get(`${LIST_PATH}?due=today`, OWNER)).text();
    expect(today).toContain('Contacted Store');
    expect(today).not.toContain('Ready Store');

    const next7 = await (await get(`${LIST_PATH}?due=next7`, OWNER)).text();
    expect(next7).toContain('Cafe Replied');
    expect(next7).not.toContain('Later Store');
    expect(next7).not.toContain('Ready Store');
  });

  it('searches store names case-insensitively and treats % as a literal character', async () => {
    const found = await (await get(`${LIST_PATH}?q=cafe`, OWNER)).text();
    expect(found).toContain('Cafe Replied');
    expect(found).not.toContain('Ready Store');

    const literal = await (await get(`${LIST_PATH}?q=${encodeURIComponent('100%')}`, OWNER)).text();
    expect(literal).not.toContain('Ready Store');
  });

  it('refuses an unknown filter value with 400 instead of ignoring it', async () => {
    expect((await get(`${LIST_PATH}?state=NoSuchState`, OWNER)).status).toBe(400);
    expect((await get(`${LIST_PATH}?due=someday`, OWNER)).status).toBe(400);
    expect((await get(`${LIST_PATH}?axis=price`, OWNER)).status).toBe(400);
  });
});

describe('registration form (requirements 2, 4.2, 11.4)', () => {
  it('a Rep sees the form with store URL, name, industry and municipality fields only', async () => {
    const res = await get(NEW_PATH, REP_A);
    expect(res.status).toBe(200);
    const html = await res.text();
    for (const name of ['ownSiteUrl', 'mapsUrl', 'tradeName', 'industry', 'municipality']) {
      expect(html).toContain(`name="${name}"`);
    }
    for (const forbidden of ['phone', 'email', 'contactName', 'ownerName']) {
      expect(html).not.toContain(`name="${forbidden}"`);
    }
  });

  it('an Owner cannot open the registration form (403)', async () => {
    expect((await get(NEW_PATH, OWNER)).status).toBe(403);
  });

  it('a non-member gets 404', async () => {
    expect((await get(NEW_PATH, OUTSIDER)).status).toBe(404);
  });
});

describe('registration: refusals and rules (requirements 4.2, 6.2, 6.3)', () => {
  it('rejects a cross-site POST and writes nothing', async () => {
    const res = await post(LIST_PATH.replace('/leads', '/leads/new'), REP_A, VALID_FORM, 'https://evil.example');
    expect(res.status).toBe(403);
    expect(leadCount(W1, 'google.com/maps/place/Cafe+Hinata')).toBe(0);
  });

  it('rejects a POST without an Origin header', async () => {
    const res = await app().request(
      NEW_PATH,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: await cookieFor(REP_A) },
        body: new URLSearchParams(VALID_FORM).toString(),
      },
      env,
    );
    expect(res.status).toBe(403);
  });

  it('an Owner POST is refused with 403 and writes nothing', async () => {
    const res = await post(NEW_PATH, OWNER, VALID_FORM);
    expect(res.status).toBe(403);
    expect(leadCount(W1, 'google.com/maps/place/Cafe+Hinata')).toBe(0);
  });

  it('a non-member POST gets 404', async () => {
    expect((await post(NEW_PATH, OUTSIDER, VALID_FORM)).status).toBe(404);
  });

  it('requires a store URL', async () => {
    const res = await post(NEW_PATH, REP_A, { ...VALID_FORM, mapsUrl: '' });
    expect(res.status).toBe(400);
  });

  it('refuses an invalid own-site URL even when a Maps URL is present (no silent fallback)', async () => {
    const res = await post(NEW_PATH, REP_A, { ...VALID_FORM, ownSiteUrl: 'ftp://shop.example.jp' });
    expect(res.status).toBe(400);
    expect(leadCount(W1, 'google.com/maps/place/Cafe+Hinata')).toBe(0);
  });

  it('requires a store name, a known industry and a municipality', async () => {
    expect((await post(NEW_PATH, REP_A, { ...VALID_FORM, tradeName: '  ' })).status).toBe(400);
    expect((await post(NEW_PATH, REP_A, { ...VALID_FORM, industry: 'bakery' })).status).toBe(400);
    expect((await post(NEW_PATH, REP_A, { ...VALID_FORM, municipality: '' })).status).toBe(400);
  });

  it('refuses a store on this workspace stop ledger and shows the reason', async () => {
    db.prepare("INSERT INTO stores (normalized_url, trade_name, industry, municipality) VALUES ('shop-a.jp', 'S', 'restaurant', 'X')").run();
    db.prepare(
      "INSERT INTO opt_outs (workspace_id, store_url, source, created_at) VALUES (?, 'shop-a.jp', 'opt_out_page', ?)",
    ).run(W1, NOW_JST);
    const res = await post(NEW_PATH, REP_A, { ...VALID_FORM, ownSiteUrl: 'https://www.shop-a.jp/' });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain(en['leads.error.stopped']);
    expect(leadCount(W1, 'shop-a.jp')).toBe(0);
  });

  it('a stop entry in another workspace does not block registration here', async () => {
    db.prepare("INSERT INTO stores (normalized_url, trade_name, industry, municipality) VALUES ('shop-b.jp', 'S', 'restaurant', 'X')").run();
    db.prepare(
      "INSERT INTO opt_outs (workspace_id, store_url, source, created_at) VALUES (?, 'shop-b.jp', 'opt_out_page', ?)",
    ).run(W2, NOW_JST);
    const res = await post(NEW_PATH, REP_A, { ...VALID_FORM, ownSiteUrl: 'https://shop-b.jp' });
    expect(res.status).toBe(303);
  });

  it('refuses a store another rep holds under an active lock, with the duplicate reason', async () => {
    seedLead({ storeUrl: 'shop-c.jp', repSub: REP_B, state: 'Candidate', lockUntil: '2027-01-01' });
    const res = await post(NEW_PATH, REP_A, { ...VALID_FORM, ownSiteUrl: 'shop-c.jp' });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain(en['leads.error.duplicate']);
    expect(leadCount(W1, 'shop-c.jp')).toBe(1);
  });

  it('also refuses when the same rep already holds an active lock on the store', async () => {
    seedLead({ storeUrl: 'shop-d.jp', repSub: REP_A, state: 'Candidate', lockUntil: '2027-01-01' });
    const res = await post(NEW_PATH, REP_A, { ...VALID_FORM, ownSiteUrl: 'shop-d.jp' });
    expect(res.status).toBe(409);
    expect(leadCount(W1, 'shop-d.jp')).toBe(1);
  });

  it('a contacted lead keeps the lock even after its lock date has passed', async () => {
    seedLead({ storeUrl: 'shop-e.jp', repSub: REP_B, state: 'Contacted', lockUntil: '2026-12-01' });
    const res = await post(NEW_PATH, REP_A, { ...VALID_FORM, ownSiteUrl: 'shop-e.jp' });
    expect(res.status).toBe(409);
  });

  it('an expired pre-contact lock does not block registration', async () => {
    seedLead({ storeUrl: 'shop-f.jp', repSub: REP_B, state: 'Candidate', lockUntil: '2026-12-09' });
    const res = await post(NEW_PATH, REP_A, { ...VALID_FORM, ownSiteUrl: 'shop-f.jp' });
    expect(res.status).toBe(303);
  });

  it('a lost lead releases the lock', async () => {
    seedLead({ storeUrl: 'shop-g.jp', repSub: REP_B, state: 'Lost', lockUntil: '2027-01-01' });
    const res = await post(NEW_PATH, REP_A, { ...VALID_FORM, ownSiteUrl: 'shop-g.jp' });
    expect(res.status).toBe(303);
  });
});

describe('registration: success (requirements 4.2, 6.2, 10 normalization)', () => {
  it('creates a Candidate lead with a 30-day lock counted from today (JST)', async () => {
    const res = await post(NEW_PATH, REP_A, VALID_FORM);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${LIST_PATH}?registered=1`);
    const row = db
      .prepare("SELECT state, rep_sub, lock_until, store_url FROM leads WHERE workspace_id = ? AND store_url = ?")
      .get(W1, 'google.com/maps/place/Cafe+Hinata') as { state: string; rep_sub: string; lock_until: string; store_url: string };
    expect(row.state).toBe('Candidate');
    expect(row.rep_sub).toBe(REP_A);
    // 2026-12-10 is day 0 of the lock; a 30-day lock is in force through day 29 (2027-01-08).
    expect(row.lock_until).toBe('2027-01-08');
  });

  it('normalizes the own-site URL and prefers it over the Maps URL', async () => {
    const res = await post(NEW_PATH, REP_A, {
      ...VALID_FORM,
      ownSiteUrl: 'https://WWW.Shop-Example.jp/menu/?utm=1#top',
    });
    expect(res.status).toBe(303);
    expect(leadCount(W1, 'shop-example.jp/menu')).toBe(1);
  });

  it('stores only the store identity fields, with no personal data columns', async () => {
    await post(NEW_PATH, REP_A, VALID_FORM);
    const profile = db
      .prepare('SELECT trade_name, industry, municipality FROM workspace_store_profiles WHERE workspace_id = ? AND store_url = ?')
      .get(W1, 'google.com/maps/place/Cafe+Hinata') as { trade_name: string; industry: string; municipality: string };
    expect(profile).toEqual({ trade_name: 'Cafe Hinata', industry: 'restaurant', municipality: 'Setagaya' });
  });

  // Issue #53: a registration in workspace B never changes the details that workspace A registered for the same URL.
  it('registering the same store in another workspace keeps the first workspace details', async () => {
    await post(NEW_PATH, REP_A, VALID_FORM);
    db.prepare("INSERT INTO workspaces (id, name, created_at) VALUES ('ws-b-reg', 'Reg B', ?)").run(NOW_JST);
    db.prepare("INSERT INTO memberships (id, workspace_id, user_sub, role, joined_at) VALUES ('m-b-reg', 'ws-b-reg', ?, 'Rep', ?)").run(REP_B, NOW_JST);
    const res = await post(`/workspaces/ws-b-reg/leads/new`, REP_B, { ...VALID_FORM, tradeName: 'Other Cafe', municipality: 'Shibuya' });
    expect(res.status).toBe(303);
    const rows = db
      .prepare('SELECT workspace_id, trade_name, municipality FROM workspace_store_profiles WHERE store_url = ? ORDER BY workspace_id')
      .all('google.com/maps/place/Cafe+Hinata') as { workspace_id: string; trade_name: string; municipality: string }[];
    expect(rows).toEqual([
      { workspace_id: W1, trade_name: 'Cafe Hinata', municipality: 'Setagaya' },
      { workspace_id: 'ws-b-reg', trade_name: 'Other Cafe', municipality: 'Shibuya' },
    ]);
  });

  it('two simultaneous registrations of the same store create one lead', async () => {
    const [first, second] = await Promise.all([
      post(NEW_PATH, REP_A, VALID_FORM),
      post(NEW_PATH, REP_B, VALID_FORM),
    ]);
    expect([first.status, second.status].sort()).toEqual([303, 409]);
    expect(leadCount(W1, 'google.com/maps/place/Cafe+Hinata')).toBe(1);
  });

  it('the registered lead appears in the Rep list with the store name', async () => {
    await post(NEW_PATH, REP_A, VALID_FORM);
    const html = await (await get(LIST_PATH, REP_A)).text();
    expect(html).toContain('Cafe Hinata');
    expect(html).toContain(en['leads.state.Candidate']);
  });
});

// Issue #63: the list states how many leads exist in scope and how many match, and never cuts rows silently.
describe('lead list: counts and the row limit (issue #63)', () => {
  const countText = (html: string, label: string, count: number): boolean =>
    new RegExp(`>\\s*${count}\\s+${label}\\s*<`).test(html);

  it('shows the workspace total to an Owner', async () => {
    seedLead({ storeUrl: 'c1.jp', repSub: REP_A });
    seedLead({ storeUrl: 'c2.jp', repSub: REP_B });
    const html = await (await get(LIST_PATH, OWNER)).text();
    expect(countText(html, en['leads.count.scopeOwner'], 2)).toBe(true);
  });

  it('shows the total of the leads assigned to a Rep, not the workspace total', async () => {
    seedLead({ storeUrl: 'd1.jp', repSub: REP_A });
    seedLead({ storeUrl: 'd2.jp', repSub: REP_B });
    seedLead({ storeUrl: 'd3.jp', repSub: REP_B });
    const html = await (await get(LIST_PATH, REP_A)).text();
    expect(countText(html, en['leads.count.scopeRep'], 1)).toBe(true);
  });

  it('shows how many leads match the filters', async () => {
    seedLead({ storeUrl: 'e1.jp', state: 'Ready', nextDueOn: '2026-12-09' });
    seedLead({ storeUrl: 'e2.jp', state: 'Candidate' });
    seedLead({ storeUrl: 'e3.jp', state: 'Candidate' });
    const html = await (await get(`${LIST_PATH}?state=Candidate`, OWNER)).text();
    expect(countText(html, en['leads.count.matching'], 2)).toBe(true);
    expect(html).not.toContain(en['leads.truncated.prefix']);
  });

  it('says so when the list is cut at the row limit, with the shown and matching counts', async () => {
    const total = LEADS_CONFIG.list.maxRows + 1;
    for (let i = 0; i < total; i += 1) seedLead({ storeUrl: `bulk-${i}.jp`, tradeName: `Bulk ${i}` });
    const html = await (await get(LIST_PATH, OWNER)).text();
    expect(html).toContain(en['leads.truncated.prefix']);
    expect(html).toContain(en['leads.truncated.suffix']);
    expect(countText(html, en['leads.count.matching'], total)).toBe(true);
    expect(html.match(/class="store-link"/g)?.length).toBe(LEADS_CONFIG.list.maxRows);
  });

  it('shows no limit notice when every matching lead is listed', async () => {
    seedLead({ storeUrl: 'f1.jp' });
    const html = await (await get(LIST_PATH, OWNER)).text();
    expect(html).not.toContain(en['leads.truncated.prefix']);
  });
});

describe('conventions for this feature', () => {
  it('every lead state, primary issue and industry has an en.json label', () => {
    const keys = Object.keys(en);
    for (const state of LEAD_STATES) expect(keys).toContain(`leads.state.${state}`);
    for (const axis of AXES) expect(keys).toContain(`leads.axis.${axis}`);
    for (const industry of INDUSTRIES) expect(keys).toContain(`leads.industry.${industry}`);
  });

  it('the lead views have no hardcoded user-facing text and no style attributes', () => {
    const files = ['src/app/views/leads.tsx', 'src/app/views/lead-new.tsx'];
    expect(files.flatMap((file) => findHardcodedStrings(file, readFileSync(resolve(ROOT, file), 'utf8')))).toEqual([]);
    for (const file of files) {
      expect(readFileSync(resolve(ROOT, file), 'utf8')).not.toMatch(/\sstyle=/);
    }
  });

  it('no view uses an inline style attribute', () => {
    const files = listFiles(resolve(ROOT, 'src/app/views'), ['.tsx']);
    const hits = scan(ROOT, ['src/app/views'], ['.tsx'], (file, source) =>
      /\sstyle=/.test(source) ? [{ file, line: 0, rule: 'inline-style', text: 'style=' }] : [],
    );
    expect(files.length).toBeGreaterThan(0);
    expect(hits).toEqual([]);
  });
});
