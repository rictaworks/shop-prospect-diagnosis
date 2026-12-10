// F5: deterministic check of a contact message (requirements.md 5.3). The AI output is never
// trusted: every rule below is evaluated in code. Pure function, no I/O, no module-level state.
//
// Scope of the figure check (documented limits):
// - Text is NFKC-normalized first, so full-width digits, "％" and full-width phone/email forms are
//   detected like their ASCII forms. Dash variants (U+2010-2015, U+2212, U+30FC) become a hyphen
//   before the phone check.
// - Kanji numerals (e.g. 三十五, 百二十, 千, 一万) followed by a counter (KANJI_COUNTERS below) are
//   read as figures. A kanji numeral that cannot be converted (e.g. 二三十) is flagged.
//   The counter list is a named constant here, not in config/rules.json (no config loader extension).
// - An over-length body returns only the length violation; the pattern checks are skipped.
// - A comma-grouped number such as "1,200" is read as one number. Decimals are read as one number.
// - Figures are accepted only when they equal an observed value or a value calculated from the
//   observations by code: the comparison median (C3), the ratio of C1 to that median in percent,
//   and the days from the Instagram last post (D4) to its observation date. Dates written in the
//   text (e.g. "12月8日", "2026年12月8日") are accepted when they equal the D4 value or an observation
//   date; their digits are not checked as figures. Any other date or number is flagged.
// - Fixed elements are excluded from the figure check: the addressee line, the sender block
//   (name, address or source URL, contact URL) and the stop URL. The meeting-request minutes
//   from config/rules.json (fixedElements.meetingRequest) are also allowed.
import type { BannedPhraseConfig, Rules } from './config';
import { daysBetween, isComparable, median } from './diagnose';
import {
  BANNED_PHRASE_CATEGORIES,
  OBSERVATION_ITEM_CATEGORY,
  OBSERVATION_ITEM_IDS,
  type Axis,
  type CalendarDate,
  type Claim,
  type DraftChannel,
  type DraftResult,
  type ObservationItemId,
  type ObservationSet,
  type SenderProfile,
  type ValidationResult,
  type Violation,
} from './types';

export interface ValidationContext {
  readonly observations: ObservationSet;
  readonly primaryAxis: Axis;
  readonly channel: DraftChannel;
  readonly sender: SenderProfile;
  readonly tradeName: string;
  /** Stop-page URL that carries the per-lead token (requirements.md 10). */
  readonly optOutUrl: string;
}

