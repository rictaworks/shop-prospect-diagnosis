import type { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import en from '../../src/app/i18n/en.json';
import { createSessionToken } from '../../src/app/auth/session';
import type { AppEnvironment } from '../../src/app/env';
import { LEAD_STATES } from '../../src/core/types';
import { createLeadDetailRoutes } from '../../src/app/routes/lead-detail';
import { findHardcodedStrings, listFiles, scan } from '../conventions/scanner';
import { resolve } from 'node:path';
import {
  SESSION_COOKIE,
  SESSION_SECRET,
  ORIGIN,
  createTestApp,
  createTestDb,
  testEnv,
  type TestEnv,
} from './auth/harness';

// Requirements 4.1 to 4.6 (observations, eligibility, diagnosis, channels), 6.1 and 6.2 (state),
// 11.5 (lead detail screen), 11.6 (observation time). Tests seed rows and sign in with a signed cookie.

const ROOT = resolve(__dirname, '../..');
const NOW = new Date('2026-12-10T09:00:00+09:00');
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000);
const NOW_JST = '2026-12-10T09:00:00+09:00';
const OWNER = 'owner-sub';
const REP_A = 'rep-a-sub';
const REP_B = 'rep-b-sub';
const OUTSIDER = 'outsider-sub';
const W1 = 'ws-1';
const W2 = 'ws-2';
const STORE = 'aoba-hair.example';
const OWN = 'https://aoba-hair.example/';
const MAPS = 'https://maps.google.com/?cid=1';
const INSTAGRAM = 'https://instagram.com/aoba_hair';
const ITEMS = [
  'E1',
  'E2',
  'E3',
  'M1',
  'M2',
  'M3',
  'D1',
  'D2',
  'D3',
  'D4',
  'C1',
  'C2',
  'C3',
  'A1',
  'A2',
  'A3',
  'R1',
] as const;
const TRI_STATE = ['E1', 'E2', 'E3', 'M2', 'M3', 'D1', 'D3', 'A1', 'A2', 'A3', 'R1'];

let db: DatabaseSync;
let env: TestEnv;
let counter: number;

beforeEach(() => {
  db = createTestDb();
  env = testEnv(db);
  counter = 0;
  for (const [sub, name] of [
    [OWNER, 'Owner Person'],
    [REP_A, 'Rep A Person'],
    [REP_B, 'Rep B Person'],
    [OUTSIDER, 'Outsider Person'],
  ] as const) {
    db.prepare('INSERT INTO users (sub, display_name) VALUES (?, ?)').run(sub, name);
  }
  for (const id of [W1, W2]) {
    db.prepare('INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)').run(id, `Workspace ${id}`, NOW_JST);
  }
  membership(W1, OWNER, 'Owner');
  membership(W1, REP_A, 'Rep');
  membership(W1, REP_B, 'Rep');
  membership(W2, OUTSIDER, 'Owner');
  const offerings: [string, string, number][] = [
    ['discovery', 'Discovery service', 1],
    ['selection', 'Selection service', 2],
    ['action', 'Action service', 3],
    ['repeat', 'Return service', 4],
  ];
  for (const [axis, description, priority] of offerings) {
    db.prepare(
      'INSERT INTO service_offerings (id, workspace_id, axis, priority, description) VALUES (?, ?, ?, ?, ?)',
    ).run(`svc-${axis}`, W1, axis, priority, description);
  }
});

afterEach(() => {
  db.close();
});

function membership(workspaceId: string, sub: string, role: 'Owner' | 'Rep'): void {
  counter += 1;
  db.prepare('INSERT INTO memberships (id, workspace_id, user_sub, role, joined_at) VALUES (?, ?, ?, ?, ?)').run(
    `m-${counter}`,
    workspaceId,
    sub,
    role,
    NOW_JST,
  );
}

function app(): Hono<AppEnvironment> {
  const deps = { fetch: (() => Promise.reject(new Error('unexpected fetch'))) as never, now: () => NOW };
  const built = createTestApp(deps);
  built.route('/', createLeadDetailRoutes(deps));
  return built;
}

async function cookieFor(sub: string): Promise<string> {
  return `${SESSION_COOKIE}=${await createSessionToken(sub, SESSION_SECRET, NOW_SECONDS)}`;
}

