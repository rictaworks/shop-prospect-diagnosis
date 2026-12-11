import type { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import en from '../../src/app/i18n/en.json';
import { createSessionToken } from '../../src/app/auth/session';
import type { AppEnvironment } from '../../src/app/env';
import { sha256Hex } from '../../src/app/auth/crypto';
import { createLeadDetailRoutes } from '../../src/app/routes/lead-detail';
import { createLeadDraftRoutes } from '../../src/app/routes/lead-draft';
import { createDashboardRoutes } from '../../src/app/routes/dashboard';
import { D1WeeklyAggregateSource } from '../../src/app/adapters/d1/weekly-source';
import type { D1Like } from '../../src/app/adapters/d1/database';
import type { AiResult, ByokCredential, MessageDrafter } from '../../src/core/ports';
import type { DraftResult } from '../../src/core/types';
import type { DraftAttempt } from '../../src/app/adapters/gemini';
import {
  ORIGIN,
  SESSION_COOKIE,
  SESSION_SECRET,
  createTestApp,
  createTestDb,
  testEnv,
  type TestEnv,
} from './auth/harness';

// Requirements 4.5, 5.1 to 5.4, 10, 11.3, 11.6: drafting on the lead detail screen. A fake drafter stands in for
// Gemini, so nothing here reaches the network. The system never sends a message.

const NOW = new Date('2026-12-10T09:00:00+09:00');
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000);
const NOW_JST = '2026-12-10T09:00:00+09:00';
const OWNER = 'owner-sub';
const REP_A = 'rep-a-sub';
const REP_B = 'rep-b-sub';
const OUTSIDER = 'outsider-sub';
const W1 = 'ws-1';
const BASE = 'https://app.example.jp';
const STORE = 'aoba-hair.example';
const OWN = 'https://aoba-hair.example/';
const MAPS = 'https://maps.google.com/?cid=1';
const INSTAGRAM = 'https://instagram.com/aoba_hair';
const KEY = 'AIza-secret-test-key-value';
const BANNED_WORD = '必ず';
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
const ELIGIBLE: Record<string, string> = {
  E1: 'no',
  E2: 'no',
  E3: 'no',
  M1: 'store_site',
  M2: 'yes',
  M3: 'yes',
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
const ADDRESSEE = 'Aoba Hair ご担当者様';
const INTRO = 'Sample Sender Co. here.';
const REPLY_OPTIONAL = '返信は任意です。';
/** Puts the F5 fixed prose (introduction right after the addressee, optional-reply line) into a skeleton. */
function withProse(body: string): string {
  return body.replace(`${ADDRESSEE}\n`, `${ADDRESSEE}\n${INTRO}\n${REPLY_OPTIONAL}\n`);
}
const HAND_SENTENCE = 'Business hours are not listed on the profile.';
const claimForm = (sentence: string, itemId: string, figure: string) => ({
  claimsSubmitted: '1',
  claimSentence: sentence,
  claimItemId: itemId,
  claimFigure: figure,
});
const SENDER = ['Sample Sender Co.', 'https://sender.example.com', 'https://sender.example.com/contact'] as const;

let db: DatabaseSync;
let env: TestEnv;
let counter: number;
let calls: { request: DraftAttempt; credential: ByokCredential }[];
let script: AiResult<DraftResult>[];

/** A fake Gemini: returns the scripted results in order and records what it was asked. */
const drafter: MessageDrafter = {
  async draft(request, credential) {
    calls.push({ request: request as DraftAttempt, credential });
    const next = script.shift();
    if (next === undefined) throw new Error('no scripted result');
    return next;
  },
};

beforeEach(() => {
  db = createTestDb();
  env = testEnv(db, { APP_BASE_URL: BASE });
  counter = 0;
  calls = [];
  script = [];
  for (const [sub, name] of [
    [OWNER, 'Owner'],
    [REP_A, 'Rep A'],
    [REP_B, 'Rep B'],
    [OUTSIDER, 'Outsider'],
  ] as const) {
    db.prepare('INSERT INTO users (sub, display_name) VALUES (?, ?)').run(sub, name);
  }
  db.prepare('INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)').run(W1, 'Workspace 1', NOW_JST);
  db.prepare('INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)').run('ws-2', 'Workspace 2', NOW_JST);
  member(W1, OWNER, 'Owner');
  member(W1, REP_A, 'Rep');
  member(W1, REP_B, 'Rep');
  member('ws-2', OUTSIDER, 'Owner');
  for (const [axis, description, priority] of [
    ['discovery', 'Discovery service', 1],
    ['selection', 'Selection service', 2],
    ['action', 'Action service', 3],
    ['repeat', 'Return service', 4],
  ] as const) {
    db.prepare(
      'INSERT INTO service_offerings (id, workspace_id, axis, priority, description) VALUES (?, ?, ?, ?, ?)',
    ).run(`svc-${axis}`, W1, axis, priority, description);
  }
  db.prepare(
    'INSERT INTO sender_profiles (workspace_id, business_name, address_or_url, contact_url) VALUES (?, ?, ?, ?)',
  ).run(W1, ...SENDER);
});

afterEach(() => db.close());

function member(workspaceId: string, sub: string, role: 'Owner' | 'Rep'): void {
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
  built.use('*', async (c, next) => {
    c.set('appEnv', 'production');
    await next();
  });
  built.route('/', createLeadDetailRoutes(deps));
  built.route('/', createLeadDraftRoutes(deps, { drafter }));
  built.route('/', createDashboardRoutes(deps));
  return built;
}

async function cookieFor(sub: string): Promise<string> {
  return `${SESSION_COOKIE}=${await createSessionToken(sub, SESSION_SECRET, NOW_SECONDS)}`;
}

function seedLead(options: { repSub?: string; state?: string } = {}): string {
  counter += 1;
  const id = `lead-${counter}`;
  db.prepare('INSERT OR IGNORE INTO stores (normalized_url) VALUES (?)').run(STORE);
  db.prepare(
    'INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES (?, ?, ?, ?, ?)',
  ).run(W1, STORE, 'Aoba Hair', 'hair_salon', 'Setagaya');
  db.prepare(
    `INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, lock_until, dormant_count, optout_token_hash)
     VALUES (?, ?, ?, ?, ?, NULL, 0, ?)`,
  ).run(id, W1, STORE, options.repSub ?? REP_A, options.state ?? 'Candidate', `old-hash-${id}`);
  return id;
}

function observationForm(answers: Record<string, string> = {}): Record<string, string> {
  const values: Record<string, string> = { ...ELIGIBLE, ...answers };
  const form: Record<string, string> = { openedAt: String(NOW_SECONDS - 120) };
  for (const id of ITEMS) {
    const value = values[id];
    const unconfirmed = value === undefined || value === 'unconfirmed' || value === '';
    if (TRI_STATE.includes(id) || id === 'M1') {
      form[`answer_${id}`] = unconfirmed ? 'unconfirmed' : (value as string);
    } else {
      form[`answer_${id}`] = '';
      form[`value_${id}`] = unconfirmed ? '' : (value as string);
    }
    form[`url_${id}`] = ['D2', 'C1', 'C2', 'C3'].includes(id) ? MAPS : id === 'D4' ? INSTAGRAM : OWN;
    form[`date_${id}`] = '2026-12-08';
  }
  return form;
}

async function post(
  path: string,
  sub: string,
  form: Record<string, string>,
  extra: Record<string, string> = {},
  origin: string | null = ORIGIN,
): Promise<Response> {
  const headers: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded',
    cookie: await cookieFor(sub),
    ...extra,
  };
  if (origin !== null) headers.origin = origin;
  return app().request(path, { method: 'POST', headers, body: new URLSearchParams(form).toString() }, env);
}

async function get(path: string, sub: string): Promise<Response> {
  return app().request(path, { headers: { cookie: await cookieFor(sub) } }, env);
}

const detail = (leadId: string) => `/workspaces/${W1}/leads/${leadId}`;
const keyHeaders = { 'X-Gemini-Key': KEY, 'X-Gemini-Model': 'gemini-test-1' };

