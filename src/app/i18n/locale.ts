import { readCookie } from '../auth/cookies';

// Display languages (issue #168). A language is shown only when it is listed here and has a pack in packs.ts.
export type Locale = 'en' | 'ja';

// Languages the app offers. Add a language here together with its pack in packs.ts. The language switcher appears
// once more than one language is listed.
export const SUPPORTED_LOCALES: readonly Locale[] = ['en', 'ja'];

export const DEFAULT_LOCALE: Locale = 'en';

// Each language is named in itself, so a reader can find their own language in the switcher.
export const LOCALE_NAMES: Readonly<Record<Locale, string>> = { en: 'English', ja: '日本語' };

export const LANGUAGE_COOKIE = 'lang';
const LANGUAGE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

export function isLocale(value: unknown, supported: readonly Locale[] = SUPPORTED_LOCALES): value is Locale {
  return typeof value === 'string' && (supported as readonly string[]).includes(value);
}

// A missing or unsupported value selects the default language. It is not an error: every page must render.
export function localeFromCookieHeader(
  header: string | undefined,
  supported: readonly Locale[] = SUPPORTED_LOCALES,
): Locale {
  const value = readCookie(header, LANGUAGE_COOKIE);
  return isLocale(value, supported) ? value : DEFAULT_LOCALE;
}

// Same attributes as the auth cookies. The value is a supported locale code, so it needs no escaping.
export function languageCookie(locale: Locale): string {
  return `${LANGUAGE_COOKIE}=${locale}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${LANGUAGE_MAX_AGE_SECONDS}`;
}
