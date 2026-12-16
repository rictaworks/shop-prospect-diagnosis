import { describe, expect, it } from 'vitest';
import en from '../../src/app/i18n/en.json';
import {
  DEFAULT_LOCALE,
  LANGUAGE_COOKIE,
  LOCALE_NAMES,
  SUPPORTED_LOCALES,
  isLocale,
  languageCookie,
  localeFromCookieHeader,
} from '../../src/app/i18n/locale';
import { MissingLanguagePackError, packFor, translatorFor } from '../../src/app/i18n/packs';

describe('language packs', () => {
  it('has a pack for every supported language, so no request fails on a missing pack', () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(() => packFor(locale), locale).not.toThrow();
    }
  });
});

describe('locale: default and supported values', () => {
  it('defaults to English and lists English and Japanese as supported', () => {
    expect(DEFAULT_LOCALE).toBe('en');
    expect(SUPPORTED_LOCALES).toEqual(['en', 'ja']);
  });

  it('names every locale in its own language', () => {
    expect(LOCALE_NAMES.en).toBe('English');
    expect(LOCALE_NAMES.ja).toBe('日本語');
  });

  it('accepts only supported values', () => {
    expect(isLocale('en', ['en', 'ja'])).toBe(true);
    expect(isLocale('ja', ['en', 'ja'])).toBe(true);
    expect(isLocale('ja', ['en'])).toBe(false);
    expect(isLocale('fr', ['en', 'ja'])).toBe(false);
    expect(isLocale(undefined, ['en', 'ja'])).toBe(false);
  });
});

describe('locale: reading the lang cookie', () => {
  it('reads lang among other cookies', () => {
    expect(localeFromCookieHeader('a=1; lang=ja; b=2', ['en', 'ja'])).toBe('ja');
    expect(localeFromCookieHeader('lang=en; a=1', ['en', 'ja'])).toBe('en');
  });

  it('uses English when no lang cookie is present', () => {
    expect(localeFromCookieHeader(undefined)).toBe('en');
    expect(localeFromCookieHeader('a=1')).toBe('en');
  });

  it('uses English for an unsupported or empty value instead of failing', () => {
    expect(localeFromCookieHeader('lang=fr')).toBe('en');
    expect(localeFromCookieHeader('lang=')).toBe('en');
  });

  it('does not select a language that is not supported yet', () => {
    expect(localeFromCookieHeader('lang=ja', ['en'])).toBe('en');
  });
});

describe('locale: writing the lang cookie', () => {
  it('uses the same attributes as the auth cookies and lasts one year', () => {
    expect(LANGUAGE_COOKIE).toBe('lang');
    expect(languageCookie('ja')).toBe('lang=ja; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000');
  });
});

describe('language packs', () => {
  it('English is the built-in pack and matches en.json', () => {
    expect(packFor('en')).toEqual(en);
    expect(translatorFor('en')('nav.dashboard')).toBe('Dashboard');
  });

  it('throws for a locale without a pack instead of falling back to English', () => {
    expect(() => packFor('ja', { en })).toThrow(MissingLanguagePackError);
  });

  it('translates with the pack given for the locale', () => {
    const packs = { en: { 'nav.dashboard': 'Dashboard' }, ja: { 'nav.dashboard': 'FIXTURE-JA' } };
    expect(translatorFor('ja', packs)('nav.dashboard')).toBe('FIXTURE-JA');
  });
});