/** A lead with eligible observations, a fit diagnosis (primary axis discovery) and a Candidate state. */
async function diagnosedLead(answers: Record<string, string> = {}, repSub = REP_A): Promise<string> {
  const leadId = seedLead({ repSub });
  const res = await post(`${detail(leadId)}/observations`, repSub, observationForm(answers));
  expect(res.status).toBe(303);
  return leadId;
}

function leadRow(id: string): { state: string; next_due_on: string | null; optout_token_hash: string } {
  return db.prepare('SELECT state, next_due_on, optout_token_hash FROM leads WHERE id = ?').get(id) as never;
}

interface DraftRow {
  id: string;
  channel: string;
  body: string;
  status: string;
  sent_at: string | null;
  edit_ratio: number | null;
  ai_body: string | null;
  validation: string;
}

function draftRows(leadId: string): DraftRow[] {
  return db
    .prepare(
      'SELECT id, channel, body, status, sent_at, edit_ratio, ai_body, validation FROM drafts WHERE lead_id = ? ORDER BY rowid',
    )
    .all(leadId) as never;
}

// The observation that makes a lead eligible and diagnosed records eligible and fit (11.6); this helper lists the
// draft-side events only.
function metricNames(leadId: string): { name: string; payload: string }[] {
  return db
    .prepare(
      "SELECT name, payload FROM metric_events WHERE lead_id = ? AND name NOT IN ('observation_time', 'eligible', 'fit') ORDER BY rowid",
    )
    .all(leadId) as never;
}

function aiDraft(extra = ''): AiResult<DraftResult> {
  return {
    ok: true,
    value: {
      body: `${ADDRESSEE}\n${INTRO}\n\nWe saw that business hours are not listed on the profile.${extra}\n${REPLY_OPTIONAL}`,
      claims: [{ sentence: 'We saw that business hours are not listed on the profile.', itemId: 'D3', figure: null }],
    },
  };
}

async function generate(leadId: string, channel = 'contact_form', sub = REP_A): Promise<Response> {
  return post(`${detail(leadId)}/draft/generate`, sub, { channel }, keyHeaders);
}

function tokenIn(body: string): string {
  const match = /\/opt-out\?token=([A-Za-z0-9_-]{22})/.exec(body);
  if (match === null) throw new Error('no opt-out URL in the draft');
  return match[1] as string;
}

describe('generate: guards (requirements 2, 4.5, 5.2)', () => {
  it('refuses a POST without the same-origin header', async () => {
    const leadId = await diagnosedLead();
    const res = await post(`${detail(leadId)}/draft/generate`, REP_A, { channel: 'email' }, keyHeaders, null);
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('production without SITE_BASE_URL: the JSON generate endpoint refuses in JSON, not with the HTML 500 page', async () => {
    const leadId = await diagnosedLead();
    delete env.SITE_BASE_URL;
    const res = await generate(leadId, 'email', OWNER);
    expect(res.status).toBe(403);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual({ status: 'forbidden' });
  });

  it('a non-member gets 404, another rep gets 404, an Owner gets 403, and the drafter is never called', async () => {
    const leadId = await diagnosedLead();
    expect((await generate(leadId, 'email', OUTSIDER)).status).toBe(404);
    expect((await generate(leadId, 'email', REP_B)).status).toBe(404);
    expect((await generate(leadId, 'email', OWNER)).status).toBe(403);
    expect(calls).toHaveLength(0);
    expect(draftRows(leadId)).toHaveLength(0);
  });

  it.each([
    ['not eligible (no observations)', 'none', 'not_eligible'],
    ['diagnosis expired', 'expired', 'diagnosis_expired'],
    ['not a fit', 'not_fit', 'not_fit'],
    ['already replied', 'replied', 'state'],
  ])('is blocked when the lead is %s', async (_name, kind, reason) => {
    let leadId: string;
    if (kind === 'none') leadId = seedLead();
    else if (kind === 'expired') {
      leadId = seedLead();
      const old = observationForm();
      for (const id of ITEMS) old[`date_${id}`] = '2026-10-01';
      await post(`${detail(leadId)}/observations`, REP_A, old);
    } else if (kind === 'not_fit') {
      leadId = await diagnosedLead({ D3: 'yes' });
    } else {
      leadId = await diagnosedLead();
      db.prepare("UPDATE leads SET state = 'Replied' WHERE id = ?").run(leadId);
    }
    const res = await generate(leadId, 'contact_form');
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ status: 'blocked', reason });
    expect(calls).toHaveLength(0);
    expect(draftRows(leadId)).toHaveLength(0);
  });

  it('is blocked without sender information, and for a channel that is not usable', async () => {
    const leadId = await diagnosedLead({ M3: 'no' });
    const dm = await generate(leadId, 'instagram_dm');
    expect(dm.status).toBe(409);
    expect(await dm.json()).toEqual({ status: 'blocked', reason: 'channel_unavailable' });
    const phone = await generate(leadId, 'phone_visit');
    expect(phone.status).toBe(400);
    db.prepare("UPDATE sender_profiles SET business_name = ' ' WHERE workspace_id = ?").run(W1);
    const res = await generate(leadId, 'contact_form');
    expect(await res.json()).toEqual({ status: 'blocked', reason: 'sender_missing' });
    expect(calls).toHaveLength(0);
  });
});

