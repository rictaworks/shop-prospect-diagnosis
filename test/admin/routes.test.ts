import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdminApp } from '../../src/admin/index';
import { summarizeStopRows, type StopAuditRow } from '../../src/admin/routes/stops';
import { summarizeLogEntries, type LogEntry } from '../../src/admin/routes/incidents';

const TEAM = 'https://example-team.cloudflareaccess.com';
const AUD = 'test-application-aud';

function fakeDb(rows: readonly unknown[]): D1Database {
  return {
    prepare: () => ({ all: async () => ({ results: rows }) }),
  } as unknown as D1Database;
}

const STOP_ROWS: readonly StopAuditRow[] = [
  {
    day: '2026-12-10',
    source: 'opt_out_page',
    count: 2,
    firstAt: '2026-12-10T09:01:00+09:00',
    lastAt: '2026-12-10T18:30:00+09:00',
  },
  {
    day: '2026-12-09',
    source: 'reply',
    count: 1,
    firstAt: '2026-12-09T11:15:00+09:00',
    lastAt: '2026-12-09T11:15:00+09:00',
  },
];

const DEV_ENV = { APP_ENV: 'development', DB: fakeDb(STOP_ROWS) };
const PROD_ENV = { APP_ENV: 'production', CF_ACCESS_TEAM_DOMAIN: TEAM, CF_ACCESS_AUD: AUD, DB: fakeDb(STOP_ROWS) };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('summarizeStopRows', () => {
  it('totals entries per source and keeps the daily rows', () => {
    const summary = summarizeStopRows(STOP_ROWS);
    expect(summary.totalsBySource).toEqual({ opt_out_page: 2, reply: 1 });
    expect(summary.days).toHaveLength(2);
  });

  it('rejects a source outside the ledger vocabulary', () => {
    expect(() =>
      summarizeStopRows([
        { day: '2026-12-10', source: 'email', count: 1, firstAt: 'x', lastAt: 'x' },
      ] as StopAuditRow[]),
    ).toThrow();
  });
});

describe('summarizeLogEntries', () => {
  it('keeps only whitelisted fields and counts errors by code', () => {
    const entries: LogEntry[] = [
      {
        requestId: 'req-00000001',
        ts: '2026-12-10T10:00:00+09:00',
        level: 'error',
        event: 'request_failed',
        code: 'access_token_invalid',
        status: 403,
        durationMs: 4,
        body: 'free text reply body',
        email: 'person@example.com',
      } as LogEntry,
      { requestId: 'req-00000001', ts: '2026-12-10T10:00:01+09:00', level: 'info', event: 'request', status: 200 },
    ];
    const summary = summarizeLogEntries(entries);
    expect(summary.count).toBe(2);
    expect(summary.codes).toEqual({ access_token_invalid: 1 });
    expect(JSON.stringify(summary)).not.toContain('reply body');
    expect(JSON.stringify(summary)).not.toContain('example.com');
  });
});

describe('summarizeLogEntries for app 500 errors', () => {
  it('counts an app request.failed under its code and counts an error without a code as uncoded', () => {
    const entries: LogEntry[] = [
      {
        requestId: 'req-00000002',
        ts: '2026-12-10T10:00:00+09:00',
        level: 'error',
        event: 'request.failed',
        code: 'TURNSTILE_SECRET_KEY_MISSING',
      },
      { requestId: 'req-00000003', ts: '2026-12-10T10:05:00+09:00', level: 'error', event: 'request.failed' },
    ];
    const summary = summarizeLogEntries(entries);
    expect(summary.codes).toEqual({ TURNSTILE_SECRET_KEY_MISSING: 1 });
    expect(summary.uncoded).toBe(1);
    expect(summary.count).toBe(2);
  });
});

