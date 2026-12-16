import type { MiddlewareHandler } from 'hono';
import type { Translate } from './index';
import { localeFromCookieHeader, type Locale, SUPPORTED_LOCALES } from './locale';
import { translatorFor } from './packs';

export type LocaleVariables = { locale: Locale; t: Translate };

// Sets the locale and its translator for this request. The app registers it before any route, so the
// error pages have them too. Routes read them with c.get('t') and c.get('locale').
export const localeMiddleware: MiddlewareHandler<{ Variables: LocaleVariables }> = async (c, next) => {
  const locale = localeFromCookieHeader(c.req.header('cookie'), SUPPORTED_LOCALES);
  c.set('locale', locale);
  c.set('t', translatorFor(locale));
  // Every page depends on the lang cookie, so a shared cache must key on it.
  c.header('Vary', 'Cookie', { append: true });
  await next();
};