describe('generate: Gemini (requirements 5.2, 11.3)', () => {
  it('passes the browser key and model to the drafter, and the key is stored nowhere', async () => {
    const leadId = await diagnosedLead();
    script = [aiDraft()];
    await generate(leadId);
    expect(calls[0]?.credential).toEqual({ provider: 'gemini', modelName: 'gemini-test-1', apiKey: KEY });
    const request = calls[0]?.request as DraftAttempt;
    expect(request.addresseeLine).toBe(ADDRESSEE);
    expect(request.primaryAxis).toBe('discovery');
    expect(request.channel).toBe('contact_form');
    for (const table of ['drafts', 'leads', 'metric_events', 'observations', 'diagnoses']) {
      expect(JSON.stringify(db.prepare(`SELECT * FROM ${table}`).all())).not.toContain(KEY);
    }
  });

  it.each(['key_missing', 'auth_failed', 'quota_exceeded', 'unsupported_model', 'provider_error'] as const)(
    'stops on %s with the reason, writes nothing, and calls no other model',
    async (failure) => {
      const leadId = await diagnosedLead();
      const before = leadRow(leadId);
      script = [{ ok: false, failure }];
      const res = await generate(leadId);
      expect(await res.json()).toEqual({ status: 'failed', reason: failure });
      expect(calls).toHaveLength(1);
      expect(draftRows(leadId)).toHaveLength(0);
      expect(leadRow(leadId)).toEqual(before);
    },
  );

  it('saves a passing draft, adds the fresh stop URL, moves the lead to Ready and keeps the token hash only', async () => {
    const leadId = await diagnosedLead();
    const before = leadRow(leadId);
    script = [aiDraft()];
    const res = await generate(leadId);
    expect(await res.json()).toEqual({ status: 'drafted', outcome: 'usable' });
    const [row] = draftRows(leadId);
    expect(row?.channel).toBe('contact_form');
    expect(row?.body.startsWith(`${ADDRESSEE}\n`)).toBe(true);
    const token = tokenIn(row?.body ?? '');
    expect(row?.body).toContain(`${BASE}/opt-out?token=${token}`);
    expect(row?.ai_body).toBe(row?.body);
    expect(JSON.parse(row?.validation ?? '{}')).toEqual({ sendable: true });
    expect(leadRow(leadId).state).toBe('Ready');
    const after = leadRow(leadId).optout_token_hash;
    expect(after).not.toBe(before.optout_token_hash);
    expect(after).toBe(await sha256Hex(token));
    expect(JSON.stringify(db.prepare('SELECT * FROM leads').all())).not.toContain(token);
    expect(JSON.stringify(db.prepare('SELECT * FROM metric_events').all())).not.toContain(token);
  });

  it('adds the sender block to an email draft', async () => {
    const leadId = await diagnosedLead();
    script = [aiDraft()];
    await generate(leadId, 'email');
    const body = draftRows(leadId)[0]?.body ?? '';
    for (const part of SENDER) expect(body).toContain(part);
  });

  it('regenerates once with the violations, and a second pass that succeeds is used', async () => {
    const leadId = await diagnosedLead();
    script = [aiDraft(` ${BANNED_WORD}`), aiDraft()];
    const res = await generate(leadId);
    expect(await res.json()).toEqual({ status: 'drafted', outcome: 'usable' });
    expect(calls).toHaveLength(2);
    expect(calls[1]?.request.previousViolations).toEqual([{ rule: 'banned_phrase', bannedCategory: 'guarantee' }]);
  });

  it('keeps a draft that fails twice for manual editing, records the violation kinds and stays Candidate', async () => {
    const leadId = await diagnosedLead();
    script = [aiDraft(` ${BANNED_WORD}`), aiDraft(` ${BANNED_WORD}`)];
    const res = await generate(leadId);
    expect(await res.json()).toEqual({ status: 'drafted', outcome: 'manual_edit' });
    expect(leadRow(leadId).state).toBe('Candidate');
    expect(JSON.parse(draftRows(leadId)[0]?.validation ?? '{}').sendable).toBe(false);
    expect(metricNames(leadId)).toEqual([
      { name: 'draft_violation', payload: '{"rule":"banned_phrase","bannedCategory":"guarantee"}' },
    ]);
  });

  it('applies the banned phrases the Owner added to the workspace', async () => {
    const leadId = await diagnosedLead();
    db.prepare(
      'INSERT INTO workspace_banned_phrases (workspace_id, phrase, created_by, created_at) VALUES (?, ?, ?, ?)',
    ).run(W1, 'special-offer', OWNER, NOW_JST);
    script = [aiDraft(' special-offer'), aiDraft(' special-offer')];
    expect(await (await generate(leadId)).json()).toEqual({ status: 'drafted', outcome: 'manual_edit' });
  });

  it('regenerating before the first send keeps the stop token and the earlier unsent draft', async () => {
    const leadId = await diagnosedLead();
    script = [aiDraft(), aiDraft()];
    await generate(leadId);
    const first = tokenIn(draftRows(leadId)[0]?.body ?? '');
    const hashBefore = leadRow(leadId).optout_token_hash;
    await generate(leadId);
    const rows = draftRows(leadId);
    expect(rows.map((row) => row.status)).toEqual(['active', 'active']);
    expect(tokenIn(rows[1]?.body ?? '')).toBe(first);
    expect(leadRow(leadId).optout_token_hash).toBe(hashBefore);
    expect(leadRow(leadId).optout_token_hash).toBe(await sha256Hex(first));
    // The earlier draft can still be saved (no 409), and sending the newer one voids the other.
    const saved = await post(`${detail(leadId)}/draft/${rows[0]?.id}/save`, REP_A, { body: rows[0]?.body ?? '' });
    expect(saved.status).toBe(303);
    await post(`${detail(leadId)}/draft/${rows[1]?.id}/sent`, REP_A, {});
    expect(draftRows(leadId).map((row) => row.status)).toEqual(['voided', 'active']);
  });

  it('a draft whose stop link was edited away cannot keep the token, so a fresh token replaces it and voids it', async () => {
    const leadId = await diagnosedLead();
    script = [aiDraft(), aiDraft()];
    await generate(leadId);
    const first = tokenIn(draftRows(leadId)[0]?.body ?? '');
    db.prepare('UPDATE drafts SET body = ? WHERE lead_id = ?').run('no link', leadId);
    await generate(leadId);
    const rows = draftRows(leadId);
    expect(rows.map((row) => row.status)).toEqual(['voided', 'active']);
    expect(tokenIn(rows[1]?.body ?? '')).not.toBe(first);
  });

  it('refuses a missing base URL in production with an explicit error and writes nothing', async () => {
    const leadId = await diagnosedLead();
    env = testEnv(db);
    script = [aiDraft()];
    const res = await generate(leadId);
    expect(res.status).toBe(500);
    expect(draftRows(leadId)).toHaveLength(0);
  });
});