describe('admin routes in development', () => {
  it('shows the code of an app 500 in the recent errors, not "No recent errors."', async () => {
    const app = createAdminApp({
      resolveLogReader: () => ({
        findByRequestId: async () => [],
        recentErrors: async () => [
          {
            requestId: 'req-00000002',
            ts: '2026-12-10T10:00:00+09:00',
            level: 'error',
            event: 'request.failed',
            method: 'POST',
            path: '/opt-out',
            code: 'TURNSTILE_SECRET_KEY_MISSING',
          } as LogEntry,
        ],
      }),
    });
    const res = await app.request('/incidents', {}, DEV_ENV);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Recent errors by code');
    expect(html).toContain('TURNSTILE_SECRET_KEY_MISSING');
    expect(html).not.toContain('No recent errors.');
  });

  it('says that an error without a code was recorded, instead of "No recent errors."', async () => {
    const app = createAdminApp({
      resolveLogReader: () => ({
        findByRequestId: async () => [],
        recentErrors: async () => [
          { requestId: 'req-00000004', ts: '2026-12-10T10:00:00+09:00', level: 'error', event: 'request.failed' },
        ],
      }),
    });
    const html = await (await app.request('/incidents', {}, DEV_ENV)).text();
    expect(html).toContain('Uncoded');
    expect(html).not.toContain('No recent errors.');
  });

  it('renders the stop audit with totals, daily rows and no personal fields', async () => {
    const app = createAdminApp();
    const res = await app.request('/stops', {}, DEV_ENV);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('2026-12-10T09:01:00+09:00');
    expect(html).toContain('Stop contact page');
    expect(html).toContain('Reply classification');
    expect(html).not.toMatch(/token|@|\d{2,4}-\d{2,4}-\d{4}/i);
  });

  it('sends no-store and a request ID on every response', async () => {
    const app = createAdminApp();
    const res = await app.request('/stops', {}, DEV_ENV);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('X-Request-Id')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('sends security headers on admin pages', async () => {
    const app = createAdminApp();
    const res = await app.request('/stops', {}, DEV_ENV);
    expect(res.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
  });

  it('answers 405 to any write method', async () => {
    const app = createAdminApp();
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await app.request('/stops', { method }, DEV_ENV);
      expect(res.status).toBe(405);
    }
  });

  it('returns 503 for incident lookup when no log source is configured', async () => {
    const app = createAdminApp();
    const res = await app.request('/incidents?requestId=req-00000001', {}, DEV_ENV);
    expect(res.status).toBe(503);
    expect(await res.text()).toBe('log_source_not_configured');
  });

  it('looks up a request ID and shows only the summarized fields', async () => {
    const app = createAdminApp({
      resolveLogReader: () => ({
        findByRequestId: async () => [
          {
            requestId: 'req-00000001',
            ts: '2026-12-10T10:00:00+09:00',
            level: 'error',
            event: 'request_failed',
            code: 'access_token_invalid',
            status: 403,
            body: 'reply text must not appear',
          } as LogEntry,
        ],
        recentErrors: async () => [],
      }),
    });
    const res = await app.request('/incidents?requestId=req-00000001', {}, DEV_ENV);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('access_token_invalid');
    expect(html).toContain('2026-12-10T10:00:00+09:00');
    expect(html).not.toContain('reply text must not appear');
  });

  it('rejects a malformed request ID with 400', async () => {
    const app = createAdminApp({
      resolveLogReader: () => ({ findByRequestId: async () => [], recentErrors: async () => [] }),
    });
    const res = await app.request('/incidents?requestId=../../etc', {}, DEV_ENV);
    expect(res.status).toBe(400);
  });

  it('returns 404 for unknown paths', async () => {
    const app = createAdminApp();
    const res = await app.request('/nope', {}, DEV_ENV);
    expect(res.status).toBe(404);
  });
});

describe('admin routes in production', () => {
  it('rejects a request without the Access assertion with 401 and never reaches the data', async () => {
    const app = createAdminApp();
    const res = await app.request('/stops', {}, PROD_ENV);
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('access_token_missing');
  });

  it('rejects a malformed assertion with 403', async () => {
    const app = createAdminApp();
    const res = await app.request('/stops', { headers: { 'Cf-Access-Jwt-Assertion': 'not-a-jwt' } }, PROD_ENV);
    expect(res.status).toBe(403);
  });

  it('answers 401 for a write method without a token, before any method check', async () => {
    const app = createAdminApp();
    const res = await app.request('/stops', { method: 'POST' }, PROD_ENV);
    expect(res.status).toBe(401);
  });

  it('fails with 500 when the Access configuration is missing, instead of skipping verification', async () => {
    const app = createAdminApp();
    const res = await app.request(
      '/stops',
      { headers: { 'Cf-Access-Jwt-Assertion': 'a.b.c' } },
      {
        APP_ENV: 'production',
        DB: fakeDb(STOP_ROWS),
      },
    );
    expect(res.status).toBe(500);
    expect(await res.text()).toBe('access_config_invalid');
  });

  it('ignores the development bypass when APP_ENV is not exactly development', async () => {
    const app = createAdminApp();
    const res = await app.request(
      '/stops',
      {},
      { APP_ENV: 'Development', CF_ACCESS_TEAM_DOMAIN: TEAM, CF_ACCESS_AUD: AUD, DB: fakeDb(STOP_ROWS) },
    );
    expect(res.status).toBe(401);
  });
});

describe('admin Strict-Transport-Security', () => {
  // The admin Worker is served under the operator's domain, so the header must not cover subdomains.
  const UNCONFIGURED_ENV = { APP_ENV: 'production', DB: fakeDb(STOP_ROWS) };
  const MALFORMED = { headers: { 'Cf-Access-Jwt-Assertion': 'not-a-jwt' } };

  it.each([
    { status: 200, path: '/stops', init: {}, env: DEV_ENV },
    { status: 400, path: '/incidents?requestId=../../etc', init: {}, env: DEV_ENV },
    { status: 401, path: '/stops', init: {}, env: PROD_ENV },
    { status: 403, path: '/stops', init: MALFORMED, env: PROD_ENV },
    { status: 404, path: '/nope', init: {}, env: DEV_ENV },
    { status: 405, path: '/stops', init: { method: 'POST' }, env: DEV_ENV },
    { status: 500, path: '/stops', init: {}, env: UNCONFIGURED_ENV },
    { status: 503, path: '/incidents', init: {}, env: DEV_ENV },
  ])('is sent on a $status response', async ({ status, path, init, env }) => {
    const res = await createAdminApp().request(path, init, env);
    expect(res.status).toBe(status);
    expect(res.headers.get('Strict-Transport-Security')).toBe('max-age=31536000');
  });
});
