import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../../src/app/index';
import { SITE_BASE_URL, createTestDb, testEnv } from './auth/harness';

// testEnv sets SITE_BASE_URL; the tests for a missing value remove it.
function envWithoutSite(overrides: Partial<Record<string, string>> = {}): Record<string, unknown> {
  const { SITE_BASE_URL: _omitted, ...rest } = testEnv(createTestDb(), overrides);
  return rest;
}

function request(path: string, env: Record<string, unknown>): Promise<Response> {
  return Promise.resolve(worker.fetch(new Request(`http://localhost${path}`), env as never, {} as ExecutionContext));
}

function captureLogs(): string[] {
  const lines: string[] = [];
  const sink = (line: unknown): void => {
    lines.push(String(line));
  };
  vi.spyOn(console, 'log').mockImplementation(sink);
  vi.spyOn(console, 'error').mockImplementation(sink);
  return lines;
}

afterEach(() => {
  vi.restoreAllMocks();
});

const SITE = SITE_BASE_URL;

describe('footer link to the static site (app pages)', () => {
  it('development: a signed-in page links to the default local site address', async () => {
    const res = await request('/workspaces', envWithoutSite({ APP_ENV: 'development' }));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<footer class="page-footer">');
    expect(html).toContain('href="http://localhost:8790/"');
  });

  it('development: SITE_BASE_URL overrides the default', async () => {
    const res = await request('/workspaces', testEnv(createTestDb(), { APP_ENV: 'development', SITE_BASE_URL: SITE }));
    expect(await res.text()).toContain(`href="${SITE}/"`);
  });

  it('production: the login page links to SITE_BASE_URL', async () => {
    const res = await request('/login', testEnv(createTestDb()));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<footer class="page-footer">');
    expect(html).toContain(`href="${SITE}/"`);
  });

  it('production: a missing SITE_BASE_URL is an explicit 500 with its code and no footer', async () => {
    const lines = captureLogs();
    const res = await request('/login', envWithoutSite());
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('<footer class="page-footer">');
    expect(lines.join('\n')).toContain('SITE_BASE_URL_MISSING');
  });

  it('production: an invalid SITE_BASE_URL is an explicit 500', async () => {
    const lines = captureLogs();
    const res = await request('/login', testEnv(createTestDb(), { SITE_BASE_URL: 'http://site.example.test' }));
    expect(res.status).toBe(500);
    expect(lines.join('\n')).toContain('SITE_BASE_URL_INVALID');
  });

  it('production: an unknown path is still a 404 without SITE_BASE_URL (error pages carry no site link)', async () => {
    const res = await request('/no-such-page', envWithoutSite());
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('<footer class="page-footer">');
  });
});

describe('footer link to the static site (stop page)', () => {
  it('production: the stop page footer links to SITE_BASE_URL', async () => {
    const res = await request('/opt-out?token=x', testEnv(createTestDb()));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(`href="${SITE}/"`);
  });

  it('production: the stop page fails explicitly without SITE_BASE_URL', async () => {
    const lines = captureLogs();
    const res = await request('/opt-out?token=x', envWithoutSite());
    expect(res.status).toBe(500);
    expect(lines.join('\n')).toContain('SITE_BASE_URL_MISSING');
  });
});
