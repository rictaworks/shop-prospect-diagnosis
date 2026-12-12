import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import siteConfig from '../../config/site.json';
import { failureCodeOf } from '../../src/app/index';
import enJson from '../../src/app/i18n/en.json';
import { SITE_LINKS, SiteBaseUrlError, resolveSiteBaseUrl, siteHref } from '../../src/app/site-links';

const ROOT = resolve(__dirname, '../..');
const DEV_DEFAULT = 'http://localhost:8790/shop-prospect-diagnosis';
const PRODUCT_BASE = 'https://rictaworks.jp/shop-prospect-diagnosis';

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

  it.each([
    'http://site.example.test',
    'http://rictaworks.jp/shop-prospect-diagnosis',
    'not a url',
    'https://user@site.example.test',
    'https://user:pw@site.example.test/shop-prospect-diagnosis',
    'https://site.example.test/?q=1',
    'https://site.example.test/shop-prospect-diagnosis?q=1',
    'https://site.example.test/shop-prospect-diagnosis#top',
    'https://site.example.test/shop-prospect-diagnosis?',
    'https://site.example.test/shop-prospect-diagnosis#',
  ])('rejects %j as invalid', (raw) => {
    expect(codeOf(() => resolveSiteBaseUrl(raw, 'production'))).toBe('SITE_BASE_URL_INVALID');
  });

  it('accepts the product page URL with and without a trailing slash, normalised to no trailing slash', () => {
    expect(resolveSiteBaseUrl(PRODUCT_BASE, 'production')).toBe(PRODUCT_BASE);
    expect(resolveSiteBaseUrl(`${PRODUCT_BASE}/`, 'production')).toBe(PRODUCT_BASE);
    expect(resolveSiteBaseUrl(`${PRODUCT_BASE}///`, 'production')).toBe(PRODUCT_BASE);
  });

  it('accepts a bare https origin (no path) with and without a trailing slash', () => {
    expect(resolveSiteBaseUrl('https://site.example.test', 'production')).toBe('https://site.example.test');
    expect(resolveSiteBaseUrl('https://site.example.test/', 'production')).toBe('https://site.example.test');
  });
});

describe('resolveSiteBaseUrl in development', () => {
  it('uses the documented local product page address from config/site.json when unset', () => {
    expect(resolveSiteBaseUrl(undefined, 'development')).toBe(DEV_DEFAULT);
    expect(siteConfig.devBaseUrl).toBe(DEV_DEFAULT);
  });

  it('accepts http and https, with or without a path and trailing slash', () => {
    expect(resolveSiteBaseUrl('http://localhost:9999', 'development')).toBe('http://localhost:9999');
    expect(resolveSiteBaseUrl('http://localhost:9999/shop-prospect-diagnosis/', 'development')).toBe('http://localhost:9999/shop-prospect-diagnosis');
    expect(resolveSiteBaseUrl('https://site.example.test', 'development')).toBe('https://site.example.test');
  });

  it('still rejects an invalid value (no silent fallback to the default)', () => {
    expect(codeOf(() => resolveSiteBaseUrl('nonsense', 'development'))).toBe('SITE_BASE_URL_INVALID');
    expect(codeOf(() => resolveSiteBaseUrl('http://localhost:9999/p?x=1', 'development'))).toBe('SITE_BASE_URL_INVALID');
  });
});

describe('site links', () => {
  it('logs the explicit failure code', () => {
    expect(failureCodeOf(new SiteBaseUrlError('SITE_BASE_URL_MISSING'))).toBe('SITE_BASE_URL_MISSING');
    expect(failureCodeOf(new SiteBaseUrlError('SITE_BASE_URL_INVALID'))).toBe('SITE_BASE_URL_INVALID');
  });

  it('links only the product page and the manual, in this order', () => {
    expect(SITE_LINKS.map((link) => link.path)).toEqual(['/', '/manual/']);
    expect(SITE_LINKS.map((link) => link.labelKey)).toEqual(['siteLinks.home', 'siteLinks.manual']);
  });

  it('joins a path base without dropping its path', () => {
    expect(siteHref(PRODUCT_BASE, '/')).toBe(`${PRODUCT_BASE}/`);
    expect(siteHref(PRODUCT_BASE, '/manual/')).toBe(`${PRODUCT_BASE}/manual/`);
  });

  it('joins a bare origin base', () => {
    expect(siteHref('https://s.example.test', '/')).toBe('https://s.example.test/');
    expect(siteHref('https://s.example.test', '/manual/')).toBe('https://s.example.test/manual/');
  });

  it.each([['https://site.example.test'], ['https://site.example.test/'], [PRODUCT_BASE], [`${PRODUCT_BASE}/`]])(
    'builds the product and manual URLs from %j without a double slash',
    (raw) => {
      const base = resolveSiteBaseUrl(raw, 'production');
      const hrefs = SITE_LINKS.map((link) => siteHref(base, link.path));
      expect(hrefs[0]).toBe(`${base}/`);
      expect(hrefs[1]).toBe(`${base}/manual/`);
      for (const href of hrefs) expect(href.replace('https://', '')).not.toContain('//');
    },
  );

  it.each(SITE_LINKS.map((link) => [link.path]))('link %s points at an existing file in site/', (path) => {
    const file = path === '/' ? 'site/index.html' : `site${path}index.html`;
    expect(existsSync(resolve(ROOT, file))).toBe(true);
  });

  it.each(['/terms/', '/privacy/', '/operator/'].map((path) => [path]))('no link is kept for the legal page %s', (path) => {
    expect(SITE_LINKS.map((link) => link.path)).not.toContain(path);
  });

  it.each(SITE_LINKS.map((link) => [link.labelKey]))('label key %s exists in en.json', (key) => {
    expect(Object.keys(enJson)).toContain(key);
    expect(Object.keys(enJson)).toContain('siteLinks.label');
  });

  it.each(['siteLinks.terms', 'siteLinks.privacy', 'siteLinks.operator'])('en.json no longer has the retired key %s', (key) => {
    expect(Object.keys(enJson)).not.toContain(key);
  });
});
