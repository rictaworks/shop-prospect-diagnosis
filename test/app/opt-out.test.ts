import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { D1Like, D1Statement } from '../../src/app/adapters/d1/database';
import { type AppEnvironment, resolveAppEnv } from '../../src/app/env';
import { requestLogger } from '../../src/app/logger';
import { localeMiddleware } from '../../src/app/i18n/middleware';
import { createOptOutRoutes } from '../../src/app/routes/opt-out';
import { hashOptOutToken } from '../../src/core/opt-out';
import en from '../../src/app/i18n/en.json';
import ja from '../../src/app/i18n/ja.json';
import worker from '../../src/app/index';

// Requirements 10 (F10), 14.3 (sequence), 11.5 (opt-out screen), 11.6 (measurement), 11.4.
const MIGRATIONS = [
  '0001_init.sql',
  '0002_meeting_next_on.sql',
  '0003_notifications.sql',
  '0005_notifications_recipient_unique.sql',
  '0006_banned_phrases.sql',
  '0007_weekly_retroactive.sql',
  '0010_workspace_store_profiles.sql',
  '0011_lead_state_history.sql',
]
  .map((name) => readFileSync(resolve(__dirname, '../../migrations', name), 'utf8'))
  .join('\n');

const TOKEN = 'abcdefghijklmnopqrstuv';
const OTHER_TOKEN = 'zyxwvutsrqponmlkjihgfe';
const SITE_KEY = '0x4AAAAAAAsitekey';
const SECRET_KEY = 'secret-value-for-tests';
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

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
          stmt.run(...bound);
          return {};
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

type Env = Record<string, unknown>;

let db: DatabaseSync;
let fetchMock: ReturnType<typeof vi.fn>;

async function seedLead(state: string, token = TOKEN, id = 'lead-1'): Promise<void> {
  db.prepare("INSERT OR IGNORE INTO users (sub, display_name) VALUES ('rep-sub', 'Rep')").run();
  db.prepare(
    "INSERT OR IGNORE INTO workspaces (id, name, created_at) VALUES ('ws-1', 'WS', '2026-12-01T09:00:00+09:00')",
  ).run();
  db.prepare("INSERT OR IGNORE INTO users (sub, display_name) VALUES ('owner-sub', 'Owner')").run();
  db.prepare(
    "INSERT OR IGNORE INTO memberships (id, workspace_id, user_sub, role, joined_at) VALUES ('m-owner', 'ws-1', 'owner-sub', 'Owner', '2026-12-01T09:00:00+09:00')",
  ).run();
  db.prepare(
    "INSERT OR IGNORE INTO memberships (id, workspace_id, user_sub, role, joined_at) VALUES ('m-rep', 'ws-1', 'rep-sub', 'Rep', '2026-12-01T09:00:00+09:00')",
  ).run();
  db.prepare("INSERT OR IGNORE INTO stores (normalized_url) VALUES ('example-shop.jp/menu')").run();
  db.prepare(
    'INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, optout_token_hash) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, 'ws-1', 'example-shop.jp/menu', 'rep-sub', state, await hashOptOutToken(token));
}

function makeApp() {
  const app = new Hono<AppEnvironment>();
  app.use('*', requestLogger());
  app.use('*', localeMiddleware);
  app.use('*', async (c, next) => {
    c.set('appEnv', resolveAppEnv(c.env.APP_ENV));
    await next();
  });
  app.route(
    '/',
    createOptOutRoutes({
      fetch: fetchMock as unknown as typeof fetch,
    }),
  );
  return app;
}

function request(method: 'GET' | 'POST', path: string, env: Env, form?: Record<string, string>) {
  const init: RequestInit = { method };
  if (form !== undefined) {
    init.body = new URLSearchParams(form);
    init.headers = { 'content-type': 'application/x-www-form-urlencoded' };
  }
  return makeApp().request(path, init, env as never);
}

function baseEnv(overrides: Env = {}): Env {
  return {
    DB: d1Over(db),
    APP_ENV: 'production',
    SITE_BASE_URL: 'https://site.example.test',
    CONTACT_EMAIL: 'ops@example.test',
    TURNSTILE_SITE_KEY: SITE_KEY,
    TURNSTILE_SECRET_KEY: SECRET_KEY,
    ...overrides,
  };
}

function passTurnstile(): void {
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }));
}

