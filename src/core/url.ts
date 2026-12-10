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
const TRAILING_DOTS = /\.+$/;
// "scheme:" not followed by "//", unless it is "host:port" (digits after the colon).
const SCHEME_WITHOUT_SLASHES = /^[a-z][a-z0-9+.-]*:(?!\/\/)(?!\d+(?:[/?#]|$))/i;
const PERCENT_ESCAPE = /%([0-9a-f]{2})/gi;
const UNRESERVED = /^[A-Za-z0-9\-._~]$/;

// Google Maps URLs may carry the place only in the query, so those parameters are part of the identity.
const MAPS_PATH_PREFIX = '/maps';
const MAPS_IDENTITY_PARAMS = ['cid', 'ftid', 'place_id', 'q', 'query_place_id'] as const;

function isMapsUrl(hostname: string, path: string): boolean {
  if (hostname === 'maps.google.com') return true;
  return hostname === 'google.com' && (path === MAPS_PATH_PREFIX || path.startsWith(`${MAPS_PATH_PREFIX}/`));
}

/** "?name=value" pairs of the identifying parameters in a fixed order, or "" when there are none. */
function mapsIdentityQuery(parsed: URL): string {
  const pairs = MAPS_IDENTITY_PARAMS.flatMap((name) => {
    const value = parsed.searchParams.get(name);
    return value === null || value === '' ? [] : [`${name}=${encodeURIComponent(value)}`];
  });
  return pairs.length === 0 ? '' : `?${pairs.join('&')}`;
}

/** Decodes escapes of unreserved characters and uppercases the hex of the others. */
function normalizePercentEncoding(path: string): string {
  return path.replace(PERCENT_ESCAPE, (_match, hex: string) => {
    const char = String.fromCharCode(parseInt(hex, 16));
    return UNRESERVED.test(char) ? char : `%${hex.toUpperCase()}`;
  });
}

/**
 * Normalizes a store URL to its identity form: scheme, leading "www.", trailing slashes,
 * query and fragment are removed (a Google Maps URL keeps its place-identifying parameters), and the host is lowercased. A missing scheme is read as https.
 * Throws StoreUrlError for an empty, malformed or non-HTTP(S) input.
 */
export function normalizeStoreUrl(raw: string): Url {
  const trimmed = raw.trim();
  if (trimmed === '') throw new StoreUrlError('empty');

  if (!trimmed.includes(SCHEME_SEPARATOR) && SCHEME_WITHOUT_SLASHES.test(trimmed)) {
    throw new StoreUrlError('unsupported_scheme');
  }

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
  const bareHost = parsed.hostname.replace(TRAILING_DOTS, '');
  if (bareHost === '') throw new StoreUrlError('invalid');
  const hostname = bareHost.startsWith(WWW_PREFIX) ? bareHost.slice(WWW_PREFIX.length) : bareHost;
  const host = parsed.port === '' ? hostname : `${hostname}:${parsed.port}`;
  const path = normalizePercentEncoding(parsed.pathname).replace(/\/+$/, '');
  const query = isMapsUrl(hostname, path) ? mapsIdentityQuery(parsed) : '';
  return `${host}${path === '' && query !== '' ? '/' : path}${query}`;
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
