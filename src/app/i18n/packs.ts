import en from './en.json';
import ja from './ja.json';
import { createTranslator, type MessageMap, type Translate } from './index';
import type { Locale } from './locale';

export class MissingLanguagePackError extends Error {
  constructor(locale: string) {
    super(`Missing language pack: ${locale}`);
    this.name = 'MissingLanguagePackError';
  }
}

export type Packs = Readonly<Partial<Record<Locale, MessageMap>>>;

// One pack per language. A language gets its JSON file here and a line in SUPPORTED_LOCALES (locale.ts).
export const PACKS: Packs = { en, ja };

// A locale without a pack is an explicit error. There is no fallback to another language.
export function packFor(locale: Locale, packs: Packs = PACKS): MessageMap {
  const pack = packs[locale];
  if (pack === undefined) throw new MissingLanguagePackError(locale);
  return pack;
}

export function translatorFor(locale: Locale, packs: Packs = PACKS): Translate {
  return createTranslator(packFor(locale, packs));
}
