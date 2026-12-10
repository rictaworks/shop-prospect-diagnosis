// Pure text helpers for contact messages (requirements.md 5.1, 5.4, 10). No I/O, no module-level state.
// The addressee line is fixed, the stop-page URL and the sender block are system-supplied fixed elements,
// and the edit amount of a sent draft is a character-level difference ratio.
import type { Rules } from './config';
import { isWellFormedOptOutToken, optOutTokenLength } from './opt-out';
import type { DraftChannel, SenderProfile } from './types';

const LINE_BREAK = '\n';
const BLANK_LINE = '\n\n';
const CRLF = /\r\n?/g;

/** Edit amount between the AI text and the sent text: character edit distance over the longer length (0 to 1). */
export function editRatio(original: string, edited: string): number {
  const a = [...original];
  const b = [...edited];
  const longest = Math.max(a.length, b.length);
  if (longest === 0) return 0;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const substitution = (previous[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1);
      current.push(Math.min(substitution, (previous[j] as number) + 1, (current[j - 1] as number) + 1));
    }
    previous = current;
  }
  return (previous[b.length] as number) / longest;
}

/** The text with its first line forced to the fixed addressee (5.1). Line breaks are normalised to LF. */
export function fixedAddresseeBody(body: string, addressee: string): string {
  const text = body.replace(CRLF, LINE_BREAK);
  const newline = text.indexOf(LINE_BREAK);
  return `${addressee}${LINE_BREAK}${newline === -1 ? '' : text.slice(newline + 1)}`;
}

/** Stop-page URL of a lead (10): base, path and the raw token. */
export function optOutUrlFor(baseUrl: string, path: string, token: string): string {
  return `${baseUrl}${path}?token=${token}`;
}

/**
 * The stop-page URL in the text whose token hashes to `expectedHash`, or null. Only well-formed tokens are
 * hashed, so a free-form edit cannot make the check expensive or accept a foreign token.
 */
export async function verifiedOptOutUrl(
  body: string,
  baseUrl: string,
  path: string,
  rules: Rules,
  expectedHash: string,
  hash: (token: string) => Promise<string>,
): Promise<string | null> {
  const prefix = `${baseUrl}${path}?token=`;
  const length = optOutTokenLength(rules);
  let from = body.indexOf(prefix);
  while (from !== -1) {
    const start = from + prefix.length;
    const token = body.slice(start, start + length);
    if (isWellFormedOptOutToken(token, rules) && (await hash(token)) === expectedHash) return `${prefix}${token}`;
    from = body.indexOf(prefix, start);
  }
  return null;
}

/**
 * The raw stop-page token inside an earlier sent text, found by its hash (10). Follow-ups reuse it, so the link
 * already sent keeps working and no second raw copy is stored anywhere. Null when no token in the text matches.
 */
export async function recoverOptOutToken(
  body: string,
  rules: Rules,
  expectedHash: string,
  hash: (token: string) => Promise<string>,
): Promise<string | null> {
  const marker = 'token=';
  const length = optOutTokenLength(rules);
  let from = body.indexOf(marker);
  while (from !== -1) {
    const start = from + marker.length;
    const token = body.slice(start, start + length);
    if (isWellFormedOptOutToken(token, rules) && (await hash(token)) === expectedHash) return token;
    from = body.indexOf(marker, start);
  }
  return null;
}

/** Lines that must appear in a message (5.3): the stop URL, and for email the sender name, address and contact. */
function requiredElements(channel: DraftChannel, sender: SenderProfile, optOutUrl: string): readonly string[] {
  return channel === 'email'
    ? [sender.businessName, sender.addressOrSourceUrl, sender.contactUrl, optOutUrl]
    : [optOutUrl];
}

/** Appends the required elements that the text lacks, each on its own line. Nothing present is repeated. */
export function ensureFixedElements(
  body: string,
  channel: DraftChannel,
  sender: SenderProfile,
  optOutUrl: string,
): string {
  const missing = requiredElements(channel, sender, optOutUrl).filter((element) => !body.includes(element));
  return missing.length === 0 ? body : `${body}${BLANK_LINE}${missing.join(LINE_BREAK)}`;
}

/** Starting text for a hand-written message: the addressee line and the fixed elements, no prose. */
export function manualSkeleton(
  addressee: string,
  channel: DraftChannel,
  sender: SenderProfile,
  optOutUrl: string,
): string {
  return ensureFixedElements(`${addressee}${LINE_BREAK}`, channel, sender, optOutUrl);
}
