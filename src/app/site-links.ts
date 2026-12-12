import siteConfig from '../../config/site.json';
import type { AppEnv } from './env';

export type SiteBaseUrlCode = 'SITE_BASE_URL_MISSING' | 'SITE_BASE_URL_INVALID';

// The message is the code, so the 500 log line carries it (failureCodeOf in index.tsx).
export class SiteBaseUrlError extends Error {
  constructor(code: SiteBaseUrlCode) {
    super(code);
    this.name = 'SiteBaseUrlError';
  }
}

// The only place SITE_BASE_URL is read and validated. It is the product page URL: origin plus an optional path.
// No query, fragment or credentials. A trailing slash is allowed and removed. Other forms are rejected by a
// round-trip check (the value must equal origin + pathname), so normalisation never hides a bad value.
// Production: required and https. Development: unset uses the documented local address; http or https.
// An invalid value is an explicit error in both environments (no fallback to the default).
export function resolveSiteBaseUrl(raw: string | undefined, appEnv: AppEnv): string {
  if (raw === undefined || raw === '') {
    if (appEnv === 'development') return siteConfig.devBaseUrl;
    throw new SiteBaseUrlError('SITE_BASE_URL_MISSING');
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SiteBaseUrlError('SITE_BASE_URL_INVALID');
  }
  const secure = url.protocol === 'https:' || (appEnv === 'development' && url.protocol === 'http:');
  const normalized = `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  if (!secure || normalized !== raw.replace(/\/+$/, '')) throw new SiteBaseUrlError('SITE_BASE_URL_INVALID');
  return normalized;
}

// Pages the app links to (footer of the sign-in page, the sidebar pages and the stop page): the product page
// and the manual. Paths start with '/' and are joined to the base by string concatenation (see siteHref).
export const SITE_LINKS = [
  { path: '/', labelKey: 'siteLinks.home' },
  { path: '/manual/', labelKey: 'siteLinks.manual' },
] as const;
export type SiteLink = (typeof SITE_LINKS)[number];

// The base has no trailing slash (resolveSiteBaseUrl guarantees it), so a path base is kept intact.
export function siteHref(base: string, path: string): string {
  return `${base}${path}`;
}