interface SeedOptions {
  workspaceId?: string;
  repSub?: string;
  state?: string;
  storeUrl?: string;
  tradeName?: string;
  lockUntil?: string | null;
  industry?: string;
  municipality?: string;
}

/** Seeds one store and one lead. Returns the lead id. */
function seedLead(options: SeedOptions = {}): string {
  counter += 1;
  const id = `lead-${counter}`;
  const storeUrl = options.storeUrl ?? STORE;
  db.prepare('INSERT OR IGNORE INTO stores (normalized_url) VALUES (?)').run(storeUrl);
  db.prepare(
    'INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES (?, ?, ?, ?, ?)',
  ).run(options.workspaceId ?? W1, storeUrl, options.tradeName ?? 'Aoba Hair', options.industry ?? 'hair_salon', options.municipality ?? 'Setagaya');
  db.prepare(
    `INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, lock_until, dormant_count, optout_token_hash)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
  ).run(
    id,
    options.workspaceId ?? W1,
    storeUrl,
    options.repSub ?? REP_A,
    options.state ?? 'Candidate',
    options.lockUntil ?? null,
    `hash-${id}`,
  );
  return id;
}

function leadRow(id: string): { state: string; eligibility: string | null } {
  return db.prepare('SELECT state, eligibility FROM leads WHERE id = ?').get(id) as {
    state: string;
    eligibility: string | null;
  };
}

function countRows(table: string, leadId: string): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE lead_id = ?`).get(leadId) as { n: number }).n;
}

function detailPath(leadId: string, workspaceId = W1): string {
  return `/workspaces/${workspaceId}/leads/${leadId}`;
}

async function get(path: string, sub: string | null): Promise<Response> {
  const headers: Record<string, string> = sub === null ? {} : { cookie: await cookieFor(sub) };
  return app().request(path, { headers }, env);
}

/** A full, valid form: the eligible answers unless `answers` overrides them. */
const ELIGIBLE: Record<string, string> = {
  E1: 'no',
  E2: 'no',
  E3: 'no',
  M1: 'store_site',
  M2: 'yes',
  M3: 'no',
  D1: 'yes',
  D2: '20',
  D3: 'no',
  D4: '2026-12-01',
  C1: '90',
  C2: '5',
  C3: '80, 100',
  A1: 'yes',
  A2: 'yes',
  A3: 'yes',
  R1: 'yes',
};

function formFor(answers: Record<string, string> = {}, extra: Record<string, string> = {}): Record<string, string> {
  const values: Record<string, string> = { ...ELIGIBLE, ...answers };
  const form: Record<string, string> = { openedAt: String(NOW_SECONDS - 120), ...extra };
  for (const id of ITEMS) {
    const value = values[id];
    const unconfirmed = value === undefined || value === 'unconfirmed' || value === '';
    if (TRI_STATE.includes(id) || id === 'M1') {
      form[`answer_${id}`] = unconfirmed ? 'unconfirmed' : value;
    } else {
      form[`answer_${id}`] = '';
      form[`value_${id}`] = unconfirmed ? '' : value;
    }
    form[`url_${id}`] = id === 'D2' || id === 'C1' || id === 'C2' || id === 'C3' ? MAPS : id === 'D4' ? INSTAGRAM : OWN;
    form[`date_${id}`] = '2026-12-08';
  }
  return form;
}

async function post(
  path: string,
  sub: string,
  form: Record<string, string>,
  origin: string | null = ORIGIN,
): Promise<Response> {
  const headers: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded',
    cookie: await cookieFor(sub),
  };
  if (origin !== null) headers.origin = origin;
  return app().request(path, { method: 'POST', headers, body: new URLSearchParams(form).toString() }, env);
}

function observationsPath(leadId: string, workspaceId = W1): string {
  return `${detailPath(leadId, workspaceId)}/observations`;
}