function rows(sql: string): unknown[] {
  return db.prepare(sql).all() as unknown[];
}

function noticeRows(): unknown[] {
  return rows('SELECT workspace_id, user_sub, kind, lead_id FROM notifications ORDER BY kind, user_sub');
}

function leadState(id = 'lead-1'): string {
  return (db.prepare('SELECT state FROM leads WHERE id = ?').get(id) as { state: string }).state;
}

function captureLogs() {
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
    lines.push(String(line));
  });
  vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
    lines.push(String(line));
  });
  return lines;
}

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(MIGRATIONS);
  fetchMock = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

// Language switch on the public stop page (issue #186). The switch returns to the same page with its token, so the stop
// form keeps working after a language change. The done page has no token and offers no switch.
describe('language switch on the stop page (issue #186)', () => {
  // The language form is the only form on the page that posts to /language.
  const languageFormOf = (html: string): string => {
    const start = html.indexOf('action="/language"');
    return start === -1 ? '' : html.slice(start, html.indexOf('</form>', start));
  };

  it('posts the language change with the token in its own field, back to the bare stop page', async () => {
    await seedLead('Engaged');
    const html = await (await request('GET', `/opt-out?token=${TOKEN}`, baseEnv())).text();
    const form = languageFormOf(html);
    expect(html).toMatch(/<form[^>]*method="post"[^>]*action="\/language"/);
    expect(form).toContain('name="next" value="/opt-out"');
    expect(form).toContain(`name="token" value="${TOKEN}"`);
    expect(form).toContain('name="lang" value="ja"');
  });

  it('keeps the same language form for a missing or malformed token', async () => {
    const missing = languageFormOf(await (await request('GET', '/opt-out', baseEnv())).text());
    const malformed = languageFormOf(await (await request('GET', '/opt-out?token=x%3Dy', baseEnv())).text());
    expect(missing).toContain('name="next" value="/opt-out"');
    expect(malformed).toContain('name="next" value="/opt-out"');
  });

  it('keeps the language switch on the form shown again after a failed check', async () => {
    await seedLead('Engaged');
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: false }), { status: 200 }));
    const res = await request('POST', '/opt-out', baseEnv(), { token: TOKEN, 'cf-turnstile-response': 'bad' });
    expect(languageFormOf(await res.text())).toContain(`name="token" value="${TOKEN}"`);
  });

  it('renders the same page for a valid and a malformed token, apart from the token echo and the nonce', async () => {
    await seedLead('Engaged');
    const normalise = (html: string): string =>
      html.replace(/name="token" value="[^"]*"/g, 'name="token" value=""').replace(/nonce="[^"]*"/g, 'nonce=""');
    const valid = normalise(await (await request('GET', `/opt-out?token=${TOKEN}`, baseEnv())).text());
    const malformed = normalise(await (await request('GET', '/opt-out?token=short', baseEnv())).text());
    expect(malformed).toBe(valid);
  });

  it('does not offer a language switch on the done page', async () => {
    await seedLead('Engaged');
    passTurnstile();
    const res = await request('POST', '/opt-out', baseEnv(), { token: TOKEN, 'cf-turnstile-response': 'turnstile-ok' });
    expect(await res.text()).not.toMatch(/action="\/language"/);
  });
});