describe('manual draft (requirements 5.2)', () => {
  it('creates a starting text with the fixed elements and no AI baseline, and stays Candidate', async () => {
    const leadId = await diagnosedLead();
    const res = await post(`${detail(leadId)}/draft/manual`, REP_A, { channel: 'email' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${detail(leadId)}?draft=manual#draft`);
    const [row] = draftRows(leadId);
    expect(row?.body.startsWith(`${ADDRESSEE}\n`)).toBe(true);
    expect(row?.body).toContain('/opt-out?token=');
    expect(row?.ai_body).toBeNull();
    expect(leadRow(leadId).state).toBe('Candidate');
    expect(calls).toHaveLength(0);
  });

  it('is refused for an Owner, another rep, a blocked lead and an unusable channel', async () => {
    const leadId = await diagnosedLead({ M3: 'no' });
    expect((await post(`${detail(leadId)}/draft/manual`, OWNER, { channel: 'email' })).status).toBe(403);
    expect((await post(`${detail(leadId)}/draft/manual`, REP_B, { channel: 'email' })).status).toBe(404);
    expect((await post(`${detail(leadId)}/draft/manual`, REP_A, { channel: 'instagram_dm' })).status).toBe(409);
    expect(draftRows(leadId)).toHaveLength(0);
  });
});

describe('save and F5 (requirements 5.2, 5.3, 11.6)', () => {
  async function withDraft(): Promise<{ leadId: string; draftId: string; body: string }> {
    const leadId = await diagnosedLead();
    await post(`${detail(leadId)}/draft/manual`, REP_A, { channel: 'contact_form' });
    const [row] = draftRows(leadId);
    return { leadId, draftId: row?.id ?? '', body: row?.body ?? '' };
  }
  const savePath = (leadId: string, draftId: string) => `${detail(leadId)}/draft/${draftId}/save`;

  it('a valid hand-written text is saved, checked, and moves the lead to Ready', async () => {
    const { leadId, draftId, body } = await withDraft();
    const edited = `${withProse(body)}\n${HAND_SENTENCE}`;
    const res = await post(savePath(leadId, draftId), REP_A, { body: edited, ...claimForm(HAND_SENTENCE, 'D3', '') });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${detail(leadId)}?draft=saved#draft`);
    expect(draftRows(leadId)[0]?.body).toBe(edited);
    expect(leadRow(leadId).state).toBe('Ready');
  });

  it('the first line is forced back to the fixed addressee', async () => {
    const { leadId, draftId, body } = await withDraft();
    await post(savePath(leadId, draftId), REP_A, { body: body.replace(ADDRESSEE, 'Dear owner') });
    expect(draftRows(leadId)[0]?.body.startsWith(`${ADDRESSEE}\n`)).toBe(true);
  });

  it('a phone number, a number without a claim and a banned phrase are all reported and measured, and the lead is not Ready', async () => {
    const { leadId, draftId, body } = await withDraft();
    // The bare skeleton already records its own violations (no prose, no claims); count only the ones of this save.
    db.prepare("DELETE FROM metric_events WHERE lead_id = ? AND name = 'draft_violation'").run(leadId);
    const res = await post(savePath(leadId, draftId), REP_A, {
      body: `${withProse(body)}\n${HAND_SENTENCE} Call 03-1234-5678. We raise sales 30 percent. ${BANNED_WORD}.`,
      ...claimForm(HAND_SENTENCE, 'D3', ''),
    });
    expect(res.status).toBe(303);
    const validation = JSON.parse(draftRows(leadId)[0]?.validation ?? '{}');
    expect(validation.sendable).toBe(false);
    const rules = validation.violations.map((violation: { rule: string }) => violation.rule);
    expect(rules).toEqual(expect.arrayContaining(['personal_info', 'figures', 'banned_phrase']));
    expect(leadRow(leadId).state).toBe('Candidate');
    const events = metricNames(leadId).map((event) => event.name);
    expect(events.every((name) => name === 'draft_violation')).toBe(true);
    expect(events.length).toBe(validation.violations.length);
    expect(JSON.stringify(metricNames(leadId))).not.toContain('03-1234');
  });

  it('a stop URL with a token that is not this lead own token fails the stop notice check', async () => {
    const { leadId, draftId, body } = await withDraft();
    const forged = body.replace(/token=[A-Za-z0-9_-]{22}/, `token=${'A'.repeat(22)}`);
    await post(savePath(leadId, draftId), REP_A, { body: forged });
    const validation = JSON.parse(draftRows(leadId)[0]?.validation ?? '{}');
    expect(validation.violations).toEqual(expect.arrayContaining([{ rule: 'opt_out_notice' }]));
  });

  it('refuses an oversized body, an Owner, another rep, a draft of another lead and a cross-origin post', async () => {
    const { leadId, draftId, body } = await withDraft();
    expect((await post(savePath(leadId, draftId), REP_A, { body: 'x'.repeat(3001) })).status).toBe(400);
    expect((await post(savePath(leadId, draftId), OWNER, { body })).status).toBe(403);
    expect((await post(savePath(leadId, draftId), REP_B, { body })).status).toBe(404);
    const other = await diagnosedLead();
    expect((await post(savePath(other, draftId), REP_A, { body })).status).toBe(404);
    expect((await post(savePath(leadId, draftId), REP_A, { body }, {}, null)).status).toBe(403);
    expect(draftRows(leadId)[0]?.body).toBe(body);
  });
});

describe('mark as sent (requirements 5.4, 6.2, 11.6, 1.4)', () => {
  async function readyDraft(): Promise<{ leadId: string; draftId: string; body: string }> {
    const leadId = await diagnosedLead();
    script = [aiDraft()];
    await generate(leadId, 'contact_form');
    const [row] = draftRows(leadId);
    return { leadId, draftId: row?.id ?? '', body: row?.body ?? '' };
  }
  const sentPath = (leadId: string, draftId: string) => `${detail(leadId)}/draft/${draftId}/sent`;

  it('stores the sent text and the edit ratio, records the contact, moves to Contacted and sets the next due date', async () => {
    const { leadId, draftId, body } = await readyDraft();
    const edited = body.replace('We saw', 'Hello. We saw');
    const res = await post(sentPath(leadId, draftId), REP_A, { body: edited });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${detail(leadId)}?draft=sent#draft`);
    const [row] = draftRows(leadId);
    expect(row?.body).toBe(edited);
    expect(row?.sent_at).toBe(NOW_JST);
    expect(row?.edit_ratio).toBeGreaterThan(0);
    expect(row?.edit_ratio).toBeLessThan(0.1);
    expect(leadRow(leadId)).toMatchObject({ state: 'Contacted', next_due_on: '2026-12-17' });
    expect(db.prepare('SELECT kind, channel, occurred_on FROM contact_events WHERE lead_id = ?').all(leadId)).toEqual([
      { kind: 'sent_initial', channel: 'contact_form', occurred_on: '2026-12-10' },
    ]);
    const events = metricNames(leadId);
    expect(events.map((event) => event.name)).toEqual(['sent', 'draft_edit_ratio']);
    expect(JSON.parse(events[0]?.payload ?? '{}')).toEqual({ channel: 'contact_form', primaryAxis: 'discovery' });
  });

  it('a hand-written draft is marked sent without an edit ratio', async () => {
    const leadId = await diagnosedLead();
    await post(`${detail(leadId)}/draft/manual`, REP_A, { channel: 'contact_form' });
    const [row] = draftRows(leadId);
    const text = `${withProse(row?.body ?? '')}\n${HAND_SENTENCE}`;
    await post(`${detail(leadId)}/draft/${row?.id ?? ''}/save`, REP_A, { body: text, ...claimForm(HAND_SENTENCE, 'D3', '') });
    db.prepare("DELETE FROM metric_events WHERE lead_id = ? AND name = 'draft_violation'").run(leadId);
    const res = await post(sentPath(leadId, row?.id ?? ''), REP_A, { body: text });
    expect(res.status).toBe(303);
    expect(draftRows(leadId)[0]?.edit_ratio).toBeNull();
    expect(leadRow(leadId).state).toBe('Contacted');
    expect(metricNames(leadId).map((event) => event.name)).toEqual(['sent']);
  });

  it('a failing text is rejected by the server (422), nothing is sent, and the violation is measured', async () => {
    const { leadId, draftId, body } = await readyDraft();
    const res = await post(sentPath(leadId, draftId), REP_A, { body: `${body}\n${BANNED_WORD}` });
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain(en['leads.draft.check.banned_phrase']);
    expect(html).toContain(en['leads.draft.bannedCategory.guarantee']);
    expect(draftRows(leadId)[0]?.sent_at).toBeNull();
    // The failing text is stored, so the lead no longer has a sendable draft and goes back to Candidate (issue 99).
    expect(leadRow(leadId).state).toBe('Candidate');
    expect(db.prepare('SELECT COUNT(*) AS n FROM contact_events').get()).toEqual({ n: 0 });
    expect(metricNames(leadId).map((event) => event.name)).toEqual(['draft_violation']);
  });

  it('a stored text that fails is rejected even with no body in the request', async () => {
    const { leadId, draftId } = await readyDraft();
    db.prepare('UPDATE drafts SET body = ? WHERE id = ?').run(`${ADDRESSEE}\nno stop link here`, draftId);
    const res = await post(sentPath(leadId, draftId), REP_A, {});
    expect(res.status).toBe(422);
    expect(draftRows(leadId)[0]?.sent_at).toBeNull();
  });

  it('a sent draft cannot be edited, sent again or replaced', async () => {
    const { leadId, draftId, body } = await readyDraft();
    await post(sentPath(leadId, draftId), REP_A, {});
    expect((await post(sentPath(leadId, draftId), REP_A, {})).status).toBe(409);
    expect((await post(`${detail(leadId)}/draft/${draftId}/save`, REP_A, { body: `${body}\nmore` })).status).toBe(409);
    script = [aiDraft()];
    expect((await generate(leadId)).status).toBe(409);
    expect((await post(`${detail(leadId)}/draft/manual`, REP_A, { channel: 'contact_form' })).status).toBe(409);
    expect(draftRows(leadId)).toHaveLength(1);
    expect(draftRows(leadId)[0]?.body).toBe(body);
  });

  it('is refused for an Owner, another rep, a cross-origin post, and a lead outside the first-message states', async () => {
    const { leadId, draftId } = await readyDraft();
    expect((await post(sentPath(leadId, draftId), OWNER, {})).status).toBe(403);
    expect((await post(sentPath(leadId, draftId), REP_B, {})).status).toBe(404);
    expect((await post(sentPath(leadId, draftId), REP_A, {}, {}, 'https://evil.example')).status).toBe(403);
    db.prepare("UPDATE leads SET state = 'OnHold' WHERE id = ?").run(leadId);
    expect((await post(sentPath(leadId, draftId), REP_A, {})).status).toBe(409);
    expect(draftRows(leadId)[0]?.sent_at).toBeNull();
  });

  it('is refused when the diagnosis has expired by send time', async () => {
    const { leadId, draftId } = await readyDraft();
    db.prepare("UPDATE observations SET observed_on = '2026-10-01' WHERE lead_id = ? AND observed_on IS NOT NULL").run(
      leadId,
    );
    expect((await post(sentPath(leadId, draftId), REP_A, {})).status).toBe(409);
    expect(draftRows(leadId)[0]?.sent_at).toBeNull();
  });
});

describe('the draft area on the page (requirements 5, 11.5)', () => {
  it('shows the channel choice, both draft actions and the empty state to the Rep', async () => {
    const leadId = await diagnosedLead();
    const html = await (await get(detail(leadId), REP_A)).text();
    expect(html).toContain(en['leads.draft.heading']);
    expect(html).toContain(en['leads.draft.generate']);
    expect(html).toContain(en['leads.draft.manual']);
    expect(html).toContain(en['leads.draft.empty']);
    expect(html).toContain('id="draft-channel"');
    expect(html).not.toMatch(/\sstyle=/);
  });

  it('shows the text, the F5 result, the claims and the actions for a draft', async () => {
    const leadId = await diagnosedLead();
    script = [aiDraft()];
    await generate(leadId);
    const html = await (await get(`${detail(leadId)}?draft=generated`, REP_A)).text();
    expect(html).toContain(en['leads.draft.ready']);
    expect(html).toContain(en['leads.draft.check.evidence']);
    expect(html).toContain('We saw that business hours are not listed on the profile.');
    expect(html).toContain(en['leads.draft.markSent']);
    expect(html).toContain(en['leads.draft.copy']);
    expect(html).toContain(en['leads.draft.neverSends']);
    expect(html).toContain(en['leads.draft.notice.generated']);
    expect(html).toMatch(/Edited 0% from the AI draft/);
  });

  it('lists each violation with its kind and place and disables Mark as sent', async () => {
    const leadId = await diagnosedLead();
    script = [aiDraft(` ${BANNED_WORD}`), aiDraft(` ${BANNED_WORD}`)];
    await generate(leadId);
    const html = await (await get(detail(leadId), REP_A)).text();
    expect(html).toContain(en['leads.draft.notReady']);
    expect(html).toContain(en['leads.draft.bannedCategory.guarantee']);
    expect(html).toMatch(/id="draft-mark-sent"[^>]*disabled/);
  });

  it('an Owner sees the draft read-only with no actions', async () => {
    const leadId = await diagnosedLead();
    script = [aiDraft()];
    await generate(leadId);
    const html = await (await get(detail(leadId), OWNER)).text();
    expect(html).toContain(en['leads.draft.readOnly']);
    expect(html).not.toContain('id="draft-generate"');
    expect(html).not.toContain('id="draft-mark-sent"');
  });

  it('a sent draft is shown locked, without save or mark-as-sent', async () => {
    const leadId = await diagnosedLead();
    script = [aiDraft()];
    await generate(leadId);
    await post(`${detail(leadId)}/draft/${draftRows(leadId)[0]?.id}/sent`, REP_A, {});
    const html = await (await get(detail(leadId), REP_A)).text();
    expect(html).toContain(en['leads.draft.sentLocked']);
    expect(html).not.toContain('id="draft-mark-sent"');
    expect(html).not.toContain(en['leads.draft.save']);
    expect(html).toContain(en['leads.draft.copy']);
  });

  it('explains why a message cannot be written, and when the base URL is not configured', async () => {
    const blocked = seedLead();
    const html = await (await get(detail(blocked), REP_A)).text();
    expect(html).toContain(en['leads.draft.blocked.not_eligible']);
    const leadId = await diagnosedLead();
    env = testEnv(db);
    const page = await (await get(detail(leadId), REP_A)).text();
    expect(page).toContain(en['leads.draft.baseUrlMissing']);
    expect(page).not.toContain('id="draft-generate"');
  });
});

describe('no sending path (requirements 1.4)', () => {
  it('the draft routes expose no send, mail, DM or call endpoint', async () => {
    const leadId = await diagnosedLead();
    for (const suffix of ['send', 'email', 'dm', 'call']) {
      const res = await post(`${detail(leadId)}/draft/${suffix}`, REP_A, {});
      expect([404, 405]).toContain(res.status);
    }
  });
});

describe('follow-ups and re-engagement (requirements 4.6, 6.2)', () => {
  const sentPath = (leadId: string, draftId: string) => `${detail(leadId)}/draft/${draftId}/sent`;

  /** A lead whose first message was sent today by contact form. Returns the token of its stop URL. */
  async function contactedLead(): Promise<{ leadId: string; token: string }> {
    const leadId = await diagnosedLead();
    script = [aiDraft()];
    await generate(leadId, 'contact_form');
    const row = draftRows(leadId)[0] as DraftRow;
    await post(sentPath(leadId, row.id), REP_A, {});
    return { leadId, token: tokenIn(row.body) };
  }

  /** Moves the recorded first send back in time, as if it happened `from` days ago (dates are JST calendar days). */
  function ageContact(leadId: string, initialOn: string, nextDueOn: string): void {
    db.prepare('UPDATE contact_events SET occurred_on = ? WHERE lead_id = ?').run(initialOn, leadId);
    db.prepare('UPDATE leads SET next_due_on = ? WHERE id = ?').run(nextDueOn, leadId);
  }

  it('a follow-up cannot be written before its due date', async () => {
    const { leadId } = await contactedLead();
    script = [aiDraft()];
    const res = await generate(leadId, 'contact_form');
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ status: 'blocked', reason: 'follow_up_not_due' });
    expect(draftRows(leadId)).toHaveLength(1);
  });

  it('follow-up 1 reuses the stop token, keeps the sent draft, and moves to FollowedUp1 with the next due date', async () => {
    const { leadId, token } = await contactedLead();
    ageContact(leadId, '2026-12-01', '2026-12-08');
    const hashBefore = leadRow(leadId).optout_token_hash;
    script = [aiDraft()];
    expect(await (await generate(leadId, 'contact_form')).json()).toEqual({ status: 'drafted', outcome: 'usable' });
    const rows = draftRows(leadId);
    expect(rows.map((row) => row.status)).toEqual(['active', 'active']);
    expect(tokenIn(rows[1]?.body ?? '')).toBe(token);
    expect(leadRow(leadId).optout_token_hash).toBe(hashBefore);
    expect(leadRow(leadId).state).toBe('Contacted');
    const res = await post(sentPath(leadId, rows[1]?.id ?? ''), REP_A, {});
    expect(res.status).toBe(303);
    expect(leadRow(leadId)).toMatchObject({ state: 'FollowedUp1', next_due_on: '2026-12-24' });
    expect(db.prepare('SELECT kind FROM contact_events WHERE lead_id = ? ORDER BY rowid').all(leadId)).toEqual([
      { kind: 'sent_initial' },
      { kind: 'sent_follow_up' },
    ]);
    expect(metricNames(leadId).filter((event) => event.name === 'sent')).toHaveLength(1);
  });

  it('a follow-up is still possible after the diagnosis expired, because it was valid at the initial send (4.5, 6.2)', async () => {
    const { leadId } = await contactedLead();
    // Observed 2026-11-05 (valid until 2026-12-05); first message sent 2026-11-20; today is later than the validity.
    db.prepare("UPDATE observations SET observed_on = '2026-11-05' WHERE lead_id = ? AND observed_on IS NOT NULL").run(
      leadId,
    );
    ageContact(leadId, '2026-11-20', '2026-11-27');
    script = [aiDraft()];
    expect(await (await generate(leadId, 'contact_form')).json()).toEqual({ status: 'drafted', outcome: 'usable' });
  });

  it('a follow-up never uses Instagram DM, and a DM-only lead is refused with a reason', async () => {
    const { leadId } = await contactedLead();
    ageContact(leadId, '2026-12-01', '2026-12-08');
    const res = await generate(leadId, 'instagram_dm');
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ status: 'blocked', reason: 'channel_unavailable' });
    expect((await post(`${detail(leadId)}/draft/manual`, REP_A, { channel: 'instagram_dm' })).status).toBe(409);
  });

  it('follow-up 2 needs 14 days after follow-up 1, and a third follow-up does not exist', async () => {
    const { leadId } = await contactedLead();
    ageContact(leadId, '2026-12-01', '2026-12-08');
    script = [aiDraft(), aiDraft()];
    await generate(leadId, 'contact_form');
    await post(sentPath(leadId, draftRows(leadId)[1]?.id ?? ''), REP_A, {});
    expect(await (await generate(leadId, 'contact_form')).json()).toEqual({
      status: 'blocked',
      reason: 'follow_up_not_due',
    });

    db.prepare("UPDATE contact_events SET occurred_on = '2026-11-01' WHERE lead_id = ? AND kind = 'sent_initial'").run(
      leadId,
    );
    db.prepare(
      "UPDATE contact_events SET occurred_on = '2026-11-20' WHERE lead_id = ? AND kind = 'sent_follow_up'",
    ).run(leadId);
    db.prepare("UPDATE leads SET next_due_on = '2026-12-04' WHERE id = ?").run(leadId);
    expect(await (await generate(leadId, 'contact_form')).json()).toEqual({ status: 'drafted', outcome: 'usable' });
    const second = draftRows(leadId).at(-1) as DraftRow;
    expect((await post(sentPath(leadId, second.id), REP_A, {})).status).toBe(303);
    expect(leadRow(leadId)).toMatchObject({ state: 'FollowedUp2', next_due_on: '2026-12-24' });
    script = [aiDraft()];
    expect(await (await generate(leadId, 'contact_form')).json()).toEqual({ status: 'blocked', reason: 'state' });
  });

  it('refuses a follow-up when the stop token of the sent message cannot be found', async () => {
    const { leadId } = await contactedLead();
    ageContact(leadId, '2026-12-01', '2026-12-08');
    db.prepare('UPDATE drafts SET body = ? WHERE lead_id = ?').run('no link', leadId);
    const res = await generate(leadId, 'contact_form');
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ status: 'blocked', reason: 'token_unrecoverable' });
    expect(draftRows(leadId)).toHaveLength(1);
  });

  describe('re-engagement from Dormant', () => {
    const reengagePath = (leadId: string) => `${detail(leadId)}/reengage`;

    it('starts once after the due date, back to Candidate, and then needs a fresh draft that reuses the token', async () => {
      const { leadId, token } = await contactedLead();
      db.prepare("UPDATE leads SET state = 'Dormant', dormant_count = 1, next_due_on = '2026-12-01' WHERE id = ?").run(
        leadId,
      );
      const res = await post(reengagePath(leadId), REP_A, {});
      expect(res.status).toBe(303);
      expect(leadRow(leadId).state).toBe('Candidate');
      script = [aiDraft()];
      expect(await (await generate(leadId, 'contact_form')).json()).toEqual({ status: 'drafted', outcome: 'usable' });
      const fresh = draftRows(leadId).at(-1) as DraftRow;
      expect(tokenIn(fresh.body)).toBe(token);
      expect((await post(sentPath(leadId, fresh.id), REP_A, {})).status).toBe(303);
      expect(leadRow(leadId)).toMatchObject({ state: 'Contacted', next_due_on: '2026-12-17' });
      expect(db.prepare('SELECT dormant_count FROM leads WHERE id = ?').get(leadId)).toEqual({ dormant_count: 1 });
    });

    it('is refused before the due date, for a second Dormant, for an Owner and for another rep', async () => {
      const { leadId } = await contactedLead();
      db.prepare("UPDATE leads SET state = 'Dormant', dormant_count = 1, next_due_on = '2027-03-01' WHERE id = ?").run(
        leadId,
      );
      expect((await post(reengagePath(leadId), REP_A, {})).status).toBe(409);
      expect((await post(reengagePath(leadId), OWNER, {})).status).toBe(403);
      expect((await post(reengagePath(leadId), REP_B, {})).status).toBe(404);
      db.prepare('UPDATE leads SET dormant_count = 2, next_due_on = NULL WHERE id = ?').run(leadId);
      expect((await post(reengagePath(leadId), REP_A, {})).status).toBe(409);
      expect((await post(reengagePath(leadId), REP_A, {}, {}, null)).status).toBe(403);
      expect(leadRow(leadId).state).toBe('Dormant');
    });

    it('the page offers the button only when it is allowed', async () => {
      const { leadId } = await contactedLead();
      db.prepare("UPDATE leads SET state = 'Dormant', dormant_count = 1, next_due_on = '2026-12-01' WHERE id = ?").run(
        leadId,
      );
      expect(await (await get(detail(leadId), REP_A)).text()).toContain(en['leads.draft.reengage']);
      db.prepare("UPDATE leads SET next_due_on = '2027-03-01' WHERE id = ?").run(leadId);
      expect(await (await get(detail(leadId), REP_A)).text()).not.toContain(en['leads.draft.reengage']);
    });
  });
});

