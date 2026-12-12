import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import siteConfig from '../../config/site.json';
import { failureCodeOf } from '../../src/app/index';
import enJson from '../../src/app/i18n/en.json';
import { SITE_LINKS, SiteBaseUrlError, resolveSiteBaseUrl, siteHref } from '../../src/app/site-links';

const ROOT = resolve(__dirname, '../..');

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof SiteBaseUrlError) return error.message;
    throw error;
  }
  return 'no-error';
}

describe('resolveSiteBaseUrl in production', () => {
  it.each([undefined, ''])('fails explicitly when SITE_BASE_URL is %j', (raw) => {
    expect(codeOf(() => resolveSiteBaseUrl(raw, 'production'))).toBe('SITE_BASE_URL_MISSING');
  });

  it.each(['http://site.example.test', 'https://site.example.test/path', 'not a url', 'https://user@site.example.test', 'https://site.example.test/?q=1'])(
    'rejects %j as invalid',
    (raw) => {
      expect(codeOf(() => resolveSiteBaseUrl(raw, 'production'))).toBe('SITE_BASE_URL_INVALID');
    },
  );

  it('accepts an https origin and drops a trailing slash', () => {
    expect(resolveSiteBaseUrl('https://site.example.test/', 'production')).toBe('https://site.example.test');
    expect(resolveSiteBaseUrl('https://site.example.test', 'production')).toBe('https://site.example.test');
  });
});

describe('resolveSiteBaseUrl in development', () => {
  it('uses the documented local address from config/site.json when unset', () => {
    expect(resolveSiteBaseUrl(undefined, 'development')).toBe('http://localhost:8790');
    expect(siteConfig.devBaseUrl).toBe('http://localhost:8790');
  });

  it('accepts http and https origins', () => {
    expect(resolveSiteBaseUrl('http://localhost:9999', 'development')).toBe('http://localhost:9999');
    expect(resolveSiteBaseUrl('https://site.example.test', 'development')).toBe('https://site.example.test');
  });

  it('still rejects an invalid value (no silent fallback to the default)', () => {
    expect(codeOf(() => resolveSiteBaseUrl('nonsense', 'development'))).toBe('SITE_BASE_URL_INVALID');
  });
});

describe('site links', () => {
  it('logs the explicit failure code', () => {
    expect(failureCodeOf(new SiteBaseUrlError('SITE_BASE_URL_MISSING'))).toBe('SITE_BASE_URL_MISSING');
    expect(failureCodeOf(new SiteBaseUrlError('SITE_BASE_URL_INVALID'))).toBe('SITE_BASE_URL_INVALID');
  });

  it('builds a link from the base and a path', () => {
    expect(siteHref('https://s.example.test', '/')).toBe('https://s.example.test/');
    expect(siteHref('https://s.example.test', '/terms')).toBe('https://s.example.test/terms');
  });

  it('links the top page and the three legal pages, in this order', () => {
    expect(SITE_LINKS.map((link) => link.path)).toEqual(['/', '/terms/', '/privacy/', '/operator/']);
    expect(siteHref('https://s.example.test', '/terms/')).toBe('https://s.example.test/terms/');
  });

  // Transitional (issue #125): the legal pages were moved to DELETE/ and the links are removed by #4.
  const REMOVED_PAGES = ['/terms/', '/privacy/', '/operator/'];

  it.each(SITE_LINKS.filter((link) => !REMOVED_PAGES.includes(link.path)).map((link) => [link.path]))('link %s points at an existing file in site/', (path) => {
    const candidates = path === '/' ? ['site/index.html'] : [`site${path.replace(/\/$/, '')}.html`, `site${path}index.html`];
    expect(candidates.some((file) => existsSync(resolve(ROOT, file)))).toBe(true);
  });

  it.each(REMOVED_PAGES.map((path) => [path]))('removed page %s no longer exists in site/', (path) => {
    expect(existsSync(resolve(ROOT, `site${path}index.html`))).toBe(false);
  });

  it.each(SITE_LINKS.map((link) => [link.labelKey]))('label key %s exists in en.json', (key) => {
    expect(Object.keys(enJson)).toContain(key);
    expect(Object.keys(enJson)).toContain('siteLinks.label');
  });
});
