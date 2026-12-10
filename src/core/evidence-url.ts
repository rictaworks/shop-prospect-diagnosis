// Evidence URL policy for observations (requirements.md 4.1): only public pages of the store's own site,
// Google Maps, booking sites and SNS are accepted. Pure: no Workers, D1, Hono or network code.
// The URL is checked as text only. It is never fetched, so no server-side request is made to it.

export const EVIDENCE_URL_ERROR_CODES = [
  'missing',
  'too_long',
  'invalid',
  'unsupported_scheme',
  'credentials',
  'not_public_host',
  'host_not_allowed',
] as const;
export type EvidenceUrlErrorCode = (typeof EVIDENCE_URL_ERROR_CODES)[number];

/** A host and the path prefix under it that counts as the public page type. "/" means any path. */
export interface HostRule {
  readonly host: string;
  readonly pathPrefix: string;
}

export interface EvidencePolicy {
  /** Host of the store's own site (www. removed), or null when the store identity is a map URL. */
  readonly ownHost: string | null;
  readonly maxLength: number;
  readonly mapsRules: readonly HostRule[];
  readonly bookingRules: readonly HostRule[];
  readonly snsRules: readonly HostRule[];
}

export type EvidenceUrlCheck =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly code: EvidenceUrlErrorCode };

const ALLOWED_PROTOCOLS: readonly string[] = ['http:', 'https:'];
const WWW_PREFIX = 'www.';
const IPV4_LITERAL = /^\d{1,3}(\.\d{1,3}){3}$/;

/** Host of a normalized store URL (see normalizeStoreUrl): the part before the first "/", without port. */
export function ownHostOf(normalizedUrl: string): string {
  const authority = normalizedUrl.split('/')[0] ?? '';
  return authority.replace(/:\d+$/, '');
}

function withoutWww(host: string): string {
  return host.startsWith(WWW_PREFIX) ? host.slice(WWW_PREFIX.length) : host;
}

function hostMatches(host: string, ruleHost: string): boolean {
  return host === ruleHost || host.endsWith(`.${ruleHost}`);
}

function pathMatches(pathname: string, prefix: string): boolean {
  if (prefix === '/') return true;
  const base = prefix.endsWith('/') ? prefix : `${prefix}/`;
  return pathname === prefix || pathname.startsWith(base);
}

function matchesRules(host: string, pathname: string, rules: readonly HostRule[]): boolean {
  return rules.some((rule) => hostMatches(host, rule.host) && pathMatches(pathname, rule.pathPrefix));
}

/** A host that can only reach this machine or a private network is not a public page. */
function isPublicHost(host: string): boolean {
  if (host === '' || host === 'localhost' || host.endsWith('.localhost')) return false;
  if (host.startsWith('[') || IPV4_LITERAL.test(host)) return false;
  return host.includes('.');
}

/** Checks one evidence URL against the policy. The code locates the cause; nothing is fetched. */
export function checkEvidenceUrl(raw: string, policy: EvidencePolicy): EvidenceUrlCheck {
  const trimmed = raw.trim();
  if (trimmed === '') return { ok: false, code: 'missing' };
  if (trimmed.length > policy.maxLength) return { ok: false, code: 'too_long' };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, code: 'invalid' };
  }
  if (!ALLOWED_PROTOCOLS.includes(parsed.protocol)) return { ok: false, code: 'unsupported_scheme' };
  if (parsed.username !== '' || parsed.password !== '') return { ok: false, code: 'credentials' };

  const host = withoutWww(parsed.hostname.replace(/\.+$/, ''));
  if (!isPublicHost(host)) return { ok: false, code: 'not_public_host' };

  const ownMatch = policy.ownHost !== null && hostMatches(host, withoutWww(policy.ownHost));
  const pathname = parsed.pathname;
  const allowed =
    ownMatch ||
    matchesRules(host, pathname, policy.mapsRules) ||
    matchesRules(host, pathname, policy.bookingRules) ||
    matchesRules(host, pathname, policy.snsRules);
  if (!allowed) return { ok: false, code: 'host_not_allowed' };
  return { ok: true, url: parsed.href };
}
