import en from './en.json';

export type MessageMap = Readonly<Record<string, string>>;
export type Translate = (key: string) => string;

export class MissingTranslationError extends Error {
  constructor(key: string) {
    super(`Missing translation key: ${key}`);
    this.name = 'MissingTranslationError';
  }
}

// Looks up flat keys. A missing key throws; there is no fallback text.
export function createTranslator(messages: MessageMap): Translate {
  return (key) => {
    if (!Object.hasOwn(messages, key)) {
      throw new MissingTranslationError(key);
    }
    return messages[key] ?? '';
  };
}

export const t: Translate = createTranslator(en);
