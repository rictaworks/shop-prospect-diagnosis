import { Hono, type Context } from 'hono';
import type { AuthEnvironment } from '../auth/bindings';
import { isSameOriginRequest } from '../auth/csrf';
import { resolveAnalyticsToken } from '../env';
import { isLocale, type Locale, languageCookie, SUPPORTED_LOCALES } from '../i18n/locale';
import { type Shell, htmlDocument } from '../views/render';
import { StatusPage } from '../views/status';
import { stopPageReturnPath } from './opt-out';
import { languageReturnPath } from './shared';

export type LanguageRouteOptions = {
  // Languages a visitor may choose. Defaults to SUPPORTED_LOCALES; tests pass more to exercise the switch.
  supported?: readonly Locale[];
};

// Language switch (issue #168). POST /language stores the choice in the lang cookie and returns to the page the
// visitor was on. The request must come from this origin, and the return path must stay on this site.
export function createLanguageRoutes(options: LanguageRouteOptions = {}): Hono<AuthEnvironment> {
  const supported = options.supported ?? SUPPORTED_LOCALES;
  const router = new Hono<AuthEnvironment>();

  router.post('/language', async (c) => {
    if (!isSameOriginRequest(c.req.raw)) return refusal(c, 403, 'forbidden');

    const form = await c.req.parseBody();
    const requested = typeof form.lang === 'string' ? form.lang : undefined;
    if (!isLocale(requested, supported)) return refusal(c, 400, 'badRequest');

    // The stop page sends its token in a field of its own; it is kept only when it is well-formed (issue #186).
    const next = stopPageReturnPath(
      languageReturnPath(typeof form.next === 'string' ? form.next : undefined),
      typeof form.token === 'string' ? form.token : undefined,
    );
    c.header('Set-Cookie', languageCookie(requested), { append: true });
    // The return path can carry the stop-page token (issue #186), so the redirect is not cached.
    c.header('Cache-Control', 'no-store');
    return c.redirect(next, 303);
  });

  return router;
}

// Error page for a refused language change. The request may have no signed-in user, so the shell is built here.
function refusal(c: Context<AuthEnvironment>, status: 400 | 403, copy: 'forbidden' | 'badRequest') {
  const t = c.get('t');
  const title = copy === 'forbidden' ? t('status.forbidden.title') : t('status.badRequest.title');
  const body = copy === 'forbidden' ? t('status.forbidden.body') : t('status.badRequest.body');
  const shell: Shell = {
    t,
    locale: c.get('locale'),
    currentPath: '/',
    user: null,
    nonce: c.get('secureHeadersNonce'),
    analyticsToken: resolveAnalyticsToken(c.env?.WEB_ANALYTICS_TOKEN),
  };
  return htmlDocument(
    c,
    status,
    StatusPage({
      shell,
      title,
      body,
      actionHref: '/',
      actionLabel: t('error.backHome'),
    }),
  );
}
