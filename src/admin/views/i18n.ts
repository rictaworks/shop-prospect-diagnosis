import messages from '../i18n/en.json';

export type MessageKey = keyof typeof messages;

/** Returns an admin string. An unknown key throws (no silent fallback). */
export function t(key: MessageKey): string {
  const value = messages[key];
  if (value === undefined) throw new Error('i18n_key_missing');
  return value;
}