describe('claims re-entered for an edited or hand-written text (requirements 5.2, 5.3)', () => {
  async function handWritten(): Promise<{ leadId: string; draftId: string; body: string }> {
    const leadId = await diagnosedLead();
    await post(`${detail(leadId)}/draft/manual`, REP_A, { channel: 'contact_form' });
    const [row] = draftRows(leadId);
    return { leadId, draftId: row?.id ?? '', body: row?.body ?? '' };
  }
  const savePath = (leadId: string, draftId: string) => `${detail(leadId)}/draft/${draftId}/save`;

  it('a hand-written sentence with its re-entered claim passes and the claim is stored with the text', async () => {
    const { leadId, draftId, body } = await handWritten();
    const edited = `${withProse(body)}\n${HAND_SENTENCE}`;
    const res = await post(savePath(leadId, draftId), REP_A, { body: edited, ...claimForm(HAND_SENTENCE, 'D3', '') });
    expect(res.status).toBe(303);
    const [row] = draftRows(leadId);
    expect(JSON.parse(row?.validation ?? '{}')).toEqual({ sendable: true });
    expect(leadRow(leadId).state).toBe('Ready');
    const stored = db.prepare('SELECT claims FROM drafts WHERE id = ?').get(draftId) as { claims: string };
    expect(JSON.parse(stored.claims)).toEqual([{ sentence: HAND_SENTENCE, itemId: 'D3', figure: null }]);
  });

  it('a re-entered claim whose sentence is not in the text is a failed evidence check and the lead is not Ready', async () => {
    const { leadId, draftId, body } = await handWritten();
    const edited = `${withProse(body)}\n${HAND_SENTENCE}`;
    await post(savePath(leadId, draftId), REP_A, { body: edited, ...claimForm('Not written in the text.', 'D3', '') });
    const validation = JSON.parse(draftRows(leadId)[0]?.validation ?? '{}');
    expect(validation.sendable).toBe(false);
    expect(validation.violations.map((violation: { rule: string }) => violation.rule)).toContain('evidence');
    expect(leadRow(leadId).state).toBe('Candidate');
  });

  // Issue 75: a sentence missing from the text is told apart from an unconfirmed observation on the page.
  it('says that the sentence is not in the text when a re-entered claim sentence is missing', async () => {
    const { leadId, draftId, body } = await handWritten();
    const edited = `${withProse(body)}\n${HAND_SENTENCE}`;
    await post(savePath(leadId, draftId), REP_A, { body: edited, ...claimForm('Not written in the text.', 'D3', '') });
    const html = await (await get(detail(leadId), REP_A)).text();
    expect(html).toContain(en['leads.draft.where.sentenceMissing']);
    expect(leadRow(leadId).state).toBe('Candidate');
  });

  it('does not say that the sentence is missing when the claim cites an unconfirmed observation', async () => {
    const leadId = await diagnosedLead({ A1: 'unconfirmed' });
    await post(`${detail(leadId)}/draft/manual`, REP_A, { channel: 'contact_form' });
    const [row] = draftRows(leadId);
    const edited = `${withProse(row?.body ?? '')}\n${HAND_SENTENCE}`;
    await post(savePath(leadId, row?.id ?? ''), REP_A, { body: edited, ...claimForm(HAND_SENTENCE, 'A1', '') });
    const html = await (await get(detail(leadId), REP_A)).text();
    expect(html).toContain(en['leads.draft.check.evidence']);
    expect(html).not.toContain(en['leads.draft.where.sentenceMissing']);
  });

  it('a malformed figure is a bad request and nothing is written', async () => {
    const { leadId, draftId, body } = await handWritten();
    const res = await post(savePath(leadId, draftId), REP_A, {
      body: `${withProse(body)}\n${HAND_SENTENCE}`,
      ...claimForm(HAND_SENTENCE, 'D3', 'many'),
    });
    expect(res.status).toBe(400);
    expect(draftRows(leadId)[0]?.body).toBe(body);
  });
});