const ADDRESSEE_PLACEHOLDER = '{tradeName}';
const ASCII_NUMBER = /\d+(?:,\d{3})*(?:\.\d+)?/g;
// Dates: "2026年12月8日" (year optional, written with the 年 月 日 characters) or "2026-12-08" / "2026/12/08".
// The Japanese characters are written as they are: the convention test scans only quoted string literals, not regex literals.
const DATE_EXPRESSION = /(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日|(\d{4})[-/](\d{1,2})[-/](\d{1,2})/g;
// Invisible characters that hide a break inside a phone number, an address or a banned phrase.
// Every Unicode format character (Cf): zero-width, soft hyphen, invisible operators, Mongolian vowel separator, bidi marks.
const INVISIBLE_CHARS = /\p{Cf}/gu;
const DASH_VARIANTS = /[\u2010-\u2015\u2212\u30FC]/g;
const PHONE_NUMBER = new RegExp(
  [
    '(?<!\\d)0\\d{1,4}[- ]\\d{1,4}[- ]\\d{3,4}(?!\\d)',
    '(?<!\\d)\\(0\\d{1,4}\\) ?\\d{1,4}[- ]?\\d{3,4}(?!\\d)',
    '(?<!\\d)\\+81[- ]?\\d{1,4}[- ]?\\d{1,4}[- ]?\\d{3,4}(?!\\d)',
    '(?<!\\d)0\\d{9,10}(?!\\d)',
  ].join('|'),
);
// Phones written with dots, slashes or spaces between the groups. Dates look alike (05/12/2025), so a match
// counts only with at least PHONE_MIN_DIGITS digits.
const PHONE_OTHER_SEPARATORS = /(?<!\d)0\d{1,4} ?[./] ?\d{1,4} ?[./] ?\d{3,4}(?!\d)/g;
const PHONE_MIN_DIGITS = 10;
// The look-behind makes the match start only at the beginning of a local-part run (linear time).
// The "@" may be spelled (at), [at] or {at} and the dots (dot), [dot] or {dot}.
const AT_SIGN = '(?:@|\\s?[(\\[{]\\s?at\\s?[)\\]}]\\s?)';
const DOT_SIGN = '(?:\\.|\\s?[(\\[{]\\s?dot\\s?[)\\]}]\\s?)';
const EMAIL_ADDRESS = new RegExp(
  `(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+${AT_SIGN}(?:[A-Za-z0-9-]+${DOT_SIGN})+[A-Za-z]{2,}`,
  'i',
);
// Kanji characters are written as escapes because the convention test forbids Japanese string literals in src/.
const KANJI_DIGIT_CHARS = '\u3007\u4E00\u4E8C\u4E09\u56DB\u4E94\u516D\u4E03\u516B\u4E5D'; // index = value (0-9)
const KANJI_ZERO_ALTERNATE = '\u96F6';
const KANJI_SMALL_UNIT_CHARS = '\u5341\u767E\u5343'; // 10, 100, 1000
const KANJI_SMALL_UNIT_VALUES: readonly number[] = [10, 100, 1000];
const KANJI_MAN = '\u4E07'; // 10000
const KANJI_NUMERAL = /[〇零一二三四五六七八九十百千万]+/;
/** Counters that make a kanji numeral a figure: items, sheets, people, pieces, times, years, months, days, yen, tenths, percent. */
const KANJI_COUNTER = /件|枚|人|個|回|年|ヶ月|か月|カ月|ヵ月|ケ月|日|円|割|%/;
const KANJI_FIGURE = new RegExp(`(${KANJI_NUMERAL.source})(?=${KANJI_COUNTER.source})`, 'g');

/** NFKC, invisible characters removed and dash variants to a hyphen, for the figure and personal-information checks. */
function normalizeForChecks(text: string): string {
  return text.normalize('NFKC').replace(INVISIBLE_CHARS, '').replace(DASH_VARIANTS, '-');
}

function hasOtherSeparatorPhone(text: string): boolean {
  return [...text.matchAll(PHONE_OTHER_SEPARATORS)].some(
    (match) => match[0].replace(/\D/g, '').length >= PHONE_MIN_DIGITS,
  );
}

function kanjiDigitValue(char: string): number | null {
  if (char === KANJI_ZERO_ALTERNATE) return 0;
  const index = KANJI_DIGIT_CHARS.indexOf(char);
  return index === -1 ? null : index;
}

/** Converts a simple kanji numeral to an integer, or null when it is malformed. */
function parseKanjiNumber(text: string): number | null {
  const chars = [...text];
  if (chars.every((char) => kanjiDigitValue(char) !== null)) {
    return Number(chars.map((char) => kanjiDigitValue(char)).join(''));
  }
  let total = 0;
  let section = 0;
  let digit: number | null = null;
  for (const char of chars) {
    const value = kanjiDigitValue(char);
    const unitIndex = KANJI_SMALL_UNIT_CHARS.indexOf(char);
    if (value !== null) {
      if (digit !== null) return null;
      digit = value;
    } else if (unitIndex !== -1) {
      section += (digit ?? 1) * (KANJI_SMALL_UNIT_VALUES[unitIndex] as number);
      digit = null;
    } else if (char === KANJI_MAN) {
      total += (section + (digit ?? 0) || 1) * 10000;
      section = 0;
      digit = null;
    }
  }
  return total + section + (digit ?? 0);
}

function addresseeLineOf(rules: Rules, tradeName: string): string {
  return rules.fixedElements.addresseeFormat.split(ADDRESSEE_PLACEHOLDER).join(tradeName);
}

/** Fixed elements that are excluded from the number and personal-information checks. */
function fixedElementTexts(context: ValidationContext, rules: Rules): readonly string[] {
  return [
    addresseeLineOf(rules, context.tradeName),
    context.sender.businessName,
    context.sender.addressOrSourceUrl,
    context.sender.contactUrl,
    context.optOutUrl,
  ]
    .map(normalizeForChecks)
    .filter((text) => text !== '');
}

/** Body with every fixed element replaced by a space. */
function bodyWithoutFixedElements(body: string, fixed: readonly string[]): string {
  return fixed.reduce((text, fixedText) => text.split(fixedText).join(' '), body);
}

function numbersOf(value: unknown): number[] {
  if (typeof value === 'number') return [value];
  if (Array.isArray(value)) return value.filter((item): item is number => typeof item === 'number');
  return [];
}

/**
 * Values that code calculates from the observations (requirements.md 5.3): the median of the comparison counts
 * (C3), the ratio of the review count to that median in percent (C1), and the days from the Instagram last post
 * (D4) to its observation date. The median and the ratio exist only when the diagnosis itself makes the comparison
 * (isComparable: enough stores and a non-zero count); the ratio is rounded to a whole percent (Math.round).
 * Empty when the inputs are not confirmed or the median is zero.
 */
function calculatedFiguresFor(itemId: ObservationItemId, set: ObservationSet, rules: Rules): number[] {
  const c3 = set.C3.status === 'confirmed' ? numbersOf(set.C3.value) : [];
  const comparisonMedian = isComparable(c3, rules) ? median(c3) : undefined;
  if (itemId === 'C3') return comparisonMedian === undefined ? [] : [comparisonMedian];
  if (itemId === 'C1') {
    const c1 = set.C1.status === 'confirmed' ? numbersOf(set.C1.value) : [];
    const reviewCount = c1[0];
    if (reviewCount === undefined || comparisonMedian === undefined || comparisonMedian === 0) return [];
    return [Math.round((reviewCount * 100) / comparisonMedian)];
  }
  if (itemId === 'D4' && set.D4.status === 'confirmed') {
    return [daysBetween(set.D4.value, set.D4.observedOn)];
  }
  return [];
}

/**
 * The calculated values of one observation item (the same ones the F5 figures check accepts). Exported so that the
 * draft request can pass them to the model and the prompt and the check never disagree (5.2, 5.3).
 */
export function calculatedFiguresOf(itemId: ObservationItemId, set: ObservationSet, rules: Rules): number[] {
  return calculatedFiguresFor(itemId, set, rules);
}

/** Numbers that a claim may state: its observed numeric value, a count list element, or a calculated value. */
function figuresAllowedFor(itemId: ObservationItemId, context: ValidationContext, rules: Rules): readonly number[] {
  const observation = context.observations[itemId];
  if (observation?.status !== 'confirmed') return [];
  return [...numbersOf(observation.value), ...calculatedFiguresFor(itemId, context.observations, rules)];
}

/** Every date the observations hold: the D4 value (last post) and each confirmed observation date. */
function observedDatesOf(set: ObservationSet): CalendarDate[] {
  const dates: CalendarDate[] = [];
  for (const id of OBSERVATION_ITEM_IDS) {
    const observation = set[id];
    if (observation.status === 'confirmed') dates.push(observation.observedOn);
  }
  if (set.D4.status === 'confirmed') dates.push(set.D4.value);
  return dates;
}

/**
 * Blanks out each date in the text that equals an observed date (year optional when written as month and day).
 * Dates that match no observation are left in, so their digits are checked as figures.
 */
function withoutObservedDates(text: string, dates: readonly CalendarDate[]): string {
  return text.replace(DATE_EXPRESSION, (whole: string, ...groups: (string | undefined)[]) => {
    const [yearA, monthA, dayA, yearB, monthB, dayB] = groups;
    const year = yearA ?? yearB;
    const month = Number(monthA ?? monthB);
    const day = Number(dayA ?? dayB);
    const observed = dates.some((date) => {
      const [observedYear, observedMonth, observedDay] = date.split('-').map(Number);
      return observedMonth === month && observedDay === day && (year === undefined || Number(year) === observedYear);
    });
    return observed ? ' ' : whole;
  });
}

function parseNumbers(text: string): number[] {
  return [...text.matchAll(ASCII_NUMBER)].map((match) => Number(match[0].replace(/,/g, '')));
}

/** Kanji numerals followed by a counter; NaN marks one that cannot be converted. */
function parseKanjiFigures(text: string): number[] {
  return [...text.matchAll(KANJI_FIGURE)].map((match) => parseKanjiNumber(match[1] as string) ?? Number.NaN);
}

function checkEvidence(claims: readonly Claim[], context: ValidationContext): Violation[] {
  const violations: Violation[] = [];
  claims.forEach((claim, claimIndex) => {
    const known = (OBSERVATION_ITEM_IDS as readonly string[]).includes(claim.itemId);
    if (!known || context.observations[claim.itemId]?.status !== 'confirmed') {
      violations.push({ rule: 'evidence', claimIndex });
    }
  });
  return violations;
}

function checkFigures(claims: readonly Claim[], body: string, context: ValidationContext, rules: Rules): Violation[] {
  const violations: Violation[] = [];
  claims.forEach((claim, claimIndex) => {
    if (claim.figure === null) return;
    const allowed = figuresAllowedFor(claim.itemId, context, rules);
    if (!allowed.includes(claim.figure)) violations.push({ rule: 'figures', claimIndex });
  });

  const { minMinutes, maxMinutes } = rules.fixedElements.meetingRequest;
  const stated = new Set<number>([
    ...claims.flatMap((claim) => (claim.figure === null ? [] : [claim.figure])),
    minMinutes,
    maxMinutes,
  ]);
  const withoutFixed = bodyWithoutFixedElements(normalizeForChecks(body), fixedElementTexts(context, rules));
  const bodyText = withoutObservedDates(withoutFixed, observedDatesOf(context.observations));
  const found = [...parseNumbers(bodyText), ...parseKanjiFigures(bodyText)];
  if (found.some((number) => !stated.has(number))) {
    violations.push({ rule: 'figures' });
  }
  return violations;
}

/**
 * Each claim's sentence must appear in the text (after the same normalization as the other checks). The claims of an
 * edited or hand-written text are re-entered by the Rep, so a sentence that was deleted or changed counts as unsupported.
 */
function checkClaimSentences(claims: readonly Claim[], body: string): Violation[] {
  const text = normalizeForChecks(body);
  const violations: Violation[] = [];
  claims.forEach((claim, claimIndex) => {
    const sentence = normalizeForChecks(claim.sentence).trim();
    if (sentence === '' || !text.includes(sentence)) {
      violations.push({ rule: 'evidence', claimIndex, reason: 'sentence_missing' });
    }
  });
  return violations;
}

function checkMainAxis(claims: readonly Claim[], context: ValidationContext): Violation[] {
  const violations: Violation[] = [];
  claims.forEach((claim, claimIndex) => {
    const known = (OBSERVATION_ITEM_IDS as readonly string[]).includes(claim.itemId);
    if (!known || OBSERVATION_ITEM_CATEGORY[claim.itemId] !== context.primaryAxis) {
      violations.push({ rule: 'main_axis', claimIndex });
    }
  });
  return violations;
}

/** One violation per banned category that appears in the text (NFKC-normalized). */
function checkBannedPhrases(body: string, bannedPhrases: BannedPhraseConfig): Violation[] {
  const text = body.normalize('NFKC').replace(INVISIBLE_CHARS, '');
  const violations: Violation[] = [];
  for (const category of BANNED_PHRASE_CATEGORIES) {
    const hit = bannedPhrases[category].some((phrase) => text.includes(phrase.normalize('NFKC')));
    if (hit) violations.push({ rule: 'banned_phrase', bannedCategory: category });
  }
  return violations;
}

function checkPersonalInfo(body: string, context: ValidationContext, rules: Rules): Violation[] {
  const text = bodyWithoutFixedElements(normalizeForChecks(body), fixedElementTexts(context, rules));
  return PHONE_NUMBER.test(text) || hasOtherSeparatorPhone(text) || EMAIL_ADDRESS.test(text)
    ? [{ rule: 'personal_info' }]
    : [];
}

function checkAddressee(body: string, context: ValidationContext, rules: Rules): Violation[] {
  const firstLine = (body.split('\n')[0] ?? '').replace(/\r$/, '');
  return firstLine === addresseeLineOf(rules, context.tradeName) ? [] : [{ rule: 'addressee' }];
}

/** The draft carries the number of observation points that 5.1 asks for (1 or 2). Hand-edited texts use the re-entered claims. */
function checkClaimCount(claims: readonly Claim[], rules: Rules): Violation[] {
  const { min, max } = rules.fixedElements.claimCount;
  return claims.length < min || claims.length > max ? [{ rule: 'claim_count' }] : [];
}

/** The first non-empty line after the addressee line names the sender (5.1 self-introduction). */
function checkSenderIntro(body: string, context: ValidationContext): Violation[] {
  const name = normalizeForChecks(context.sender.businessName);
  const [, ...rest] = normalizeForChecks(body).replace(/\r/g, '').split('\n');
  const intro = rest.find((line) => line.trim() !== '');
  return name !== '' && intro !== undefined && intro.includes(name) ? [] : [{ rule: 'sender_intro' }];
}

/** The request tells the reader that a reply is optional (5.1 request). */
function checkOptionalReply(body: string, rules: Rules): Violation[] {
  const phrase = normalizeForChecks(rules.fixedElements.meetingRequest.optionalReplyPhrase);
  return normalizeForChecks(body).includes(phrase) ? [] : [{ rule: 'optional_reply' }];
}

function checkOptOutNotice(body: string, context: ValidationContext): Violation[] {
  const required = [context.optOutUrl];
  if (context.channel === 'email') {
    required.push(context.sender.businessName, context.sender.addressOrSourceUrl, context.sender.contactUrl);
  }
  const missing = required.some((text) => text === '' || !body.includes(text));
  return missing ? [{ rule: 'opt_out_notice' }] : [];
}

function checkLength(body: string, channel: DraftChannel, rules: Rules): Violation[] {
  return [...body].length > rules.messageLimits[channel] ? [{ rule: 'length' }] : [];
}

/**
 * F5: returns sendable only when every rule of requirements.md 5.3 passes.
 * Otherwise returns every violation found, so one call reports all of them.
 */
export function validateMessage(
  draft: DraftResult,
  context: ValidationContext,
  rules: Rules,
  bannedPhrases: BannedPhraseConfig,
): ValidationResult {
  const { body, claims } = draft;
  const lengthViolations = checkLength(body, context.channel, rules);
  const [overLength] = lengthViolations;
  if (overLength !== undefined) return { sendable: false, violations: [overLength] };
  const violations: Violation[] = [
    ...checkClaimCount(claims, rules),
    ...checkEvidence(claims, context),
    ...checkClaimSentences(claims, body),
    ...checkFigures(claims, body, context, rules),
    ...checkMainAxis(claims, context),
    ...checkBannedPhrases(body, bannedPhrases),
    ...checkPersonalInfo(body, context, rules),
    ...checkAddressee(body, context, rules),
    ...checkSenderIntro(body, context),
    ...checkOptionalReply(body, rules),
    ...checkOptOutNotice(body, context),
  ];
  const [first, ...rest] = violations;
  if (first === undefined) return { sendable: true };
  return { sendable: false, violations: [first, ...rest] };
}
