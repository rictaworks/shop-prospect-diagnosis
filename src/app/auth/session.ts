// Session resolution, sign-out and the requireSession guard (requirements 2, 11.1).
// In APP_ENV=development the existing dev bypass decides the user (resolveCurrentUser), as before.
// In production only a valid, unexpired, signed and not signed-out session cookie authenticates anyone.
import type { Context, MiddlewareHandler } from 'hono';
import type { D1Like } from '../adapters/d1/database';
import { D1RevokedSessions } from '../adapters/d1/revoked-sessions';
import { type CurrentUser, resolveAppEnv, resolveCurrentUser } from '../env';
import { requireBinding, type AuthEnvironment } from './bindings';
import { readCookie, SESSION_COOKIE } from './cookies';
import { AUTH_CONFIG } from './config';
import { randomToken } from './crypto';
import { openToken, sealToken } from './token';

// Creates a new session identifier on every login, so an earlier session value is never reused.
export function createSessionToken(sub: string, secret: string, nowSeconds: number): Promise<string> {
  return sealToken(
    { sub, sid: randomToken(16), exp: nowSeconds + AUTH_CONFIG.session.maxAgeSeconds },
    secret,
  );
}

type SessionClaims = { sub: string; sid: string; exp: number };

// The claims of the session cookie, only when this app signed it and it has not expired. A token without a
// sid could never be signed out, so it is refused. Sign-out is not checked here.
async function readSessionClaims(c: Context<AuthEnvironment>, nowSeconds: number): Promise<SessionClaims | null> {
  const token = readCookie(c.req.header('cookie'), SESSION_COOKIE);
  if (token === undefined) return null;
  const secret = requireBinding(c.env.SESSION_SECRET, 'SESSION_SECRET');
  const payload = await openToken(token, secret, nowSeconds);
  if (payload === null || typeof payload.sub !== 'string' || typeof payload.sid !== 'string') return null;
  return { sub: payload.sub, sid: payload.sid, exp: payload.exp };
}

function revokedSessionsOf(c: Context<AuthEnvironment>): D1RevokedSessions {
  // D1Database implements the subset of the D1 API that the adapters use.
  return new D1RevokedSessions(c.env.DB as unknown as D1Like);
}

export async function resolveUser(c: Context<AuthEnvironment>, nowSeconds: number): Promise<CurrentUser | null> {
  const appEnv = resolveAppEnv(c.env.APP_ENV);
  if (appEnv === 'development') return resolveCurrentUser(appEnv, c.env.DEV_AUTH_AS);
  const session = await readSessionClaims(c, nowSeconds);
  if (session === null || (await revokedSessionsOf(c).isRevoked(session.sid))) return null;
  return { sub: session.sub, isDevelopment: false };
}

// Ends the session of the request's cookie on the server, so a copy of the cookie stops working too.
// Without a valid token there is no session to end and nothing is written.
export async function revokeSession(c: Context<AuthEnvironment>, nowSeconds: number): Promise<void> {
  // In development no cookie signs anyone in (see resolveUser), so there is no session to end.
  if (resolveAppEnv(c.env.APP_ENV) === 'development') return;
  const session = await readSessionClaims(c, nowSeconds);
  if (session !== null) await revokedSessionsOf(c).revoke(session.sid, session.exp, nowSeconds);
}

// Redirects to sign-in when there is no user. keepNext returns the visitor to this path after login.
export function requireSession(
  deps: { now: () => Date },
  options: { keepNext?: boolean } = {},
): MiddlewareHandler<AuthEnvironment> {
  return async (c, next) => {
    const user = await resolveUser(c, Math.floor(deps.now().getTime() / 1000));
    if (user === null) {
      const target = options.keepNext === true ? `/login?next=${encodeURIComponent(c.req.path)}` : '/login';
      return c.redirect(target, 303);
    }
    c.set('user', user);
    await next();
  };
}
