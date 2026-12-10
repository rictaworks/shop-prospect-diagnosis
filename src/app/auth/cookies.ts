// Set-Cookie builders. Every auth cookie is HttpOnly, Secure, SameSite=Lax and Path=/ (requirements 11.1).
// The __Host- prefix forces Secure, Path=/ and no Domain attribute.
import { AUTH_CONFIG } from './config';

export const SESSION_COOKIE = AUTH_CONFIG.session.cookieName;
export const OAUTH_COOKIE = AUTH_CONFIG.oauth.cookieName;

function build(name: string, value: string, maxAgeSeconds: number): string {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export function sessionCookie(token: string): string {
  return build(SESSION_COOKIE, token, AUTH_CONFIG.session.maxAgeSeconds);
}

export function clearedSessionCookie(): string {
  return build(SESSION_COOKIE, '', 0);
}

export function oauthStateCookie(token: string): string {
  return build(OAUTH_COOKIE, token, AUTH_CONFIG.oauth.stateMaxAgeSeconds);
}

export function clearedOauthCookie(): string {
  return build(OAUTH_COOKIE, '', 0);
}

// Reads one cookie from a Cookie request header. Returns undefined when absent.
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (header === undefined) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return undefined;
}
