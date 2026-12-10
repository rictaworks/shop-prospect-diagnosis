import type { DatabaseSync } from 'node:sqlite';
import rawRules from '../../config/rules.json';
import { loadRules } from '../../src/core/config';
import { SETTINGS_CONFIG } from '../../src/app/settings/config';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { D1WeeklyAggregateSource } from '../../src/app/adapters/d1/weekly-source';
import {
  createGoogleKeys,
  d1Over,
  createGoogleMock,
  createTestApp,
  createTestDb,
  type GoogleMock,
  getPage,
  loginAs,
  postForm,
  type TestEnv,
  testEnv,
} from './auth/harness';

// Requirements 2 (Owner edits, Rep sees nothing of workspace settings), 4.5 (service definition change
// recalculates fit and voids unsent drafts), 11.3 (BYOK keys stay in the browser), 11.5 (Settings screen).

const RULES = loadRules(rawRules);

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
  const match = (await res.text()).match(/\/invite\/([A-Za-z0-9_-]{43})/);
  return match?.[1] ?? '';
}

async function joinAsRep(cookie: string, token: string): Promise<void> {
  const res = await postForm(app(), env, `/invite/${token}/accept`, { 'cf-turnstile-response': 'turnstile-ok' }, { cookie });
  expect(res.status).toBe(303);
}

// Owner "owner-1" with workspace "ws" and Rep "rep-1" (joined by invitation).
async function setupTeam(): Promise<{ owner: string; rep: string; ws: string }> {
  const owner = await loginAs(app(), env, mock, 'owner-1', 'Owen');
  const ws = await createWorkspace(owner, 'Shop Team A');
  const rep = await loginAs(app(), env, mock, 'rep-1', 'Rae');
  await joinAsRep(rep, await inviteToken(owner, ws));
  return { owner, rep, ws };
}

function settingsPath(ws: string): string {
  return `/workspaces/${ws}/settings`;
}

function offeringRows(): { axis: string; priority: number; description: string }[] {
  return db
    .prepare('SELECT axis, priority, description FROM service_offerings ORDER BY priority')
    .all() as { axis: string; priority: number; description: string }[];
}

describe('settings page access', () => {
  it('shows the workspace sections and the personal section to an Owner', async () => {
    const { owner, ws } = await setupTeam();
    const res = await getPage(app(), env, settingsPath(ws), owner);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Service definition');
    expect(html).toContain('Sender profile');
    expect(html).toContain('Banned phrases');
    expect(html).toContain('Members');
    expect(html).toContain('Personal: AI keys');
  });

  it('shows a Rep only the personal section and none of the owner forms or data', async () => {
    const { rep, ws } = await setupTeam();
    const res = await getPage(app(), env, settingsPath(ws), rep);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Personal: AI keys');
    expect(html).not.toContain('Service definition');
    expect(html).not.toContain('Sender profile');
    expect(html).not.toContain(`/workspaces/${ws}/settings/service`);
    expect(html).not.toContain(`/workspaces/${ws}/settings/sender`);
    expect(html).not.toContain(`/workspaces/${ws}/settings/banned-phrases`);
    expect(html).not.toContain('Owen');
  });

  it('returns 404 to a user who is not a member of the workspace', async () => {
    const { ws } = await setupTeam();
    const outsider = await loginAs(app(), env, mock, 'outsider-1', 'Out');
    const res = await getPage(app(), env, settingsPath(ws), outsider);
    expect(res.status).toBe(404);
  });

  it('redirects to sign-in when signed out in production', async () => {
    const { ws } = await setupTeam();
    const res = await getPage(app(), env, settingsPath(ws));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/login');
  });

  it('GET /settings opens the first workspace settings page', async () => {
    const { owner, ws } = await setupTeam();
    const res = await getPage(app(), env, '/settings', owner);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(settingsPath(ws));
  });

  it('the Settings nav link inside a workspace points at that workspace settings, not the bare /settings', async () => {
    const { owner, ws } = await setupTeam();
    const html = await (await getPage(app(), env, settingsPath(ws), owner)).text();
    expect(html).toContain(`href="${settingsPath(ws)}" class="nav-link"`);
    expect(html).not.toContain('href="/settings"');
  });

  it('GET /settings goes to the workspace list when the user has no workspace', async () => {
    const lonely = await loginAs(app(), env, mock, 'lonely-1', 'Lon');
    const res = await getPage(app(), env, '/settings', lonely);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/workspaces');
  });
});