describe('GET /opt-out (public page, no login)', () => {
  it('shows the stop page in Japanese when the lang cookie selects Japanese', async () => {
    await seedLead('Engaged');
    const res = await makeApp().request(
      `/opt-out?token=${TOKEN}`,
      { headers: { cookie: 'lang=ja' } },
      baseEnv() as never,
    );
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<html lang="ja"');
    expect(html).toContain(ja['optOut.submit']);
  });

  it('opens without a session and shows only the stop button as the input (no name, contact or reason)', async () => {
    await seedLead('Engaged');
    const res = await request('GET', `/opt-out?token=${TOKEN}`, baseEnv());
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(en['optOut.submit']);
    expect(html).not.toMatch(/<input[^>]*type="(text|email|tel)"/);
    expect(html).not.toMatch(/<textarea|<select/);
    expect(html).toMatch(/<form[^>]*method="post"[^>]*action="\/opt-out"/);
  });

  it('renders the Turnstile widget with the site key and loads its script (no JavaScript needed for the form itself)', async () => {
    await seedLead('Engaged');
    const html = await (await request('GET', `/opt-out?token=${TOKEN}`, baseEnv())).text();
    expect(html).toContain('https://challenges.cloudflare.com/turnstile/v0/api.js');
    expect(html).toContain(`data-sitekey="${SITE_KEY}"`);
    expect(html).not.toMatch(/onclick=|<script>[^<]*submit/);
  });

  it('shows the same page for an unknown token and records no metric for it', async () => {
    await seedLead('Engaged');
    const unknown = await (await request('GET', `/opt-out?token=${OTHER_TOKEN}`, baseEnv())).text();
    const known = await (await request('GET', `/opt-out?token=${TOKEN}`, baseEnv())).text();
    expect(unknown.replaceAll(OTHER_TOKEN, 'TOKEN').replace(/\s+/g, '')).toBe(
      known.replaceAll(TOKEN, 'TOKEN').replace(/\s+/g, ''),
    );
    const views = rows("SELECT id FROM metric_events WHERE name = 'opt_out_page_viewed'");
    expect(views).toHaveLength(1);
  });

  it('records one page-view measurement for a valid token', async () => {
    await seedLead('Engaged');
    await request('GET', `/opt-out?token=${TOKEN}`, baseEnv());
    const views = rows("SELECT lead_id FROM metric_events WHERE name = 'opt_out_page_viewed'");
    expect(views).toEqual([{ lead_id: 'lead-1' }]);
  });

  it('fails explicitly in production when the site key is missing (no widget, no bypass)', async () => {
    await seedLead('Engaged');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request('GET', `/opt-out?token=${TOKEN}`, baseEnv({ TURNSTILE_SITE_KEY: undefined }));
    expect(res.status).toBe(500);
  });
});

