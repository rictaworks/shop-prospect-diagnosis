// Google sign-in: authorization code flow with PKCE (S256). Scopes are openid and profile only.
// The ID token is verified locally: RS256 signature against Google's JWKS, iss, aud, exp and nonce.
// Every failure throws an Error whose message is a fixed code (no token text in errors or logs).
import { AUTH_CONFIG } from './config';
import { fromBase64Url, randomToken, sha256Base64Url } from './crypto';

export type Jwk = JsonWebKey & { kid?: string };
export type JwkSet = { keys: Jwk[] };
export type FetchLike = typeof fetch;

export async function createPkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomToken(32);
  return { verifier, challenge: await sha256Base64Url(verifier) };
}

export function buildAuthorizationUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  challenge: string;
}): string {
  const url = new URL(AUTH_CONFIG.oauth.authorizationEndpoint);
  url.search = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: 'code',
    scope: AUTH_CONFIG.oauth.scopes,
    state: input.state,
    nonce: input.nonce,
    code_challenge: input.challenge,
    code_challenge_method: 'S256',
  }).toString();
  return url.toString();
}

export async function exchangeCodeForIdToken(input: {
  code: string;
  verifier: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetch: FetchLike;
}): Promise<string> {
  const response = await input.fetch(AUTH_CONFIG.oauth.tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: input.code,
      client_id: input.clientId,
      client_secret: input.clientSecret,
      redirect_uri: input.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: input.verifier,
    }).toString(),
  });
  if (!response.ok) throw new Error('GOOGLE_TOKEN_EXCHANGE_FAILED');
  const body = (await response.json()) as { id_token?: unknown };
  if (typeof body.id_token !== 'string') throw new Error('GOOGLE_TOKEN_EXCHANGE_FAILED');
  return body.id_token;
}

export async function fetchJwks(fetch: FetchLike): Promise<JwkSet> {
  const response = await fetch(AUTH_CONFIG.oauth.jwksUri);
  if (!response.ok) throw new Error('GOOGLE_JWKS_FETCH_FAILED');
  return (await response.json()) as JwkSet;
}

function parseSegment(segment: string): Record<string, unknown> {
  try {
    const value = JSON.parse(new TextDecoder().decode(fromBase64Url(segment))) as unknown;
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    // Fall through to the explicit error below.
  }
  throw new Error('ID_TOKEN_MALFORMED');
}

export async function verifyIdToken(
  token: string,
  options: { clientId: string; nonce: string; nowSeconds: number; jwks: JwkSet },
): Promise<{ sub: string; name: string }> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('ID_TOKEN_MALFORMED');
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  const header = parseSegment(headerPart);
  if (header.alg !== 'RS256') throw new Error('ID_TOKEN_ALGORITHM_INVALID');

  const jwk = options.jwks.keys.find((key) => key.kid === header.kid && key.kty === 'RSA');
  if (jwk === undefined) throw new Error('ID_TOKEN_KEY_NOT_FOUND');
  if (typeof jwk.n !== 'string' || typeof jwk.e !== 'string') throw new Error('ID_TOKEN_KEY_NOT_FOUND');
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  let signatureValid = false;
  try {
    signatureValid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      fromBase64Url(signaturePart),
      new TextEncoder().encode(`${headerPart}.${payloadPart}`),
    );
  } catch {
    signatureValid = false;
  }
  if (!signatureValid) throw new Error('ID_TOKEN_SIGNATURE_INVALID');

  const claims = parseSegment(payloadPart);
  if (typeof claims.iss !== 'string' || !AUTH_CONFIG.oauth.issuers.includes(claims.iss)) {
    throw new Error('ID_TOKEN_ISSUER_INVALID');
  }
  if (claims.aud !== options.clientId) throw new Error('ID_TOKEN_AUDIENCE_INVALID');
  if (typeof claims.exp !== 'number' || claims.exp <= options.nowSeconds) throw new Error('ID_TOKEN_EXPIRED');
  if (claims.nonce !== options.nonce) throw new Error('ID_TOKEN_NONCE_MISMATCH');
  if (typeof claims.sub !== 'string' || claims.sub.length === 0) throw new Error('ID_TOKEN_MALFORMED');
  if (typeof claims.name !== 'string' || claims.name.trim().length === 0) throw new Error('ID_TOKEN_NAME_MISSING');
  // Only sub and name leave this function. Other claims (such as email) are never read or stored.
  return { sub: claims.sub, name: claims.name };
}