describe('lead detail: roles and workspace isolation (requirements 2, 11.5)', () => {
  it('a non-member gets 404 and no lead content', async () => {
    const leadId = seedLead({ tradeName: 'Visible Salon' });
    const res = await get(detailPath(leadId), OUTSIDER);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('Visible Salon');
  });

  it('a lead of another workspace is not found from this workspace', async () => {
    const leadId = seedLead({ workspaceId: W2, repSub: OUTSIDER, tradeName: 'Elsewhere Salon' });
    const res = await get(detailPath(leadId, W1), OWNER);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('Elsewhere Salon');
  });

  it('shows the workspace own trade name, industry and municipality, not another workspace entry for the same URL (issue 53)', async () => {
    // The other workspace is seeded first, so a lookup that ignores the workspace would find its row first.
    seedLead({ workspaceId: W2, repSub: OUTSIDER, tradeName: 'Other Team Diner', industry: 'restaurant', municipality: 'Otherville' });
    const ownId = seedLead({ tradeName: 'Own Team Salon', industry: 'hair_salon', municipality: 'Ownton' });
    const res = await get(detailPath(ownId), REP_A);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Own Team Salon');
    expect(html).toContain(en['leads.industry.hair_salon']);
    expect(html).toContain('Ownton');
    expect(html).not.toContain('Other Team Diner');
    expect(html).not.toContain(en['leads.industry.restaurant']);
    expect(html).not.toContain('Otherville');
  });

  it('a Rep cannot open another rep lead (404)', async () => {
    const leadId = seedLead({ repSub: REP_B, tradeName: 'Other Rep Salon' });
    const res = await get(detailPath(leadId), REP_A);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('Other Rep Salon');
  });

  it('a signed-out visitor is redirected to sign-in', async () => {
    const leadId = seedLead();
    const res = await get(detailPath(leadId), null);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/login');
  });

  it('a Rep sees an editable form for an own lead', async () => {
    const leadId = seedLead({ tradeName: 'Aoba Hair' });
    const res = await get(detailPath(leadId), REP_A);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Aoba Hair');
    expect(html).toContain('name="answer_E1"');
    expect(html).toContain(`action="${observationsPath(leadId)}"`);
  });

  it('lays out observations full width above one wrapping row of eligibility, diagnosis and channels', async () => {
    const leadId = seedLead({ tradeName: 'Aoba Hair' });
    const html = await (await get(detailPath(leadId), REP_A)).text();
    const obs = html.indexOf('id="observations-heading"');
    const row = html.indexOf('class="detail-row"');
    const elig = html.indexOf('id="eligibility-heading"');
    const diag = html.indexOf('id="diagnosis-heading"');
    const chan = html.indexOf('id="channels-heading"');
    expect(obs).toBeGreaterThan(-1);
    expect(row).toBeGreaterThan(obs);
    expect(elig).toBeGreaterThan(row);
    expect(diag).toBeGreaterThan(elig);
    expect(chan).toBeGreaterThan(diag);
    expect(html).not.toContain('detail-grid');
  });

  it('an Owner sees the lead read-only and cannot save (403)', async () => {
    const leadId = seedLead({ repSub: REP_A });
    const html = await (await get(detailPath(leadId), OWNER)).text();
    expect(html).toContain('name="answer_E1"');
    expect(html).toContain(en['leads.detail.readOnly']);
    expect(html).toContain('disabled');
    expect(html).not.toContain(`action="${observationsPath(leadId)}"`);
    const res = await post(observationsPath(leadId), OWNER, formFor());
    expect(res.status).toBe(403);
    expect(countRows('observations', leadId)).toBe(0);
  });
});

describe('observation save: CSRF, role and state guards', () => {
  it('a POST without the same-origin header is refused and saves nothing', async () => {
    const leadId = seedLead();
    const res = await post(observationsPath(leadId), REP_A, formFor(), null);
    expect(res.status).toBe(403);
    expect(countRows('observations', leadId)).toBe(0);
  });

  it('a POST from another origin is refused', async () => {
    const leadId = seedLead();
    const res = await post(observationsPath(leadId), REP_A, formFor(), 'https://evil.example');
    expect(res.status).toBe(403);
  });

  it('a Rep cannot save observations of another rep lead (404)', async () => {
    const leadId = seedLead({ repSub: REP_B });
    const res = await post(observationsPath(leadId), REP_A, formFor());
    expect(res.status).toBe(404);
    expect(countRows('observations', leadId)).toBe(0);
  });

  it('a lead past pre-contact states cannot be edited (409)', async () => {
    const leadId = seedLead({ state: 'Ready' });
    const res = await post(observationsPath(leadId), REP_A, formFor());
    expect(res.status).toBe(409);
    expect(countRows('observations', leadId)).toBe(0);
  });

  it('a Ready lead is shown read-only', async () => {
    const leadId = seedLead({ state: 'Ready' });
    const html = await (await get(detailPath(leadId), REP_A)).text();
    expect(html).toContain(en['leads.detail.readOnly']);
    expect(html).not.toContain(`action="${observationsPath(leadId)}"`);
  });
});

