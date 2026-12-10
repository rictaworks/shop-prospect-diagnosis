// Cloudflare Access JWT verification for the admin Worker (requirements 11.1).
// Checks the RS256 signature against the team's JWKS, then iss, aud, exp and nbf.
// Every failure is an explicit AccessError. There is no fallback path, and the
// token is never logged or echoed back.

export type AccessErrorCode =
  | 'access_config_invalid'
  | 'access_token_missing'
  | 'access_token_invalid'
  | 'access_certs_unavailable';

/** Thrown for any failed Access check. `status` is the HTTP status the Worker answers with. */
export class AccessError extends Error {
  readonly code: AccessErrorCode;
  readonly status: 401 | 403 | 500 | 503;

  constructor(code: AccessErrorCode, status: 401 | 403 | 500 | 503) {
    super(code);
    this.name = 'AccessError';
    this.code = code;
    this.status = status;
  }
}

export interface AccessConfig {
  /** Exact issuer, `https://<team>.cloudflareaccess.com` (no path, no trailing slash). */
  readonly teamDomain: string;
  /** Application Audience (AUD) tag of the Access application that protects this Worker. */
  readonly aud: string;
}

export interface AccessEnv {
  readonly APP_ENV?: string;
  readonly CF_ACCESS_TEAM_DOMAIN?: string;
  readonly CF_ACCESS_AUD?: string;
}

type Fetcher = (url: string) => Promise<Response>;

const ASSERTION_PATTERN = /^[A-Za-z0-9_-]+$/;

const invalidConfig = (): AccessError => new AccessError('access_config_invalid', 500);

/** Reads CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD. Any gap is a configuration error, never a bypass. */
export function parseAccessConfig(env: AccessEnv): AccessConfig {
  const teamValue = env.CF_ACCESS_TEAM_DOMAIN ?? '';
  const aud = env.CF_ACCESS_AUD ?? '';
  let url: URL;
  try {
    url = new URL(teamValue);
  } catch {
    throw invalidConfig();
  }
  if (url.protocol !== 'https:' || teamValue !== url.origin) throw invalidConfig();
  if (aud.trim() === '') throw invalidConfig();
  return { teamDomain: url.origin, aud };
}

/** True only for APP_ENV=development. Every other value, including unset, verifies the token. */
export function isDevelopmentEnv(env: { readonly APP_ENV?: string | undefined }): boolean {
  return env.APP_ENV === 'development';
}

function invalidToken(): AccessError {
  return new AccessError('access_token_invalid', 403);
}

function decodeSegment(segment: string): Uint8Array {
  if (!ASSERTION_PATTERN.test(segment)) throw invalidToken();
  const base64 = segment
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(segment.length / 4) * 4, '=');
  try {
    return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  } catch {
    throw invalidToken();
  }
}

function decodeJsonSegment(segment: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(decodeSegment(segment)));
  } catch {
    throw invalidToken();
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalidToken();
  return value as Record<string, unknown>;
}

export class AccessVerifier {
  private readonly config: AccessConfig;
  private readonly fetcher: Fetcher | undefined;

  constructor(config: AccessConfig, fetcher?: Fetcher) {
    this.config = config;
    this.fetcher = fetcher;
  }

  /** Resolves when the token is valid. Rejects with AccessError otherwise. */
  async verify(token: string | undefined): Promise<void> {
    if (token === undefined || token === '') throw new AccessError('access_token_missing', 401);

    const parts = token.split('.');
    if (parts.length !== 3) throw invalidToken();
    const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
    const header = decodeJsonSegment(headerPart);
    const payload = decodeJsonSegment(payloadPart);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw invalidToken();

    const jwk = await this.findKey(header.kid);
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const signed = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decodeSegment(signaturePart), signed);
    if (!valid) throw invalidToken();

    if (payload.iss !== this.config.teamDomain) throw invalidToken();
    const aud = payload.aud;
    const audMatches = Array.isArray(aud) ? aud.includes(this.config.aud) : aud === this.config.aud;
    if (!audMatches) throw invalidToken();
    const exp = payload.exp;
    if (typeof exp !== 'number' || exp * 1000 <= Date.now()) throw invalidToken();
    const nbf = payload.nbf;
    if (nbf !== undefined && (typeof nbf !== 'number' || nbf * 1000 > Date.now())) throw invalidToken();
  }

  /** Fetches the team certificates on every call. No cache is kept (no module-level state). */
  private async findKey(kid: string): Promise<{ n: string; e: string }> {
    const fetchCerts = this.fetcher ?? ((url: string) => globalThis.fetch(url));
    let response: Response;
    try {
      response = await fetchCerts(`${this.config.teamDomain}/cdn-cgi/access/certs`);
    } catch {
      throw new AccessError('access_certs_unavailable', 503);
    }
    if (!response.ok) throw new AccessError('access_certs_unavailable', 503);

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new AccessError('access_certs_unavailable', 503);
    }
    const keys = (body as { keys?: unknown } | null)?.keys;
    if (!Array.isArray(keys)) throw new AccessError('access_certs_unavailable', 503);

    for (const candidate of keys as Array<Record<string, unknown>>) {
      if (candidate.kid === kid && candidate.kty === 'RSA') {
        if (typeof candidate.n !== 'string' || typeof candidate.e !== 'string') {
          throw new AccessError('access_certs_unavailable', 503);
        }
        return { n: candidate.n, e: candidate.e };
      }
    }
    throw invalidToken();
  }
}