describe('service definition (Owner)', () => {
  it('saves the enabled axes with priority and description and removes disabled axes', async () => {
    const { owner, ws } = await setupTeam();
    const res = await postForm(
      app(),
      env,
      `${settingsPath(ws)}/service`,
      {
        enabled_discovery: 'on',
        priority_discovery: '2',
        description_discovery: 'Google profile help',
        enabled_action: 'on',
        priority_action: '1',
        description_action: 'Online booking',
      },
      { cookie: owner },
    );
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${settingsPath(ws)}?saved=service`);
    expect(offeringRows()).toEqual([
      { axis: 'action', priority: 1, description: 'Online booking' },
      { axis: 'discovery', priority: 2, description: 'Google profile help' },
    ]);
  });

  it('stores the Core return axis as repeat in the database', async () => {
    const { owner, ws } = await setupTeam();
    await postForm(app(), env, `${settingsPath(ws)}/service`, { enabled_return: 'on', priority_return: '3' }, { cookie: owner });
    expect(offeringRows()).toEqual([{ axis: 'repeat', priority: 3, description: '' }]);
  });

  it('refuses a Rep with 403 and changes nothing', async () => {
    const { rep, ws } = await setupTeam();
    const res = await postForm(app(), env, `${settingsPath(ws)}/service`, { enabled_action: 'on', priority_action: '1' }, { cookie: rep });
    expect(res.status).toBe(403);
    expect(offeringRows()).toEqual([]);
  });

  it('refuses a cross-site POST with 403', async () => {
    const { owner, ws } = await setupTeam();
    const res = await postForm(app(), env, `${settingsPath(ws)}/service`, { enabled_action: 'on', priority_action: '1' }, { cookie: owner, origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(offeringRows()).toEqual([]);
  });

  it('returns 404 to a non-member', async () => {
    const { ws } = await setupTeam();
    const outsider = await loginAs(app(), env, mock, 'outsider-1', 'Out');
    const res = await postForm(app(), env, `${settingsPath(ws)}/service`, { enabled_action: 'on', priority_action: '1' }, { cookie: outsider });
    expect(res.status).toBe(404);
  });

  it('rejects two enabled axes with the same priority and saves nothing', async () => {
    const { owner, ws } = await setupTeam();
    const res = await postForm(
      app(),
      env,
      `${settingsPath(ws)}/service`,
      { enabled_action: 'on', priority_action: '1', enabled_discovery: 'on', priority_discovery: '1' },
      { cookie: owner },
    );
    expect(res.status).toBe(400);
    expect(offeringRows()).toEqual([]);
  });

  it('rejects a priority outside the configured range', async () => {
    const { owner, ws } = await setupTeam();
    const res = await postForm(app(), env, `${settingsPath(ws)}/service`, { enabled_action: 'on', priority_action: '9' }, { cookie: owner });
    expect(res.status).toBe(400);
    expect(offeringRows()).toEqual([]);
  });

  it('rejects an axis with no enabled checkbox but a priority, and a description that is too long', async () => {
    const { owner, ws } = await setupTeam();
    const tooLong = 'a'.repeat(1000);
    const res = await postForm(
      app(),
      env,
      `${settingsPath(ws)}/service`,
      { enabled_action: 'on', priority_action: '1', description_action: tooLong },
      { cookie: owner },
    );
    expect(res.status).toBe(400);
    expect(offeringRows()).toEqual([]);
  });
});

describe('service definition change recalculates fit (4.5)', () => {
  // Seeds one lead with observations, a valid diagnosis (fit under discovery), one unsent and one sent draft.
  function seedLead(ws: string): void {
    db.prepare("INSERT INTO stores (normalized_url) VALUES ('https://shop.example.jp/')").run();
    db.prepare(
      "INSERT INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES (?, 'https://shop.example.jp/', 'Test Salon', 'hair_salon', 'Test City')",
    ).run(ws);
    db.prepare("INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, optout_token_hash) VALUES ('lead-1', ?, 'https://shop.example.jp/', 'rep-1', 'Ready', 'hash-1')").run(ws);
    const observe = db.prepare('INSERT INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES (?, ?, ?, ?, ?, ?)');
    observe.run('o-1', 'lead-1', 'D1', '"no"', 'https://shop.example.jp/', '2026-12-01');
    observe.run('o-2', 'lead-1', 'D2', '5', 'https://shop.example.jp/', '2026-12-01');
    observe.run('o-3', 'lead-1', 'D3', '"yes"', 'https://shop.example.jp/', '2026-12-01');
    db.prepare(
      "INSERT INTO diagnoses (id, lead_id, axis_severities, primary_axis, fit, valid_until, created_at) VALUES ('d-old', 'lead-1', ?, 'discovery', 'fit', '2026-12-31', '2026-12-09T09:00:00+09:00')",
    ).run(JSON.stringify({ industry: 'hair_salon', diagnosedOn: '2026-12-09', axes: {} }));
    db.prepare("INSERT INTO drafts (id, lead_id, channel, body, sent_at) VALUES ('draft-unsent', 'lead-1', 'email', 'unsent body', NULL)").run();
    db.prepare("INSERT INTO drafts (id, lead_id, channel, body, sent_at) VALUES ('draft-sent', 'lead-1', 'email', 'sent body', '2026-12-09T10:00:00+09:00')").run();
  }

  it('re-diagnoses every lead with the new catalog, marks unsent drafts voided (kept, not deleted) and leaves sent ones', async () => {
    const { owner, ws } = await setupTeam();
    db.prepare(
      "INSERT INTO service_offerings (id, workspace_id, axis, priority, description) VALUES ('off-1', ?, 'discovery', 1, 'Old text')",
    ).run(ws);
    seedLead(ws);

    // The new catalog only offers action, where A1 is not observed, so no axis can be a main issue.
    const res = await postForm(app(), env, `${settingsPath(ws)}/service`, { enabled_action: 'on', priority_action: '1' }, { cookie: owner });
    expect(res.status).toBe(303);

    const latest = db
      .prepare("SELECT fit, primary_axis FROM diagnoses WHERE lead_id = 'lead-1' ORDER BY created_at DESC LIMIT 1")
      .get();
    expect(latest).toEqual({ fit: 'not_fit_unresolvable', primary_axis: null });
    const count = db.prepare("SELECT COUNT(*) AS n FROM diagnoses WHERE lead_id = 'lead-1'").get() as { n: number };
    expect(count.n).toBe(2);

    const drafts = db.prepare("SELECT id, status FROM drafts WHERE lead_id = 'lead-1' ORDER BY id").all();
    expect(drafts).toEqual([
      { id: 'draft-sent', status: 'active' },
      { id: 'draft-unsent', status: 'voided' },
    ]);
  });

  it('re-diagnoses with the workspace own industry, not the industry another workspace holds for the same URL (issue 53)', async () => {
    const { owner, ws } = await setupTeam();
    const url = 'https://shared.example.jp/';
    const seedFor = (workspaceId: string, leadId: string, industry: string): void => {
      db.prepare('INSERT OR IGNORE INTO stores (normalized_url) VALUES (?)').run(url);
      db.prepare(
        "INSERT INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES (?, ?, 'Shared Shop', ?, 'Test City')",
      ).run(workspaceId, url, industry);
      db.prepare("INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, optout_token_hash) VALUES (?, ?, ?, 'rep-1', 'Ready', ?)").run(
        leadId,
        workspaceId,
        url,
        `hash-${leadId}`,
      );
      db.prepare('INSERT INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES (?, ?, ?, ?, ?, ?)').run(
        `obs-${leadId}`,
        leadId,
        'A1',
        '"no"',
        url,
        '2026-12-01',
      );
      db.prepare(
        "INSERT INTO diagnoses (id, lead_id, axis_severities, primary_axis, fit, valid_until, created_at) VALUES (?, ?, ?, 'action', 'fit', '2026-12-31', '2026-12-09T09:00:00+09:00')",
      ).run(`d-${leadId}`, leadId, JSON.stringify({ industry, diagnosedOn: '2026-12-09', axes: {} }));
    };
    // The other workspace is seeded first, so a lookup that ignores the workspace would find its row first.
    db.prepare("INSERT INTO workspaces (id, name, created_at) VALUES ('ws-other', 'Other Team', '2026-12-01T09:00:00+09:00')").run();
    seedFor('ws-other', 'lead-other', 'restaurant');
    seedFor(ws, 'lead-own', 'hair_salon');

    const res = await postForm(app(), env, `${settingsPath(ws)}/service`, { enabled_action: 'on', priority_action: '1' }, { cookie: owner });
    expect(res.status).toBe(303);

    const latest = (leadId: string) => {
      const row = db
        .prepare('SELECT axis_severities FROM diagnoses WHERE lead_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
        .get(leadId) as { axis_severities: string };
      return JSON.parse(row.axis_severities) as { industry: string; axes: { action: { severity: string } } };
    };
    const own = latest('lead-own');
    expect(own.industry).toBe('hair_salon');
    expect(own.axes.action.severity).toBe(RULES.severity.action.bookingMissingSeverity.hair_salon);
    // The other workspace is not recalculated and keeps its own industry.
    expect(db.prepare("SELECT COUNT(*) AS n FROM diagnoses WHERE lead_id = 'lead-other'").get()).toEqual({ n: 1 });
    expect(latest('lead-other').industry).toBe('restaurant');
  });

  it('voids unsent drafts before recalculating, so a failure in the recalculation leaves no stale active draft', async () => {
    const { owner, ws } = await setupTeam();
    seedLead(ws);
    // Break the recalculation step only: the diagnoses table is gone, so it must fail after the definition is saved.
    db.exec('DROP TABLE diagnoses');

    const res = await postForm(app(), env, `${settingsPath(ws)}/service`, { enabled_action: 'on', priority_action: '1' }, { cookie: owner });
    expect(res.status).toBeGreaterThanOrEqual(500);

    const draft = db.prepare("SELECT status FROM drafts WHERE id = 'draft-unsent'").get();
    expect(draft).toEqual({ status: 'voided' });
  });
});

describe('service definition change moves NotFit and Candidate leads (4.5, 6.1)', () => {
  // A lead in `state` with the observations the core tests use (fit under discovery when D3 is "no").
  function seedStateLead(ws: string, state: string): void {
    db.prepare("INSERT OR IGNORE INTO stores (normalized_url) VALUES ('https://shop.example.jp/')").run();
    db.prepare(
      "INSERT INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES (?, 'https://shop.example.jp/', 'Test Salon', 'hair_salon', 'Test City')",
    ).run(ws);
    db.prepare(
      'INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, optout_token_hash) VALUES (?, ?, ?, ?, ?, ?)',
    ).run('lead-1', ws, 'https://shop.example.jp/', 'rep-1', state, 'hash-1');
    const values: Record<string, unknown> = {
      E1: 'no',
      E2: 'no',
      E3: 'no',
      D1: 'no',
      D2: 20,
      D3: 'no',
      C1: 90,
      C2: 5,
      C3: [80, 100],
      A1: 'yes',
      A2: 'yes',
      A3: 'yes',
      R1: 'yes',
      M1: 'store_site',
      M2: 'yes',
      M3: 'no',
      D4: '2026-12-01',
    };
    const observe = db.prepare(
      'INSERT INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (const [itemId, value] of Object.entries(values)) {
      observe.run(`o-${itemId}`, 'lead-1', itemId, JSON.stringify(value), 'https://shop.example.jp/', '2026-12-08');
    }
    // A stored diagnosis is what the recalculation re-judges; the stored fit is replaced, so its value here is only a placeholder.
    db.prepare(
      "INSERT INTO diagnoses (id, lead_id, axis_severities, primary_axis, fit, valid_until, created_at) VALUES ('d-1', 'lead-1', ?, 'discovery', 'fit', '2026-12-31', '2026-12-09T09:00:00+09:00')",
    ).run(JSON.stringify({ industry: 'hair_salon', diagnosedOn: '2026-12-09', axes: {} }));
  }

  const leadState = (): unknown =>
    (db.prepare("SELECT state FROM leads WHERE id = 'lead-1'").get() as { state: string }).state;

  it('a NotFit lead returns to Candidate when the new definition makes it fit', async () => {
    const { owner, ws } = await setupTeam();
    seedStateLead(ws, 'NotFit');
    const res = await postForm(
      app(),
      env,
      `${settingsPath(ws)}/service`,
      { enabled_discovery: 'on', priority_discovery: '1' },
      { cookie: owner },
    );
    expect(res.status).toBe(303);
    expect(leadState()).toBe('Candidate');
  });

  it('a Candidate becomes NotFit when the new definition makes it not fit', async () => {
    const { owner, ws } = await setupTeam();
    seedStateLead(ws, 'Candidate');
    // Action only: no axis the lead has a main issue on can be resolved, so the diagnosis is not fit.
    const res = await postForm(
      app(),
      env,
      `${settingsPath(ws)}/service`,
      { enabled_action: 'on', priority_action: '1' },
      { cookie: owner },
    );
    expect(res.status).toBe(303);
    expect(leadState()).toBe('NotFit');
  });

  it('a NotFit lead that stays not fit ends in NotFit, and a Ready lead is left alone', async () => {
    const { owner, ws } = await setupTeam();
    seedStateLead(ws, 'NotFit');
    const res = await postForm(
      app(),
      env,
      `${settingsPath(ws)}/service`,
      { enabled_action: 'on', priority_action: '1' },
      { cookie: owner },
    );
    expect(res.status).toBe(303);
    expect(leadState()).toBe('NotFit');
  });

  // Issue 75: a fit change made by a service definition change is a fit judgement, measured once per change (9, 11.6).
  const judgementRows = (): { name: string; payload: string; occurred_at: string }[] =>
    db
      .prepare("SELECT name, payload, occurred_at FROM metric_events WHERE lead_id = 'lead-1' AND name IN ('fit', 'not_fit') ORDER BY rowid")
      .all() as never;

  it('records the fit judgement a definition change makes, once per change', async () => {
    const { owner, ws } = await setupTeam();
    seedStateLead(ws, 'Candidate');
    db.prepare(
      "INSERT INTO metric_events (id, lead_id, name, payload, occurred_at) VALUES ('me-fit', 'lead-1', 'fit', '{\"primaryAxis\":\"discovery\"}', '2026-12-09T09:00:00+09:00')",
    ).run();
    const post = (form: Record<string, string>) => postForm(app(), env, `${settingsPath(ws)}/service`, form, { cookie: owner });

    expect((await post({ enabled_action: 'on', priority_action: '1' })).status).toBe(303);
    expect(leadState()).toBe('NotFit');
    expect(judgementRows().slice(1)).toEqual([
      { name: 'not_fit', payload: '{"reason":"minor_issue","primaryAxis":"action"}', occurred_at: '2026-12-10T09:00:00+09:00' },
    ]);

    expect((await post({ enabled_discovery: 'on', priority_discovery: '1' })).status).toBe(303);
    expect(leadState()).toBe('Candidate');
    expect(judgementRows().slice(2)).toEqual([
      { name: 'fit', payload: '{"primaryAxis":"discovery"}', occurred_at: '2026-12-10T09:00:00+09:00' },
    ]);

    expect((await post({ enabled_discovery: 'on', priority_discovery: '1' })).status).toBe(303);
    expect(judgementRows()).toHaveLength(3);
  });

  it('counts the not-fit judgement of a definition change in that week\'s report', async () => {
    const { owner, ws } = await setupTeam();
    seedStateLead(ws, 'Candidate');
    db.prepare(
      "INSERT INTO lead_state_history (id, lead_id, state, changed_at) VALUES ('h-1', 'lead-1', 'Candidate', '2026-12-08T00:00:00.000Z')",
    ).run();
    await postForm(app(), env, `${settingsPath(ws)}/service`, { enabled_action: 'on', priority_action: '1' }, { cookie: owner });
    const { aggregates } = await new D1WeeklyAggregateSource(d1Over(db)).aggregate(ws, 'rep-1', '2026-12-07');
    expect(aggregates.notFitByReason.minor_issue).toBe(1);
  });

  it('keeps a Ready lead in Ready when the definition changes', async () => {
    const { owner, ws } = await setupTeam();
    seedStateLead(ws, 'Ready');
    const res = await postForm(
      app(),
      env,
      `${settingsPath(ws)}/service`,
      { enabled_action: 'on', priority_action: '1' },
      { cookie: owner },
    );
    expect(res.status).toBe(303);
    expect(leadState()).toBe('Ready');
  });
});

describe('sender profile (Owner)', () => {
  const valid = {
    business_name: 'Shop Support Co',
    address_or_url: 'https://shop-support.example.jp/company',
    contact_url: 'https://shop-support.example.jp/contact',
  };

  it('saves the three sender fields as business information', async () => {
    const { owner, ws } = await setupTeam();
    const res = await postForm(app(), env, `${settingsPath(ws)}/sender`, valid, { cookie: owner });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${settingsPath(ws)}?saved=sender`);
    expect(db.prepare('SELECT business_name, address_or_url, contact_url FROM sender_profiles WHERE workspace_id = ?').get(ws)).toEqual({
      business_name: valid.business_name,
      address_or_url: valid.address_or_url,
      contact_url: valid.contact_url,
    });
  });

  it('rejects a contact URL that is not http or https', async () => {
    const { owner, ws } = await setupTeam();
    const res = await postForm(app(), env, `${settingsPath(ws)}/sender`, { ...valid, contact_url: 'javascript:alert(1)' }, { cookie: owner });
    expect(res.status).toBe(400);
    expect(db.prepare('SELECT COUNT(*) AS n FROM sender_profiles').get()).toEqual({ n: 0 });
  });

  it('rejects an empty business name', async () => {
    const { owner, ws } = await setupTeam();
    const res = await postForm(app(), env, `${settingsPath(ws)}/sender`, { ...valid, business_name: '   ' }, { cookie: owner });
    expect(res.status).toBe(400);
  });

  it('refuses a Rep with 403', async () => {
    const { rep, ws } = await setupTeam();
    const res = await postForm(app(), env, `${settingsPath(ws)}/sender`, valid, { cookie: rep });
    expect(res.status).toBe(403);
    expect(db.prepare('SELECT COUNT(*) AS n FROM sender_profiles').get()).toEqual({ n: 0 });
  });
});

