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

// The href values of the site-pages nav inside the footer (page footer or stop page footer), in document order.
function footerLinks(html: string): string[] {
  const footer = html.match(/<footer class="(?:page-footer|footer)">[\s\S]*?<\/footer>/);
  if (footer === null) return [];
  const nav = footer[0].match(/<nav aria-label="Site pages"[^>]*>[\s\S]*?<\/nav>/);
  if (nav === null) return [];
  return [...nav[0].matchAll(/href="([^"]+)"/g)].map((match) => match[1] as string);
}

afterEach(() => {
  vi.restoreAllMocks();
});

const SITE = SITE_BASE_URL;
const PRODUCT = 'https://rictaworks.jp/shop-prospect-diagnosis';

describe('footer link to the static site (app pages)', () => {
  it('development: a signed-in page links to the default local product page and manual', async () => {
    const res = await request('/workspaces', envWithoutSite({ APP_ENV: 'development' }));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(footerLinks(html)).toEqual(['http://localhost:8790/shop-prospect-diagnosis/', 'http://localhost:8790/shop-prospect-diagnosis/manual/']);
    expect(html).not.toContain('/terms/');
    expect(html).not.toContain('/privacy/');
    expect(html).not.toContain('/operator/');
  });

  it('development: SITE_BASE_URL overrides the default', async () => {
    const res = await request('/workspaces', testEnv(createTestDb(), { APP_ENV: 'development', SITE_BASE_URL: SITE }));
    expect(footerLinks(await res.text())).toEqual([`${SITE}/`, `${SITE}/manual/`]);
  });

  it('production: the login page links to the product page and the manual only', async () => {
    const res = await request('/login', testEnv(createTestDb(), { SITE_BASE_URL: PRODUCT }));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(footerLinks(html)).toEqual([`${PRODUCT}/`, `${PRODUCT}/manual/`]);
    expect(html).not.toContain('/terms/');
    expect(html).not.toContain('/privacy/');
    expect(html).not.toContain('/operator/');
  });

  it('production: a trailing slash on SITE_BASE_URL does not produce a double slash', async () => {
    const res = await request('/login', testEnv(createTestDb(), { SITE_BASE_URL: `${PRODUCT}/` }));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain('shop-prospect-diagnosis//');
    expect(footerLinks(html)).toEqual([`${PRODUCT}/`, `${PRODUCT}/manual/`]);
  });

  it('production: a bare origin SITE_BASE_URL links to the origin root', async () => {
    const res = await request('/login', testEnv(createTestDb(), { SITE_BASE_URL: SITE }));
    expect(footerLinks(await res.text())).toEqual([`${SITE}/`, `${SITE}/manual/`]);
  });

  it('production: a missing SITE_BASE_URL is an explicit 500 with its code and no footer', async () => {
    const lines = captureLogs();
    const res = await request('/login', envWithoutSite());
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('<footer class="page-footer">');
    expect(lines.join('\n')).toContain('SITE_BASE_URL_MISSING');
  });

  it('production: an http SITE_BASE_URL is an explicit 500', async () => {
    const lines = captureLogs();
    const res = await request('/login', testEnv(createTestDb(), { SITE_BASE_URL: 'http://rictaworks.jp/shop-prospect-diagnosis' }));
    expect(res.status).toBe(500);
    expect(lines.join('\n')).toContain('SITE_BASE_URL_INVALID');
  });

  it('production: a SITE_BASE_URL with a query is an explicit 500 (no fallback)', async () => {
    const lines = captureLogs();
    const res = await request('/login', testEnv(createTestDb(), { SITE_BASE_URL: `${PRODUCT}?x=1` }));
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
  it('production: the stop page footer links to the product page and the manual only', async () => {
    const res = await request('/opt-out?token=x', testEnv(createTestDb(), { SITE_BASE_URL: PRODUCT }));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(footerLinks(html)).toEqual([`${PRODUCT}/`, `${PRODUCT}/manual/`]);
    expect(html).not.toContain('/terms/');
  });

  it('production: the stop page fails explicitly without SITE_BASE_URL', async () => {
    const lines = captureLogs();
    const res = await request('/opt-out?token=x', envWithoutSite());
    expect(res.status).toBe(500);
    expect(lines.join('\n')).toContain('SITE_BASE_URL_MISSING');
  });
});
