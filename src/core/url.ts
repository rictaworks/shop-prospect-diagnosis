// Store identity URL normalization (requirements.md 4.2).
// Pure: no Workers, D1, Hono or network code.
import type { Url } from './types';

export const STORE_URL_ERROR_CODES = ['empty', 'invalid', 'unsupported_scheme', 'no_store_url'] as const;
export type StoreUrlErrorCode = (typeof STORE_URL_ERROR_CODES)[number];

/** Thrown for a store URL that cannot be normalized. The code locates the cause. */
export class StoreUrlError extends Error {
  readonly code: StoreUrlErrorCode;

  constructor(code: StoreUrlErrorCode) {
    super(code);
    this.name = 'StoreUrlError';
    this.code = code;
  }
}

const SCHEME_SEPARATOR = '://';
const DEFAULT_SCHEME = 'https://';
const ALLOWED_PROTOCOLS = ['http:', 'https:'] as const;
const WWW_PREFIX = 'www.';

/**
 * Normalizes a store URL to its identity form: scheme, leading "www.", trailing slashes,
 * query and fragment are removed, and the host is lowercased. A missing scheme is read as https.
 * Throws StoreUrlError for an empty, malformed or non-HTTP(S) input.
 */
export function normalizeStoreUrl(raw: string): Url {
  const trimmed = raw.trim();
  if (trimmed === '') throw new StoreUrlError('empty');

  const withScheme = trimmed.includes(SCHEME_SEPARATOR) ? trimmed : `${DEFAULT_SCHEME}${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new StoreUrlError('invalid');
  }
  if (!(ALLOWED_PROTOCOLS as readonly string[]).includes(parsed.protocol)) {
    throw new StoreUrlError('unsupported_scheme');
  }
  if (parsed.hostname === '') throw new StoreUrlError('invalid');

  // URL lowercases the host; the path keeps its case.
  const host = parsed.host.startsWith(WWW_PREFIX) ? parsed.host.slice(WWW_PREFIX.length) : parsed.host;
  const path = parsed.pathname.replace(/\/+$/, '');
  return `${host}${path}`;
}

export interface StoreUrlSources {
  /** The store's own site URL, or null when the store has none. */
  readonly ownSiteUrl: string | null;
  /** The Google Maps store URL, or null when absent. */
  readonly mapsUrl: string | null;
}

/**
 * Store identity: the own site URL when present, otherwise the Google Maps store URL.
 * A present but invalid own site URL throws; it is never silently replaced by the Maps URL.
 */
export function resolveStoreUrl(sources: StoreUrlSources): Url {
  const own = sources.ownSiteUrl?.trim() ?? '';
  if (own !== '') return normalizeStoreUrl(own);

  const maps = sources.mapsUrl?.trim() ?? '';
  if (maps !== '') return normalizeStoreUrl(maps);

  throw new StoreUrlError('no_store_url');
}