describe('observation save: eligibility, state and diagnosis (requirements 4.2 to 4.5, 6.1)', () => {
  it('a complete eligible set is stored, the lead stays Candidate and a diagnosis is saved', async () => {
    const leadId = seedLead();
    const res = await post(observationsPath(leadId), REP_A, formFor());
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${detailPath(leadId)}?saved=1`);
    expect(countRows('observations', leadId)).toBe(17);
    expect(leadRow(leadId)).toEqual({ state: 'Candidate', eligibility: 'eligible' });
    expect(countRows('diagnoses', leadId)).toBe(1);
  });

  it('the saved page shows the diagnosis, its validity and the evidence of each axis', async () => {
    const leadId = seedLead();
    await post(observationsPath(leadId), REP_A, formFor());
    const html = await (await get(`${detailPath(leadId)}?saved=1`, REP_A)).text();
    expect(html).toContain(en['leads.detail.diagnosis.heading']);
    expect(html).toContain('2027-01-07');
    expect(html).toContain(en['leads.detail.severity.medium']);
    expect(html).toContain(en['leads.detail.channel.email']);
    expect(html).toContain(en['leads.detail.saved']);
  });

  it('E1 yes excludes the lead with the reason and no diagnosis is saved', async () => {
    const leadId = seedLead();
    await post(observationsPath(leadId), REP_A, formFor({ E1: 'yes' }));
    expect(leadRow(leadId)).toEqual({ state: 'Excluded', eligibility: 'excluded' });
    expect(countRows('diagnoses', leadId)).toBe(0);
    const html = await (await get(detailPath(leadId), REP_A)).text();
    expect(html).toContain(en['leads.detail.exclusion.solicitation_refused']);
  });

  it('E3 yes routes the lead to headquarters', async () => {
    const leadId = seedLead();
    await post(observationsPath(leadId), REP_A, formFor({ E3: 'yes' }));
    expect(leadRow(leadId)).toEqual({ state: 'HQRoute', eligibility: 'hq_route' });
  });

  it('an unconfirmed E item holds the lead On hold and is listed as unconfirmed, not no', async () => {
    const leadId = seedLead();
    await post(observationsPath(leadId), REP_A, formFor({ E2: 'unconfirmed' }));
    expect(leadRow(leadId)).toEqual({ state: 'OnHold', eligibility: 'on_hold' });
    const stored = db
      .prepare("SELECT value, evidence_url, observed_on FROM observations WHERE lead_id = ? AND item_id = 'E2'")
      .get(leadId) as { value: string; evidence_url: string | null; observed_on: string | null };
    expect(stored).toEqual({ value: 'null', evidence_url: null, observed_on: null });
    const html = await (await get(detailPath(leadId), REP_A)).text();
    expect(html).toContain(en['leads.detail.onHold.heading']);
  });

  it('completing the held item returns the lead to Candidate', async () => {
    const leadId = seedLead();
    await post(observationsPath(leadId), REP_A, formFor({ E2: 'unconfirmed' }));
    await post(observationsPath(leadId), REP_A, formFor({ E2: 'no' }));
    expect(leadRow(leadId)).toEqual({ state: 'Candidate', eligibility: 'eligible' });
  });

  it('a store on the workspace stop ledger is excluded (stop_requested)', async () => {
    const leadId = seedLead();
    db.prepare(
      "INSERT INTO opt_outs (workspace_id, store_url, source, created_at) VALUES (?, ?, 'opt_out_page', ?)",
    ).run(W1, STORE, NOW_JST);
    await post(observationsPath(leadId), REP_A, formFor());
    expect(leadRow(leadId).state).toBe('Excluded');
    const html = await (await get(detailPath(leadId), REP_A)).text();
    expect(html).toContain(en['leads.detail.exclusion.stop_requested']);
  });

  it('another rep holding the store within the lock excludes the lead (duplicate)', async () => {
    seedLead({ repSub: REP_B, lockUntil: '2027-01-08' });
    const leadId = seedLead({ repSub: REP_A });
    await post(observationsPath(leadId), REP_A, formFor());
    expect(leadRow(leadId).state).toBe('Excluded');
  });

  it('a diagnosis below medium severity moves the lead to NotFit', async () => {
    const leadId = seedLead();
    await post(observationsPath(leadId), REP_A, formFor({ D3: 'yes', D4: '2026-12-08' }));
    expect(leadRow(leadId)).toEqual({ state: 'NotFit', eligibility: 'eligible' });
  });

  it('observations older than the validity period are not diagnosed and ask for re-observation', async () => {
    const leadId = seedLead();
    const old = formFor({ D1: 'yes', D4: '2026-12-01' }, {});
    for (const id of ITEMS) old[`date_${id}`] = '2026-10-01';
    const res = await post(observationsPath(leadId), REP_A, old);
    expect(res.status).toBe(303);
    expect(countRows('diagnoses', leadId)).toBe(0);
    const html = await (await get(detailPath(leadId), REP_A)).text();
    expect(html).toContain(en['leads.detail.diagnosis.expired']);
  });
});

describe('observation save: input validation (requirements 4.1)', () => {
  it('an evidence URL outside the allowed page types is refused and nothing is saved', async () => {
    const leadId = seedLead();
    const form = formFor();
    form.url_A1 = 'https://news.example.jp/article';
    const res = await post(observationsPath(leadId), REP_A, form);
    expect(res.status).toBe(400);
    expect(countRows('observations', leadId)).toBe(0);
    expect(leadRow(leadId).state).toBe('Candidate');
    expect(await res.text()).toContain(en['leads.detail.error.evidence_url_rejected']);
  });

  it('a confirmed item without its observed date is refused', async () => {
    const leadId = seedLead();
    const form = formFor();
    form.date_D1 = '';
    const res = await post(observationsPath(leadId), REP_A, form);
    expect(res.status).toBe(400);
    expect(countRows('observations', leadId)).toBe(0);
  });
});

describe('observation time measurement (requirements 11.6)', () => {
  it('records the seconds spent on the observation form as an observation_time event', async () => {
    const leadId = seedLead();
    await post(observationsPath(leadId), REP_A, formFor({}, { openedAt: String(NOW_SECONDS - 120) }));
    const row = db
      .prepare("SELECT name, payload FROM metric_events WHERE lead_id = ? AND name = 'observation_time'")
      .get(leadId) as {
      name: string;
      payload: string;
    };
    expect(row).toEqual({ name: 'observation_time', payload: '{"seconds":120}' });
  });

  it('does not record a time that is missing or out of range, and still saves', async () => {
    const leadId = seedLead();
    const res = await post(observationsPath(leadId), REP_A, formFor({}, { openedAt: 'soon' }));
    expect(res.status).toBe(303);
    expect(countRows('observations', leadId)).toBe(17);
    expect(metricEvents(leadId).map((e) => e.name)).not.toContain('observation_time');
  });
});

interface MetricRow {
  name: string;
  payload: string;
}

function metricEvents(leadId: string): MetricRow[] {
  return db
    .prepare('SELECT name, payload FROM metric_events WHERE lead_id = ? ORDER BY rowid')
    .all(leadId) as unknown as MetricRow[];
}

// Requirements 11.6: each judgement made by an observation save is recorded (excluded and not_fit with their
// reason, eligible, fit with the primary axis) so the funnel and the weekly reasons can count it.
describe('observation save: judgement measurement events (requirements 11.6)', () => {
  it('an eligible store with a fit diagnosis records eligible and fit with the diagnosis primary axis', async () => {
    const leadId = seedLead();
    await post(observationsPath(leadId), REP_A, formFor());
    const { primary_axis: axis } = db.prepare('SELECT primary_axis FROM diagnoses WHERE lead_id = ?').get(leadId) as {
      primary_axis: string;
    };
    const events = metricEvents(leadId).filter((e) => e.name !== 'observation_time');
    expect(events).toEqual([
      { name: 'eligible', payload: '{}' },
      { name: 'fit', payload: JSON.stringify({ primaryAxis: axis }) },
    ]);
  });

  it('an exclusion records excluded with its reason and no eligible or fit event', async () => {
    const leadId = seedLead();
    await post(observationsPath(leadId), REP_A, formFor({ E1: 'yes' }));
    const events = metricEvents(leadId).filter((e) => e.name !== 'observation_time');
    expect(events).toEqual([{ name: 'excluded', payload: '{"reason":"solicitation_refused"}' }]);
  });

  it('a not-fit diagnosis records not_fit with its reason', async () => {
    const leadId = seedLead();
    await post(observationsPath(leadId), REP_A, formFor({ D3: 'yes', D4: '2026-12-08' }));
    const { primary_axis: axis } = db.prepare('SELECT primary_axis FROM diagnoses WHERE lead_id = ?').get(leadId) as {
      primary_axis: string;
    };
    const events = metricEvents(leadId).filter((e) => e.name !== 'observation_time');
    expect(events).toEqual([
      { name: 'eligible', payload: '{}' },
      { name: 'not_fit', payload: JSON.stringify({ reason: 'minor_issue', primaryAxis: axis }) },
    ]);
  });

  it('saving the same observations twice records each judgement once', async () => {
    const leadId = seedLead();
    await post(observationsPath(leadId), REP_A, formFor());
    await post(observationsPath(leadId), REP_A, formFor());
    const events = metricEvents(leadId).filter((e) => e.name !== 'observation_time');
    expect(events.map((e) => e.name)).toEqual(['eligible', 'fit']);
  });

  it('re-saving an exclusion with the same reason records it once', async () => {
    const leadId = seedLead();
    await post(observationsPath(leadId), REP_A, formFor({ E1: 'yes' }));
    await post(observationsPath(leadId), REP_A, formFor({ E1: 'yes' }));
    const events = metricEvents(leadId).filter((e) => e.name !== 'observation_time');
    expect(events).toEqual([{ name: 'excluded', payload: '{"reason":"solicitation_refused"}' }]);
  });

  it('a changed result records a new event', async () => {
    const leadId = seedLead();
    await post(observationsPath(leadId), REP_A, formFor());
    await post(observationsPath(leadId), REP_A, formFor({ D3: 'yes', D4: '2026-12-08' }));
    const names = metricEvents(leadId)
      .filter((e) => e.name !== 'observation_time')
      .map((e) => e.name);
    expect(names).toEqual(['eligible', 'fit', 'not_fit']);
  });

  it('a held lead (unconfirmed item) records no judgement event', async () => {
    const leadId = seedLead();
    await post(observationsPath(leadId), REP_A, formFor({ E2: 'unconfirmed' }));
    const events = metricEvents(leadId).filter((e) => e.name !== 'observation_time');
    expect(events).toEqual([]);
  });
});

describe('lead detail rendering (requirements 4.6, 11.5)', () => {
  it('shows the usable channels, with the reason for each unusable one', async () => {
    db.prepare(
      'INSERT INTO sender_profiles (workspace_id, business_name, address_or_url, contact_url) VALUES (?, ?, ?, ?)',
    ).run(W1, 'Sender Co', 'https://sender.example/about', 'https://sender.example/contact');
    const leadId = seedLead();
    await post(observationsPath(leadId), REP_A, formFor({ M1: 'third_party_only', M3: 'yes' }));
    const html = await (await get(detailPath(leadId), REP_A)).text();
    expect(html).toContain(en['leads.detail.channel.reason.mail_source_not_store_site'].replace(/'/g, '&#39;'));
    expect(html).toContain(en['leads.detail.channel.phone_visit']);
  });

  it('does not render an evidence link that is not http or https', async () => {
    const leadId = seedLead();
    await post(observationsPath(leadId), REP_A, formFor());
    db.prepare("UPDATE observations SET evidence_url = 'javascript:alert(1)' WHERE lead_id = ? AND item_id = 'D1'").run(
      leadId,
    );
    const html = await (await get(detailPath(leadId), REP_A)).text();
    expect(html).not.toContain('href="javascript:');
  });

  it('escapes the store name and evidence text', async () => {
    const leadId = seedLead({ tradeName: '<img src=x onerror=alert(1)>' });
    const html = await (await get(detailPath(leadId), REP_A)).text();
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x');
  });

  it('renders no inline style attributes (CSP style-src is nonce-only)', async () => {
    const leadId = seedLead();
    await post(observationsPath(leadId), REP_A, formFor());
    const html = await (await get(detailPath(leadId), REP_A)).text();
    expect(html).not.toMatch(/\sstyle="/);
  });
});

describe('lead detail copy keys (requirements 11.5)', () => {
  it('every key the views build at run time exists in en.json', () => {
    const itemIds = [
      'E1',
      'E2',
      'E3',
      'M1',
      'M2',
      'M3',
      'D1',
      'D2',
      'D3',
      'D4',
      'C1',
      'C2',
      'C3',
      'A1',
      'A2',
      'A3',
      'R1',
    ];
    const keys = [
      ...itemIds.map((id) => `leads.detail.item.${id}`),
      ...['eligibility', 'channel', 'discovery', 'selection', 'action', 'return'].map(
        (c) => `leads.detail.section.${c}`,
      ),
      ...['yes', 'no', 'unconfirmed'].map((c) => `leads.detail.answer.${c}`),
      ...['store_site', 'third_party_only', 'none', 'unconfirmed'].map((c) => `leads.detail.mailSource.${c}`),
      ...[
        'value_invalid',
        'evidence_missing',
        'evidence_url_rejected',
        'observed_on_invalid',
        'observed_on_future',
      ].map((c) => `leads.detail.error.${c}`),
      ...['eligible', 'on_hold', 'excluded', 'hq_route'].map((s) => `leads.detail.eligibility.${s}`),
      ...['stop_requested', 'refused', 'closed_or_long_leave', 'solicitation_refused', 'duplicate'].map(
        (r) => `leads.detail.exclusion.${r}`,
      ),
      ...['discovery', 'selection', 'action', 'return'].map((a) => `leads.detail.axis.${a}`),
      ...['none', 'low', 'medium', 'high', 'cannot_assess'].map((s) => `leads.detail.severity.${s}`),
      ...['fit', 'minorIssue', 'noCandidate', 'noAxis'].map((f) => `leads.detail.fit.${f}`),
      ...['email', 'contact_form', 'instagram_dm', 'phone_visit'].map((c) => `leads.detail.channel.${c}`),
      ...[
        'mail_source_not_store_site',
        'mail_source_unconfirmed',
        'sender_profile_missing',
        'form_not_available',
        'form_unconfirmed',
        'dm_not_available',
        'dm_unconfirmed',
        'dm_reserved_for_first_contact',
        'solicitation_refused',
        'solicitation_unconfirmed',
      ].map((r) => `leads.detail.channel.reason.${r}`),
      ...LEAD_STATES.map((s) => `leads.state.${s}`),
      ...['hair_salon', 'esthetic_salon', 'restaurant'].map((i) => `leads.industry.${i}`),
    ];
    const missing = keys.filter((key) => !Object.hasOwn(en, key));
    expect(missing).toEqual([]);
  });
});

describe('lead detail route source (requirements 11.5 conventions)', () => {
  it('the lead detail route and views hold no hardcoded user-facing text', () => {
    const findings = scan(ROOT, ['src/app/views/lead-detail', 'src/app/routes'], ['.tsx', '.ts'], findHardcodedStrings);
    expect(findings.filter((f) => f.file.includes('lead-detail'))).toEqual([]);
    expect(listFiles(resolve(ROOT, 'src/app/views/lead-detail'), ['.tsx']).length).toBeGreaterThan(0);
  });
});

describe('axis labels follow the design mock (issue 16)', () => {
  it('names the second axis Choice on the lead detail screen', () => {
    expect(en['leads.detail.axis.selection']).toBe('Choice');
    expect(en['leads.detail.section.selection']).toBe('Choice');
  });
});
