// Sign-in routes: login page, Google code flow with PKCE and state, callback, logout (requirements 2, 11.1, 11.4).
import { Hono } from 'hono';
import type { AuthEnvironment } from '../auth/bindings';
import { requireBinding } from '../auth/bindings';
import { randomToken } from '../auth/crypto';
import { AUTH_CONFIG } from '../auth/config';
import {
  clearedOauthCookie,
  clearedSessionCookie,
  OAUTH_COOKIE,
  oauthStateCookie,
  readCookie,
  sessionCookie,
} from '../auth/cookies';
import {
  buildAuthorizationUrl,
  createPkce,
  exchangeCodeForIdToken,
  fetchJwks,
  verifyIdToken,
} from '../auth/oauth';
import { isSameOriginRequest } from '../auth/csrf';
import { constantTimeEqual } from '../auth/crypto';
import { createSessionToken, resolveUser, revokeSession } from '../auth/session';
import { openToken, sealToken } from '../auth/token';
import { htmlDocument } from '../views/render';
import { LoginPage } from '../views/login';
import { StatusPage } from '../views/status';
import { t } from '../i18n';
import { type AuthDeps, callbackUrl, nowSeconds, repositoryFor, safeNext, shellOf } from './shared';

export type { AuthDeps } from './shared';

export function createAuthRoutes(deps: AuthDeps): Hono<AuthEnvironment> {
  const router = new Hono<AuthEnvironment>();

  router.get('/login', async (c) => {
    const user = await resolveUser(c, nowSeconds(deps));
    if (user !== null) return c.redirect('/workspaces', 303);
    return htmlDocument(
      c,
      200,
      LoginPage({ shell: shellOf(c, null), failed: false, nextPath: safeNext(c.req.query('next')) }),
    );
  });

  router.get('/auth/google', async (c) => {
    const clientId = requireBinding(c.env.GOOGLE_CLIENT_ID, 'GOOGLE_CLIENT_ID');
    const secret = requireBinding(c.env.SESSION_SECRET, 'SESSION_SECRET');
    const state = randomToken(32);
    const nonce = randomToken(32);
    const pkce = await createPkce();
    const next = safeNext(c.req.query('next')) ?? '/workspaces';
    const sealed = await sealToken(
      { state, nonce, verifier: pkce.verifier, next, exp: nowSeconds(deps) + AUTH_CONFIG.oauth.stateMaxAgeSeconds },
      secret,
    );
    c.header('Set-Cookie', oauthStateCookie(sealed), { append: true });
    return c.redirect(
      buildAuthorizationUrl({
        clientId,
        redirectUri: callbackUrl(c.req.url),
        state,
        nonce,
        challenge: pkce.challenge,
      }),
      303,
    );
  });

  router.get('/auth/google/callback', async (c) => {
    const log = c.get('log');
    const secret = requireBinding(c.env.SESSION_SECRET, 'SESSION_SECRET');
    const clientId = requireBinding(c.env.GOOGLE_CLIENT_ID, 'GOOGLE_CLIENT_ID');
    const clientSecret = requireBinding(c.env.GOOGLE_CLIENT_SECRET, 'GOOGLE_CLIENT_SECRET');
    const now = nowSeconds(deps);

    const fail = (reason: string) => {
      log.warn('auth.login.failed', { reason });
      c.header('Set-Cookie', clearedOauthCookie(), { append: true });
      return htmlDocument(c, 400, LoginPage({ shell: shellOf(c, null), failed: true, nextPath: undefined }));
    };

    const sealed = readCookie(c.req.header('cookie'), OAUTH_COOKIE);
    const stored = sealed === undefined ? null : await openToken(sealed, secret, now);
    if (stored === null || typeof stored.state !== 'string' || typeof stored.nonce !== 'string') {
      return fail('state_missing_or_invalid');
    }
    if (c.req.query('error') !== undefined) return fail('provider_error');
    const code = c.req.query('code');
    const state = c.req.query('state');
    if (code === undefined || state === undefined || !constantTimeEqual(state, stored.state)) {
      return fail('state_mismatch');
    }

    let identity: { sub: string; name: string };
    try {
      const idToken = await exchangeCodeForIdToken({
        code,
        verifier: String(stored.verifier),
        clientId,
        clientSecret,
        redirectUri: callbackUrl(c.req.url),
        fetch: deps.fetch,
      });
      const jwks = await fetchJwks(deps.fetch);
      identity = await verifyIdToken(idToken, { clientId, nonce: stored.nonce, nowSeconds: now, jwks });
    } catch (error) {
      return fail(error instanceof Error ? error.message : 'unknown');
    }

    // Only the sub and the display name are stored (requirements 11.4). The session is new on every login.
    await repositoryFor(c).upsertUser(identity.sub, identity.name);
    const session = await createSessionToken(identity.sub, secret, now);
    c.header('Set-Cookie', sessionCookie(session), { append: true });
    c.header('Set-Cookie', clearedOauthCookie(), { append: true });
    log.info('auth.login.succeeded');
    return c.redirect(safeNext(String(stored.next)) ?? '/workspaces', 303);
  });

  router.post('/logout', async (c) => {
    if (!isSameOriginRequest(c.req.raw)) {
      return htmlDocument(
        c,
        403,
        StatusPage({ shell: shellOf(c, null), title: t('status.forbidden.title'), body: t('status.forbidden.body'), actionHref: "/login", actionLabel: t('login.heading') }),
      );
    }
    // Revoke first: if the database fails, the request fails and the visitor is not told they are signed out.
    await revokeSession(c, nowSeconds(deps));
    c.header('Set-Cookie', clearedSessionCookie(), { append: true });
    return c.redirect('/login', 303);
  });

  return router;
}
