import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../../src/app/index';
import { createTestDb, testEnv } from './auth/harness';

// The real Worker entry with the auth routers mounted over an in-memory D1 (SQLite).
function request(path: string, env: Record<string, unknown>, init: RequestInit = {}): Promise<Response> {
  return Promise.resolve(worker.fetch(new Request(`http://localhost${path}`, init), env as never, {} as ExecutionContext));
}

const SECRET_TOKEN = 'invite-token-SECRET-0123456789';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('App Worker: auth routes are mounted', () => {
  it('production: /workspaces without a session redirects to /login', async () => {
    const res = await request('/workspaces', testEnv(createTestDb()));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/login');
  });

  it('production: /login shows the Google button and no developer shortcut', async () => {
    const res = await request('/login', testEnv(createTestDb()));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('/auth/google');
    expect(html).not.toMatch(/development/i);
    expect(html).not.toContain('action="/logout"');
  });

  it('development: the dev bypass is treated as signed in and /login goes to /workspaces', async () => {
    const env = testEnv(createTestDb(), { APP_ENV: 'development' });
    const res = await request('/login', env);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/workspaces');
    const page = await request('/workspaces', env);
    expect(page.status).toBe(200);
  });

  it('invitation pages are mounted (unknown token in production goes to sign-in)', async () => {
    const res = await request(`/invite/${SECRET_TOKEN}`, testEnv(createTestDb()));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toContain('/login');
  });
});

describe('App Worker: sign-out control', () => {
  it('is in the layout for signed-in pages (once)', async () => {
    const html = await (await request('/workspaces', testEnv(createTestDb(), { APP_ENV: 'development' }))).text();
    expect(html.match(/action="\/logout"/g)?.length).toBe(1);
    expect(html).toContain('Sign out');
  });

  it('is absent from pages with no signed-in user', async () => {
    const html = await (await request('/no-such-page', testEnv(createTestDb()))).text();
    expect(html).not.toContain('/logout');
  });
});

describe('App Worker: request log masks tokens', () => {
  it('does not log the invitation token', async () => {
    const out: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
      out.push(String(line));
    });
    await request(`/invite/${SECRET_TOKEN}`, testEnv(createTestDb()));
    const line = out.find((l) => l.includes('request.completed')) ?? '';
    expect(line).toContain('/invite/[redacted]');
    expect(line).not.toContain(SECRET_TOKEN);
  });
});