// Issue 75: a phone or visit first contact closes the first-message round. An unsent first-message draft is voided
// (kept, never deleted), so it can never be marked sent later as follow-up 1 (5.4, 6.2).
describe('phone or visit contact on a Ready lead (issue 75)', () => {
  const sentPath = (leadId: string, draftId: string) => `${detail(leadId)}/draft/${draftId}/sent`;

  async function readyLeadWithDraft(): Promise<{ leadId: string; draftId: string }> {
    const leadId = await diagnosedLead();
    script = [aiDraft()];
    await generate(leadId, 'contact_form');
    expect(leadRow(leadId).state).toBe('Ready');
    return { leadId, draftId: draftRows(leadId)[0]?.id ?? '' };
  }

  it('voids the unsent first-message draft, which can then not be marked sent as follow-up 1', async () => {
    const { leadId, draftId } = await readyLeadWithDraft();
    const res = await post(`${detail(leadId)}/contact/phone-visit`, REP_A, { date: '2026-12-10' });
    expect(res.status).toBe(303);
    expect(leadRow(leadId).state).toBe('Contacted');
    expect(draftRows(leadId)).toMatchObject([{ id: draftId, status: 'voided', sent_at: null }]);

    // The first follow-up falls due; the old first-message draft must still be refused.
    db.prepare('UPDATE contact_events SET occurred_on = ? WHERE lead_id = ?').run('2026-12-01', leadId);
    db.prepare('UPDATE leads SET next_due_on = ? WHERE id = ?').run('2026-12-08', leadId);
    expect((await post(sentPath(leadId, draftId), REP_A, {})).status).toBe(409);
    expect(leadRow(leadId).state).toBe('Contacted');
    expect(db.prepare("SELECT COUNT(*) AS n FROM contact_events WHERE lead_id = ? AND kind = 'sent_follow_up'").get(leadId)).toEqual({ n: 0 });
  });

  it('keeps the draft active when the contact is refused', async () => {
    const { leadId, draftId } = await readyLeadWithDraft();
    expect((await post(`${detail(leadId)}/contact/phone-visit`, REP_A, { date: '2026-12-11' })).status).toBe(400);
    db.prepare("UPDATE leads SET state = 'Contacted' WHERE id = ?").run(leadId);
    expect((await post(`${detail(leadId)}/contact/phone-visit`, REP_A, { date: '2026-12-10' })).status).toBe(409);
    expect(draftRows(leadId)).toMatchObject([{ id: draftId, status: 'active', sent_at: null }]);
  });
});

