export type MessageMap = Readonly<Record<string, string>>;
export type Translate = (key: string) => string;

export class MissingTranslationError extends Error {
  constructor(key: string) {
    super(`Missing translation key: ${key}`);
    this.name = 'MissingTranslationError';
  }
}

// Looks up flat keys. A missing key throws; there is no fallback text.
// Pages get their translator per request (localeMiddleware sets c.get('t')); packs.ts holds the packs.
export function createTranslator(messages: MessageMap): Translate {
  return (key) => {
    if (!Object.hasOwn(messages, key)) {
      throw new MissingTranslationError(key);
    }
    return messages[key] ?? '';
  };
}
