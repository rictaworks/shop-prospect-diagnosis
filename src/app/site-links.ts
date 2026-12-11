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

// The only place SITE_BASE_URL is read and validated. A bare origin only (no path, query or credentials).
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
  if (!secure || url.origin !== raw.replace(/\/+$/, '')) throw new SiteBaseUrlError('SITE_BASE_URL_INVALID');
  return url.origin;
}

// Static-site pages the app links to. Later issues add entries together with their site/ files.
export const SITE_LINKS = [{ path: '/', labelKey: 'siteLinks.home' }] as const;
export type SiteLink = (typeof SITE_LINKS)[number];

export function siteHref(base: string, path: string): string {
  return new URL(path, `${base}/`).toString();
}