// Issue 75: the draft request carries the values code calculates from the observations (5.2, 5.3), so the model never
// has to work them out. D4 (last post 2026-12-01, observed 2026-12-08) gives 7 days.
describe('calculated values in the draft request (issue 75)', () => {
  it('passes the calculated figures of the primary-axis observations to the drafter', async () => {
    const leadId = await diagnosedLead();
    script = [aiDraft()];
    expect((await generate(leadId, 'contact_form')).status).toBe(200);
    expect(calls[0]?.request.calculatedFigures).toEqual({ D4: [7] });
  });
});

// Issue 99: a Ready lead must hold a sendable draft (6.1). When a write leaves its draft failing F5, the text is kept
// and the lead goes back to Candidate through a conditional state update; a passing text makes it Ready again.
describe('a Ready lead whose draft fails F5 goes back to Candidate (issue 99)', () => {
  const savePath = (leadId: string, draftId: string) => `${detail(leadId)}/draft/${draftId}/save`;
  const sentPath = (leadId: string, draftId: string) => `${detail(leadId)}/draft/${draftId}/sent`;
  // A Monday far enough ahead that every history row written by this run falls before the end of its week.
  const LATE_WEEK = '2100-01-04';

  async function readyLead(): Promise<{ leadId: string; draftId: string; body: string }> {
    const leadId = await diagnosedLead();
    script = [aiDraft()];
    await generate(leadId, 'contact_form');
    expect(leadRow(leadId).state).toBe('Ready');
    const [row] = draftRows(leadId);
    return { leadId, draftId: row?.id ?? '', body: row?.body ?? '' };
  }

  function history(leadId: string): string[] {
    return (
      db.prepare('SELECT state FROM lead_state_history WHERE lead_id = ? ORDER BY rowid').all(leadId) as { state: string }[]
    ).map((row) => row.state);
  }

  it('saving a failing text keeps the text, moves the lead to Candidate and records Ready to Candidate', async () => {
    const { leadId, draftId, body } = await readyLead();
    const failing = `${body}\n${BANNED_WORD}`;
    const res = await post(savePath(leadId, draftId), REP_A, { body: failing });
    expect(res.status).toBe(303);
    const [row] = draftRows(leadId);
    expect(row?.body).toBe(failing);
    expect(row?.status).toBe('active');
    expect(JSON.parse(row?.validation ?? '{}').sendable).toBe(false);
    expect(leadRow(leadId).state).toBe('Candidate');
    expect(history(leadId).slice(-2)).toEqual(['Ready', 'Candidate']);
  });

  it('the dashboard Ready to send figure and the weekly state counts no longer count the lead as Ready', async () => {
    const { leadId, draftId, body } = await readyLead();
    const before = await (await get(`/workspaces/${W1}/dashboard`, REP_A)).text();
    expect(/data-figure="ready"[^>]*>(\d+)</.exec(before)?.[1]).toBe('1');

    await post(savePath(leadId, draftId), REP_A, { body: `${body}\n${BANNED_WORD}` });
    const after = await (await get(`/workspaces/${W1}/dashboard`, REP_A)).text();
    expect(/data-figure="ready"[^>]*>(\d+)</.exec(after)?.[1]).toBe('0');
    const weekly = await new D1WeeklyAggregateSource(env.DB as unknown as D1Like).aggregate(W1, REP_A, LATE_WEEK);
    expect(weekly.aggregates.leadsByState.Ready).toBe(0);
    expect(weekly.aggregates.leadsByState.Candidate).toBe(1);
  });

  it('a lead sent back to Candidate becomes Ready again once its text passes', async () => {
    const { leadId, draftId, body } = await readyLead();
    await post(savePath(leadId, draftId), REP_A, { body: `${body}\n${BANNED_WORD}` });
    expect(leadRow(leadId).state).toBe('Candidate');
    const res = await post(savePath(leadId, draftId), REP_A, { body });
    expect(res.status).toBe(303);
    expect(leadRow(leadId).state).toBe('Ready');
    expect(history(leadId).slice(-3)).toEqual(['Ready', 'Candidate', 'Ready']);
  });

  it('saving a passing text keeps a Ready lead Ready and writes no history row', async () => {
    const { leadId, draftId, body } = await readyLead();
    const rows = history(leadId).length;
    await post(savePath(leadId, draftId), REP_A, { body: body.replace('We saw', 'Hello. We saw') });
    expect(leadRow(leadId).state).toBe('Ready');
    expect(history(leadId)).toHaveLength(rows);
  });

  it('the state change is conditional on Ready: a lead moved meanwhile is not overwritten, the text is still saved', async () => {
    const { leadId, draftId, body } = await readyLead();
    const rows = history(leadId).length;
    // Another actor stops the lead between the read and the state write (the draft update runs in between).
    db.exec(
      `CREATE TRIGGER move_lead_meanwhile AFTER UPDATE OF body ON drafts BEGIN
         UPDATE leads SET state = 'Stopped' WHERE id = NEW.lead_id;
       END`,
    );
    const failing = `${body}\n${BANNED_WORD}`;
    const res = await post(savePath(leadId, draftId), REP_A, { body: failing });
    db.exec('DROP TRIGGER move_lead_meanwhile');
    expect(res.status).toBe(303);
    expect(draftRows(leadId)[0]?.body).toBe(failing);
    expect(leadRow(leadId).state).toBe('Stopped');
    expect(history(leadId)).toHaveLength(rows);
  });

  it('mark as sent still refuses a failing text (422) and the lead goes back to Candidate without a contact', async () => {
    const { leadId, draftId, body } = await readyLead();
    const res = await post(sentPath(leadId, draftId), REP_A, { body: `${body}\n${BANNED_WORD}` });
    expect(res.status).toBe(422);
    expect(draftRows(leadId)[0]?.sent_at).toBeNull();
    expect(leadRow(leadId).state).toBe('Candidate');
    expect(history(leadId).slice(-2)).toEqual(['Ready', 'Candidate']);
    expect(db.prepare('SELECT COUNT(*) AS n FROM contact_events WHERE lead_id = ?').get(leadId)).toEqual({ n: 0 });
    // Marking the stored failing text as sent from Candidate is refused as well.
    expect((await post(sentPath(leadId, draftId), REP_A, {})).status).toBe(422);
    expect(leadRow(leadId).state).toBe('Candidate');
  });

  it('a regeneration that fails F5 twice sends a Ready lead back to Candidate', async () => {
    const { leadId } = await readyLead();
    script = [aiDraft(` ${BANNED_WORD}`), aiDraft(` ${BANNED_WORD}`)];
    expect(await (await generate(leadId)).json()).toEqual({ status: 'drafted', outcome: 'manual_edit' });
    expect(leadRow(leadId).state).toBe('Candidate');
    expect(history(leadId).slice(-2)).toEqual(['Ready', 'Candidate']);
  });

  it('a regeneration that passes keeps a Ready lead Ready', async () => {
    const { leadId } = await readyLead();
    const rows = history(leadId).length;
    script = [aiDraft()];
    expect(await (await generate(leadId)).json()).toEqual({ status: 'drafted', outcome: 'usable' });
    expect(leadRow(leadId).state).toBe('Ready');
    expect(history(leadId)).toHaveLength(rows);
  });

  it('starting a hand-written text on a Ready lead, which fails F5 until written, sends it back to Candidate', async () => {
    const { leadId } = await readyLead();
    const res = await post(`${detail(leadId)}/draft/manual`, REP_A, { channel: 'contact_form' });
    expect(res.status).toBe(303);
    expect(JSON.parse(draftRows(leadId).at(-1)?.validation ?? '{}').sendable).toBe(false);
    expect(leadRow(leadId).state).toBe('Candidate');
    expect(history(leadId).slice(-2)).toEqual(['Ready', 'Candidate']);
  });
});