describe('POST /opt-out (stop request)', () => {
  it("voids the lead's unsent active drafts when it stops, and keeps a sent draft as it was", async () => {
    await seedLead('Engaged');
    db.prepare(
      "INSERT INTO drafts (id, lead_id, channel, body, claims, validation, status, sent_at) VALUES ('d-open', 'lead-1', 'email', 'b', '[]', '{}', 'active', NULL)",
    ).run();
    db.prepare(
      "INSERT INTO drafts (id, lead_id, channel, body, claims, validation, status, sent_at) VALUES ('d-sent', 'lead-1', 'email', 'b', '[]', '{}', 'active', '2026-12-01T09:00:00+09:00')",
    ).run();
    passTurnstile();
    await request('POST', '/opt-out', baseEnv(), { token: TOKEN, 'cf-turnstile-response': 'turnstile-ok' });
    expect(leadState()).toBe('Stopped');
    expect(rows('SELECT id, status FROM drafts ORDER BY id')).toEqual([
      { id: 'd-open', status: 'voided' },
      { id: 'd-sent', status: 'active' },
    ]);
  });

  it('stops the lead and shows the received page in production without CONTACT_EMAIL: the footer never blocks a stop (issue #200)', async () => {
    await seedLead('Engaged');
    passTurnstile();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request('POST', '/opt-out', baseEnv({ CONTACT_EMAIL: undefined }), {
      token: TOKEN,
      'cf-turnstile-response': 'turnstile-ok',
    });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(en['optOut.done.title']);
    expect(html).not.toContain('mailto:');
    expect(leadState()).toBe('Stopped');
    expect(errors.mock.calls.map((call) => String(call[0])).join('\n')).toContain('CONTACT_EMAIL_MISSING');
    expect(rows('SELECT workspace_id, store_url, source FROM opt_outs')).toEqual([
      { workspace_id: 'ws-1', store_url: 'example-shop.jp/menu', source: 'opt_out_page' },
    ]);
  });

  it('stops the lead, writes the ledger by normalized URL, records the stop, and shows the received page', async () => {
    await seedLead('Engaged');
    passTurnstile();
    const res = await request('POST', '/opt-out', baseEnv(), {
      token: TOKEN,
      'cf-turnstile-response': 'turnstile-ok',
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(en['optOut.done.title']);
    expect(leadState()).toBe('Stopped');
    expect(rows('SELECT workspace_id, store_url, source FROM opt_outs')).toEqual([
      { workspace_id: 'ws-1', store_url: 'example-shop.jp/menu', source: 'opt_out_page' },
    ]);
    expect(noticeRows()).toEqual([
      { kind: 'opt_out_received', lead_id: 'lead-1', user_sub: 'owner-sub', workspace_id: 'ws-1' },
      { kind: 'opt_out_received', lead_id: 'lead-1', user_sub: 'rep-sub', workspace_id: 'ws-1' },
    ]);
    expect(rows("SELECT payload FROM metric_events WHERE name = 'opt_out_stopped'")).toEqual([
      { payload: '{"source":"opt_out_page"}' },
    ]);
  });

  it('verifies Turnstile server-side with the secret and the widget response', async () => {
    await seedLead('Engaged');
    passTurnstile();
    await request('POST', '/opt-out', baseEnv(), { token: TOKEN, 'cf-turnstile-response': 'turnstile-ok' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(SITEVERIFY);
    const body = init.body as FormData;
    expect(body.get('secret')).toBe(SECRET_KEY);
    expect(body.get('response')).toBe('turnstile-ok');
  });

  it('refuses without writing when the Turnstile response is missing, and shows an error', async () => {
    await seedLead('Engaged');
    const res = await request('POST', '/opt-out', baseEnv(), { token: TOKEN });
    expect(res.status).toBe(403);
    const html = await res.text();
    expect(html).toContain(en['optOut.error.verification']);
    expect(html).not.toContain(en['optOut.done.title']);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(leadState()).toBe('Engaged');
    expect(rows('SELECT * FROM opt_outs')).toEqual([]);
  });

  it('refuses without writing when Cloudflare reports the check failed', async () => {
    await seedLead('Engaged');
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: false }), { status: 200 }));
    const res = await request('POST', '/opt-out', baseEnv(), { token: TOKEN, 'cf-turnstile-response': 'bad' });
    expect(res.status).toBe(403);
    expect(leadState()).toBe('Engaged');
    expect(rows('SELECT * FROM opt_outs')).toEqual([]);
  });

  it('fails explicitly (no processing) when the Turnstile service errors, with no fallback', async () => {
    await seedLead('Engaged');
    fetchMock.mockResolvedValue(new Response('upstream', { status: 503 }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request('POST', '/opt-out', baseEnv(), { token: TOKEN, 'cf-turnstile-response': 'x' });
    expect(res.status).toBe(500);
    expect(leadState()).toBe('Engaged');
    expect(rows('SELECT * FROM opt_outs')).toEqual([]);
  });

  it('fails closed in production when the secret key is missing (verification is never skipped)', async () => {
    await seedLead('Engaged');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request('POST', '/opt-out', baseEnv({ TURNSTILE_SECRET_KEY: undefined }), {
      token: TOKEN,
      'cf-turnstile-response': 'x',
    });
    expect(res.status).toBe(500);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(leadState()).toBe('Engaged');
  });

  it('bypasses Turnstile only when APP_ENV is development and no secret is configured', async () => {
    await seedLead('Engaged');
    const res = await request(
      'POST',
      '/opt-out',
      baseEnv({ APP_ENV: 'development', TURNSTILE_SECRET_KEY: undefined }),
      { token: TOKEN },
    );
    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(leadState()).toBe('Stopped');
  });

  it('is idempotent: a second submission shows the same page and writes nothing new', async () => {
    await seedLead('Engaged');
    passTurnstile();
    const form = { token: TOKEN, 'cf-turnstile-response': 'ok' };
    const first = await (await request('POST', '/opt-out', baseEnv(), form)).text();
    passTurnstile();
    const res = await request('POST', '/opt-out', baseEnv(), form);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(first);
    expect(rows('SELECT * FROM opt_outs')).toHaveLength(1);
    expect(rows("SELECT * FROM metric_events WHERE name = 'opt_out_stopped'")).toHaveLength(1);
    expect(noticeRows()).toHaveLength(2);
  });

  it('stops from a terminal state (Won) yet still writes the stop ledger, leaving the state unchanged', async () => {
    await seedLead('Won');
    passTurnstile();
    const res = await request('POST', '/opt-out', baseEnv(), { token: TOKEN, 'cf-turnstile-response': 'ok' });
    expect(res.status).toBe(200);
    expect(leadState()).toBe('Won');
    expect(rows('SELECT store_url FROM opt_outs')).toEqual([{ store_url: 'example-shop.jp/menu' }]);
    expect(rows("SELECT * FROM metric_events WHERE name = 'opt_out_stopped'")).toEqual([]);
    expect(noticeRows()).toEqual([]);
  });

  it('shows the identical received page for an unknown or malformed token, with no writes', async () => {
    await seedLead('Engaged');
    passTurnstile();
    const known = await (
      await request('POST', '/opt-out', baseEnv(), { token: TOKEN, 'cf-turnstile-response': 'ok' })
    ).text();
    passTurnstile();
    const unknownRes = await request('POST', '/opt-out', baseEnv(), {
      token: OTHER_TOKEN,
      'cf-turnstile-response': 'ok',
    });
    passTurnstile();
    const malformedRes = await request('POST', '/opt-out', baseEnv(), { token: 'x', 'cf-turnstile-response': 'ok' });
    expect(unknownRes.status).toBe(200);
    expect(malformedRes.status).toBe(200);
    expect(await unknownRes.text()).toBe(known);
    expect(await malformedRes.text()).toBe(known);
    expect(rows('SELECT * FROM opt_outs')).toHaveLength(1);
  });

  it('stores only the token hash: the plain token appears nowhere in D1', async () => {
    await seedLead('Engaged');
    passTurnstile();
    await request('POST', '/opt-out', baseEnv(), { token: TOKEN, 'cf-turnstile-response': 'ok' });
    const dump = JSON.stringify(
      ['leads', 'opt_outs', 'metric_events', 'stores'].map((table) => rows(`SELECT * FROM ${table}`)),
    );
    expect(dump).not.toContain(TOKEN);
    expect(rows('SELECT optout_token_hash FROM leads')).toEqual([{ optout_token_hash: await hashOptOutToken(TOKEN) }]);
  });
});

describe('opt-out notices (6.3, 10)', () => {
  it('stores meeting_cancel_required for the rep as well when the lead was in MeetingSet', async () => {
    await seedLead('MeetingSet');
    passTurnstile();
    await request('POST', '/opt-out', baseEnv(), { token: TOKEN, 'cf-turnstile-response': 'ok' });
    expect(noticeRows()).toEqual([
      { workspace_id: 'ws-1', user_sub: 'rep-sub', kind: 'meeting_cancel_required', lead_id: 'lead-1' },
      { workspace_id: 'ws-1', user_sub: 'owner-sub', kind: 'opt_out_received', lead_id: 'lead-1' },
      { workspace_id: 'ws-1', user_sub: 'rep-sub', kind: 'opt_out_received', lead_id: 'lead-1' },
    ]);
  });

  it('writes the ledger and the Stopped state before any notice, so a failed notice leaves the stop in place', async () => {
    await seedLead('Engaged');
    passTurnstile();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db.exec('DROP TABLE notifications');
    const res = await request('POST', '/opt-out', baseEnv(), { token: TOKEN, 'cf-turnstile-response': 'ok' });
    expect(res.status).toBe(500);
    expect(leadState()).toBe('Stopped');
    expect(rows('SELECT store_url FROM opt_outs')).toHaveLength(1);
  });

  it('a Rep who left the workspace: the stop applies, the Owner is notified, the page is the same and the log says so', async () => {
    await seedLead('Engaged');
    db.exec("UPDATE memberships SET left_at = '2026-12-05T09:00:00+09:00' WHERE id = 'm-rep'");
    passTurnstile();
    const lines = captureLogs();
    const res = await request('POST', '/opt-out', baseEnv(), { token: TOKEN, 'cf-turnstile-response': 'ok' });
    expect(res.status).toBe(200);
    expect(leadState()).toBe('Stopped');
    expect(noticeRows()).toEqual([
      { workspace_id: 'ws-1', user_sub: 'owner-sub', kind: 'opt_out_received', lead_id: 'lead-1' },
    ]);
    expect(lines.some((line) => line.includes('opt_out.notice_recipient_not_member'))).toBe(true);
  });

  it('a retry after the stop adds no notice (no state change, no new notice)', async () => {
    await seedLead('Engaged');
    const form = { token: TOKEN, 'cf-turnstile-response': 'ok' };
    passTurnstile();
    await request('POST', '/opt-out', baseEnv(), form);
    passTurnstile();
    await request('POST', '/opt-out', baseEnv(), form);
    expect(noticeRows()).toHaveLength(2);
  });

  it('keeps notices free of free text: only ids, a closed kind and a date are stored', () => {
    const columns = (db.prepare('PRAGMA table_info(notifications)').all() as { name: string }[]).map((c) => c.name);
    expect(columns).toEqual(['id', 'workspace_id', 'user_sub', 'kind', 'lead_id', 'due_on', 'created_at', 'read_at']);
  });
});

describe('logs never carry the opt-out token (2, 10)', () => {
  it('writes no log line containing the token for GET or POST', async () => {
    await seedLead('Engaged');
    const lines = captureLogs();
    await request('GET', `/opt-out?token=${TOKEN}`, baseEnv());
    passTurnstile();
    await request('POST', '/opt-out', baseEnv(), { token: TOKEN, 'cf-turnstile-response': 'ok' });
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).not.toContain(TOKEN);
  });
});

describe('App Worker mounts the opt-out route with the real D1 adapters (10)', () => {
  it('serves the stop page and applies a stop through worker.fetch, failing closed without Turnstile config', async () => {
    await seedLead('Engaged');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const env = {
      DB: d1Over(db),
      APP_ENV: 'production',
      SITE_BASE_URL: 'https://site.example.test',
      CONTACT_EMAIL: 'ops@example.test',
      TURNSTILE_SITE_KEY: SITE_KEY,
    } as never;
    const page = await worker.fetch(
      new Request(`http://localhost/opt-out?token=${TOKEN}`),
      env,
      {} as ExecutionContext,
    );
    expect(page.status).toBe(200);
    const post = await worker.fetch(
      new Request('http://localhost/opt-out', {
        method: 'POST',
        body: new URLSearchParams({ token: TOKEN, 'cf-turnstile-response': 'x' }),
      }),
      env,
      {} as ExecutionContext,
    );
    expect(post.status).toBe(500);
    expect(leadState()).toBe('Engaged');
  });
});

describe('CSP from the App Worker allows Turnstile (10, 11.1)', () => {
  it('permits the Turnstile script and frame origins', async () => {
    const res = await worker.fetch(
      new Request('http://localhost/opt-out'),
      { APP_ENV: 'production' } as never,
      {} as ExecutionContext,
    );
    const csp = res.headers.get('content-security-policy') ?? '';
    const directive = (name: string) =>
      csp
        .split(';')
        .map((p) => p.trim())
        .find((p) => p.startsWith(`${name} `)) ?? '';
    expect(directive('script-src')).toContain('https://challenges.cloudflare.com');
    expect(directive('frame-src')).toContain('https://challenges.cloudflare.com');
  });
});
