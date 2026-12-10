import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdminApp } from '../../src/admin/index';
import { WorkersLogsReader, resolveWorkersLogsReader } from '../../src/admin/logs/workers-logs';

const ENV = {
  APP_ENV: 'development',
  CF_ACCOUNT_ID: 'acct123',
  CF_OBSERVABILITY_API_TOKEN: 'token-secret-value',
  DB: {} as D1Database,
};

function eventsResponse(events: unknown[]): Response {
  return new Response(
    JSON.stringify({ success: true, errors: [], messages: [], result: { events: { count: events.length, events } } }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

const RAW_EVENT = {
  dataset: 'cloudflare-workers',
  timestamp: Date.UTC(2026, 11, 10, 1, 0, 0),
  $metadata: { id: 'x', message: 'raw message must not show' },
  source: {
    level: 'error',
    event: 'request_failed',
    requestId: 'req-00000001',
    method: 'GET',
    path: '/diagnose',
    status: 502,
    durationMs: 120,
    code: 'upstream_error',
    body: 'reply text must not show',
    email: 'person@example.com',
    apiKey: 'AIzaSECRET',
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WorkersLogsReader', () => {
  it('posts a telemetry query with a bearer token and request ID filter', async () => {
    const fetchMock = vi.fn(async () => eventsResponse([RAW_EVENT]));
    vi.stubGlobal('fetch', fetchMock);
    const reader = new WorkersLogsReader('acct123', 'token-secret-value');
    await reader.findByRequestId('req-00000001');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.cloudflare.com/client/v4/accounts/acct123/workers/observability/telemetry/query');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer token-secret-value');
    const body = JSON.parse(String(init.body));
    expect(body.view).toBe('events');
    expect(JSON.stringify(body.parameters.filters)).toContain('req-00000001');
  });

  it('maps events to allow-listed fields with JST time and drops everything else', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => eventsResponse([RAW_EVENT])));
    const entries = await new WorkersLogsReader('a', 't').findByRequestId('req-00000001');
    expect(entries).toEqual([
      {
        requestId: 'req-00000001',
        ts: '2026-12-10T10:00:00+09:00',
        level: 'error',
        event: 'request_failed',
        method: 'GET',
        path: '/diagnose',
        status: 502,
        durationMs: 120,
        code: 'upstream_error',
      },
    ]);
    const text = JSON.stringify(entries);
    for (const leak of ['reply text', 'example.com', 'AIza', 'raw message']) expect(text).not.toContain(leak);
  });

  it('skips events whose payload is not structured JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => eventsResponse([{ ...RAW_EVENT, source: 'plain text line' }])));
    expect(await new WorkersLogsReader('a', 't').findByRequestId('req-00000001')).toEqual([]);
  });

  it('throws an explicit error on a non-200 response without echoing the body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('secret detail', { status: 403 })));
    const promise = new WorkersLogsReader('a', 't').recentErrors();
    await expect(promise).rejects.toThrow('log_query_failed');
    await expect(promise).rejects.not.toThrow(/secret/);
  });

  it('throws when the API reports success false', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: false }), { status: 200 })));
    await expect(new WorkersLogsReader('a', 't').recentErrors()).rejects.toThrow('log_query_failed');
  });

  it('recentErrors filters on error level', async () => {
    const fetchMock = vi.fn(async () => eventsResponse([]));
    vi.stubGlobal('fetch', fetchMock);
    await new WorkersLogsReader('a', 't').recentErrors();
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(JSON.stringify(body.parameters.filters)).toContain('error');
  });
});

describe('resolveWorkersLogsReader', () => {
  it('returns null when the token or account is missing or empty', () => {
    expect(resolveWorkersLogsReader({ APP_ENV: 'development', CF_ACCOUNT_ID: 'acct123', DB: ENV.DB })).toBeNull();
    expect(resolveWorkersLogsReader({ ...ENV, CF_ACCOUNT_ID: '' })).toBeNull();
  });
  it('returns a reader when both are set', () => {
    expect(resolveWorkersLogsReader(ENV)).toBeInstanceOf(WorkersLogsReader);
  });
});

describe('incident route with the default Workers Logs source', () => {
  it('answers 503 when not configured', async () => {
    const res = await createAdminApp().request('/incidents', {}, { APP_ENV: 'development', DB: {} });
    expect(res.status).toBe(503);
  });

  it('validates the request ID before reporting the missing source', async () => {
    const res = await createAdminApp().request('/incidents?requestId=../x', {}, { APP_ENV: 'development', DB: {} });
    expect(res.status).toBe(400);
  });

  it('renders request, method, path, status and error name from the mocked API', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => eventsResponse([RAW_EVENT])));
    const res = await createAdminApp().request('/incidents?requestId=req-00000001', {}, ENV);
    expect(res.status).toBe(200);
    const html = await res.text();
    for (const shown of ['2026-12-10T10:00:00+09:00', '/diagnose', '502', 'upstream_error']) {
      expect(html).toContain(shown);
    }
    for (const leak of ['reply text', 'example.com', 'AIza', 'token-secret-value']) expect(html).not.toContain(leak);
  });

  it('returns 502 with a code only when the log API fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 500 })));
    const res = await createAdminApp().request('/incidents?requestId=req-00000001', {}, ENV);
    expect(res.status).toBe(502);
    expect(await res.text()).toBe('log_query_failed');
  });
});

describe('read-only surface', () => {
  it('registers only GET routes', async () => {
    const app = createAdminApp();
    const methods = new Set(app.routes.filter((r) => r.path !== '/*' && r.path !== '*').map((r) => r.method));
    expect([...methods]).toEqual(['GET']);
  });
});