// Issue 101: markReady writes Ready only while the lead is still Candidate and the text that passed is still its latest
// active, sendable draft, checked in the same batch as the write. A refused write is not an error and records nothing.
describe('a passing text makes a lead Ready only when nothing changed meanwhile (issue 101)', () => {
  const savePath = (leadId: string, draftId: string) => `${detail(leadId)}/draft/${draftId}/save`;

  function history(leadId: string): string[] {
    return (
      db.prepare('SELECT state FROM lead_state_history WHERE lead_id = ? ORDER BY rowid').all(leadId) as { state: string }[]
    ).map((row) => row.state);
  }

  /** A Candidate lead whose only draft fails F5, with the passing text that would make it Ready. */
  async function candidateWithFailingDraft(): Promise<{ leadId: string; draftId: string; passing: string }> {
    const leadId = await diagnosedLead();
    script = [aiDraft()];
    await generate(leadId, 'contact_form');
    const [row] = draftRows(leadId);
    const draftId = row?.id ?? '';
    const passing = row?.body ?? '';
    await post(savePath(leadId, draftId), REP_A, { body: `${passing}\n${BANNED_WORD}` });
    expect(leadRow(leadId).state).toBe('Candidate');
    return { leadId, draftId, passing };
  }

  const FAILING_VALIDATION = JSON.stringify({ sendable: false, violations: [{ rule: 'banned_phrase' }] });

  it('a passing save on a Candidate lead makes it Ready and records Candidate to Ready', async () => {
    const { leadId, draftId, passing } = await candidateWithFailingDraft();
    const res = await post(savePath(leadId, draftId), REP_A, { body: passing });
    expect(res.status).toBe(303);
    expect(leadRow(leadId).state).toBe('Ready');
    expect(history(leadId).slice(-2)).toEqual(['Candidate', 'Ready']);
  });

  it('a passing save does not make Ready a lead stopped after the request read it, and writes no history', async () => {
    const { leadId, draftId, passing } = await candidateWithFailingDraft();
    const rows = history(leadId).length;
    db.exec(
      `CREATE TRIGGER stop_lead_meanwhile AFTER UPDATE OF body ON drafts BEGIN
         UPDATE leads SET state = 'Stopped' WHERE id = NEW.lead_id;
       END`,
    );
    const res = await post(savePath(leadId, draftId), REP_A, { body: passing });
    db.exec('DROP TRIGGER stop_lead_meanwhile');
    // Same as markNotReady: no error, the text is saved, and the lead keeps the state the other actor gave it.
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toContain('draft=saved');
    expect(draftRows(leadId)[0]?.body).toBe(passing);
    expect(leadRow(leadId).state).toBe('Stopped');
    expect(history(leadId)).toHaveLength(rows);
  });

  it('a passing save does not make Ready a lead moved to another non-Candidate state meanwhile', async () => {
    const { leadId, draftId, passing } = await candidateWithFailingDraft();
    const rows = history(leadId).length;
    db.exec(
      `CREATE TRIGGER hold_lead_meanwhile AFTER UPDATE OF body ON drafts BEGIN
         UPDATE leads SET state = 'OnHold' WHERE id = NEW.lead_id;
       END`,
    );
    const res = await post(savePath(leadId, draftId), REP_A, { body: passing });
    db.exec('DROP TRIGGER hold_lead_meanwhile');
    expect(res.status).toBe(303);
    expect(leadRow(leadId).state).toBe('OnHold');
    expect(history(leadId)).toHaveLength(rows);
  });

  it('a passing draft that a failing draft saved after it replaced as the latest does not make the lead Ready', async () => {
    const { leadId, draftId, passing } = await candidateWithFailingDraft();
    const rows = history(leadId).length;
    db.exec(
      `CREATE TRIGGER newer_failing_draft AFTER UPDATE OF body ON drafts BEGIN
         INSERT INTO drafts (id, lead_id, channel, body, claims, validation)
         VALUES ('newer-failing', NEW.lead_id, NEW.channel, NEW.body || '${BANNED_WORD}', '[]', '${FAILING_VALIDATION}');
       END`,
    );
    const res = await post(savePath(leadId, draftId), REP_A, { body: passing });
    db.exec('DROP TRIGGER newer_failing_draft');
    expect(res.status).toBe(303);
    expect(draftRows(leadId).at(-1)?.id).toBe('newer-failing');
    expect(leadRow(leadId).state).toBe('Candidate');
    expect(history(leadId)).toHaveLength(rows);
  });

  it('a passing draft overwritten by a failing save of the same draft meanwhile does not make the lead Ready', async () => {
    const { leadId, draftId, passing } = await candidateWithFailingDraft();
    const rows = history(leadId).length;
    db.exec(
      `CREATE TRIGGER same_draft_failing AFTER UPDATE OF body ON drafts BEGIN
         UPDATE drafts SET validation = '${FAILING_VALIDATION}' WHERE id = NEW.id;
       END`,
    );
    const res = await post(savePath(leadId, draftId), REP_A, { body: passing });
    db.exec('DROP TRIGGER same_draft_failing');
    expect(res.status).toBe(303);
    expect(leadRow(leadId).state).toBe('Candidate');
    expect(history(leadId)).toHaveLength(rows);
  });

  it('a usable generation does not make Ready a lead stopped meanwhile', async () => {
    const leadId = await diagnosedLead();
    const rows = history(leadId).length;
    db.exec(
      `CREATE TRIGGER stop_on_insert AFTER INSERT ON drafts BEGIN
         UPDATE leads SET state = 'Stopped' WHERE id = NEW.lead_id;
       END`,
    );
    script = [aiDraft()];
    const res = await generate(leadId, 'contact_form');
    db.exec('DROP TRIGGER stop_on_insert');
    expect(await res.json()).toEqual({ status: 'drafted', outcome: 'usable' });
    expect(leadRow(leadId).state).toBe('Stopped');
    expect(history(leadId)).toHaveLength(rows);
  });

  it('a usable generation with a newer failing draft saved after it does not make the lead Ready', async () => {
    const leadId = await diagnosedLead();
    const rows = history(leadId).length;
    db.exec(
      `CREATE TRIGGER newer_on_insert AFTER INSERT ON drafts WHEN NEW.id <> 'newer-failing' BEGIN
         INSERT INTO drafts (id, lead_id, channel, body, claims, validation)
         VALUES ('newer-failing', NEW.lead_id, NEW.channel, NEW.body || '${BANNED_WORD}', '[]', '${FAILING_VALIDATION}');
       END`,
    );
    script = [aiDraft()];
    const res = await generate(leadId, 'contact_form');
    db.exec('DROP TRIGGER newer_on_insert');
    expect(await res.json()).toEqual({ status: 'drafted', outcome: 'usable' });
    expect(leadRow(leadId).state).toBe('Candidate');
    expect(history(leadId)).toHaveLength(rows);
  });
});
