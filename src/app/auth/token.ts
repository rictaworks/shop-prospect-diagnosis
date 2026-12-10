// Signed, expiring payloads for the session cookie and the OAuth state cookie (HMAC-SHA256).
// Format: base64url(JSON payload) "." base64url(signature). Any failure to open returns null.
import { AUTH_CONFIG } from './config';
import { fromBase64Url, toBase64Url } from './crypto';

export type TokenPayload = { exp: number } & Record<string, string | number>;

const encoder = new TextEncoder();

async function hmacKey(secret: string): Promise<CryptoKey> {
  if (secret.length < AUTH_CONFIG.session.secretMinLength) {
    throw new Error('SESSION_SECRET_INVALID');
  }
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

export async function sealToken(payload: TokenPayload, secret: string): Promise<string> {
  const key = await hmacKey(secret);
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(body));
  return `${body}.${toBase64Url(new Uint8Array(signature))}`;
}

// Returns the payload only when the signature matches and exp is in the future. Otherwise null.
export async function openToken(token: string, secret: string, nowSeconds: number): Promise<TokenPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, signature] = parts as [string, string];
  const key = await hmacKey(secret);
  try {
    const valid = await crypto.subtle.verify('HMAC', key, fromBase64Url(signature), encoder.encode(body));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as unknown;
    if (typeof payload !== 'object' || payload === null) return null;
    const exp = (payload as { exp?: unknown }).exp;
    if (typeof exp !== 'number' || exp <= nowSeconds) return null;
    return payload as TokenPayload;
  } catch {
    return null;
  }
}