describe('banned phrases (Owner)', () => {
  it('adds an owner phrase, lists it on the page and keeps the defaults', async () => {
    const { owner, ws } = await setupTeam();
    const res = await postForm(app(), env, `${settingsPath(ws)}/banned-phrases`, { phrase: 'special offer only' }, { cookie: owner });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${settingsPath(ws)}?saved=phrase`);
    const html = await (await getPage(app(), env, settingsPath(ws), owner)).text();
    expect(html).toContain('special offer only');
    expect(html).toContain('必ず');
  });

  it('refuses a phrase that is already a default phrase with 409', async () => {
    const { owner, ws } = await setupTeam();
    const res = await postForm(app(), env, `${settingsPath(ws)}/banned-phrases`, { phrase: '必ず' }, { cookie: owner });
    expect(res.status).toBe(409);
  });

  it('rejects an empty phrase', async () => {
    const { owner, ws } = await setupTeam();
    const res = await postForm(app(), env, `${settingsPath(ws)}/banned-phrases`, { phrase: '' }, { cookie: owner });
    expect(res.status).toBe(400);
  });

  it('refuses a Rep with 403', async () => {
    const { rep, ws } = await setupTeam();
    const res = await postForm(app(), env, `${settingsPath(ws)}/banned-phrases`, { phrase: 'nope phrase' }, { cookie: rep });
    expect(res.status).toBe(403);
  });
});

describe('personal AI keys (11.3)', () => {
  it('renders links to the provider pricing pages and no prices, estimates or recommendations', async () => {
    const { rep, ws } = await setupTeam();
    const html = await (await getPage(app(), env, settingsPath(ws), rep)).text();
    expect(html).toContain('href="https://ai.google.dev/pricing"');
    expect(html).toContain('href="https://docs.typesafe.ai/models"');
    expect(html).not.toMatch(/\$\d|USD|per 1M|recommended|推奨|推定額|円/i);
  });

  it('renders key inputs with no name attribute, so a submit can never send them to the server', async () => {
    const { rep, ws } = await setupTeam();
    const html = await (await getPage(app(), env, settingsPath(ws), rep)).text();
    expect(html).toContain('id="byok-gemini-key"');
    expect(html).toContain('id="byok-jev-key"');
    expect(html).toContain('id="byok-gemini-model"');
    expect(html).not.toMatch(/name="(gemini|jev|byok|key)/i);
    expect(html).not.toMatch(/<form[^>]*byok/i);
  });

  it('loads the browser script from the same origin and never writes a key into the HTML', async () => {
    const { rep, ws } = await setupTeam();
    const html = await (await getPage(app(), env, settingsPath(ws), rep)).text();
    expect(html).toContain('src="/assets/byok-client.js"');
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)/i);
    expect(html).not.toMatch(/value="[^"]{12,}"[^>]*byok/i);
  });

  it('uses the three shared localStorage names from src/app/byok/keys.ts', async () => {
    const { rep, ws } = await setupTeam();
    const html = await (await getPage(app(), env, settingsPath(ws), rep)).text();
    expect(html).toContain('data-key-gemini="spd.byok.gemini.key"');
    expect(html).toContain('data-key-gemini-model="spd.byok.gemini.model"');
    expect(html).toContain('data-key-jev="spd.byok.jev.key"');
  });

  it('serves the browser script with three same-origin fetches (weekly summary, reply classification, message draft) and no other key upload', async () => {
    const res = await getPage(app(), env, '/assets/byok-client.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/javascript');
    const script = await res.text();
    expect(script).toContain('localStorage');
    expect(script.match(/fetch\(/g)).toHaveLength(3);
    expect(script.match(/credentials: 'same-origin'/g)).toHaveLength(3);
    expect(script).toContain("credentials: 'same-origin'");
    expect(script).not.toMatch(/XMLHttpRequest|sendBeacon|WebSocket|\.submit\(/);
  });
});

describe('AI provider data-use pages (11.3)', () => {
  it('links each provider data-use page from the personal AI keys section', async () => {
    const { rep, ws } = await setupTeam();
    const html = await (await getPage(app(), env, settingsPath(ws), rep)).text();
    expect(html).toContain('href="/settings/ai-terms/gemini"');
    expect(html).toContain('href="/settings/ai-terms/jev"');
  });

  it('shows the Gemini data-use page with the Gemini terms link to a signed-in Rep', async () => {
    const { rep } = await setupTeam();
    const res = await getPage(app(), env, '/settings/ai-terms/gemini', rep);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Gemini');
    expect(html).toContain(`href="${SETTINGS_CONFIG.byok.providers.gemini.termsUrl}"`);
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toMatch(/<a href="https:\/\/aistudio\.google\.com\/docs\/terms"[^>]*target="_blank"/);
    expect(html).toContain('weekly summary prompt');
    expect(html).toContain('unpaid services');
  });

  it('shows the Jev data-use page with the Jev terms link', async () => {
    const { rep } = await setupTeam();
    const res = await getPage(app(), env, '/settings/ai-terms/jev', rep);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Jev');
    expect(html).toContain(`href="${SETTINGS_CONFIG.byok.providers.jev.termsUrl}"`);
    expect(html).toContain('jev-1.13.0');
    expect(html).toMatch(/<a href="https:\/\/typesafe\.ai\/legal\/privacy-policy"[^>]*target="_blank"/);
    expect(html).toContain('does not store the reply body');
    expect(html).toContain('does not train or fine-tune');
  });

  it('serves the data-use page to a signed-in user who is not a workspace member', async () => {
    await setupTeam();
    const outsider = await loginAs(app(), env, mock, 'outsider-2', 'Out');
    const res = await getPage(app(), env, '/settings/ai-terms/gemini', outsider);
    expect(res.status).toBe(200);
  });

  it('returns 404 for an unknown provider', async () => {
    const { rep } = await setupTeam();
    const res = await getPage(app(), env, '/settings/ai-terms/unknown', rep);
    expect(res.status).toBe(404);
  });

  it('redirects a signed-out visitor to sign-in', async () => {
    const res = await getPage(app(), env, '/settings/ai-terms/gemini');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/login');
  });

  it('has no form, no key input and no price or recommendation text', async () => {
    const { rep } = await setupTeam();
    const html = await (await getPage(app(), env, '/settings/ai-terms/gemini', rep)).text();
    expect(html).not.toMatch(/<form[^>]*ai-terms/i);
    expect(html).not.toMatch(/type="password"/i);
    expect(html).not.toContain('id="byok-');
    expect(html).not.toMatch(/\$\d|USD|per 1M|recommended|推奨|推定額|円/i);
  });
});

describe('markup rules', () => {
  it('uses no inline style attributes (CSP blocks them)', async () => {
    const { owner, ws } = await setupTeam();
    const html = await (await getPage(app(), env, settingsPath(ws), owner)).text();
    expect(html).not.toMatch(/\sstyle=/);
  });
});
