// Typed loader for config/rules.json and config/banned-phrases.json.
// The caller passes the parsed JSON. Invalid or missing values throw ConfigError.
// No default values are substituted (CLAUDE.md: failures are explicit).
import {
  BANNED_PHRASE_CATEGORIES,
  DRAFT_CHANNELS,
  INDUSTRIES,
  SEVERITIES,
  type BannedPhraseCategory,
  type DraftChannel,
  type Industry,
  type Severity,
} from './types';

export type ConfigErrorCode = 'missing' | 'type' | 'range' | 'enum' | 'format' | 'unknown_key';

/** Thrown for a missing, unknown or invalid configuration value. `path` locates it. */
export class ConfigError extends Error {
  readonly code: ConfigErrorCode;
  readonly path: string;

  constructor(code: ConfigErrorCode, path: string) {
    super(`${code}@${path}`);
    this.name = 'ConfigError';
    this.code = code;
    this.path = path;
  }
}

export interface Rules {
  readonly timezone: 'Asia/Tokyo';
  readonly severity: {
    readonly discovery: {
      readonly minimumConfirmedItems: number;
      readonly minimumPhotoCount: number;
      readonly staleInstagramDays: number;
    };
    readonly selection: {
      readonly reviewRatioHighBelowPercent: number;
      readonly reviewRatioMediumBelowPercent: number;
      readonly ownerReplyMaxCount: number;
      readonly comparisonMinimumCount: number;
    };
    readonly action: {
      readonly bookingMissingSeverity: Readonly<Record<Industry, Severity>>;
    };
  };
  readonly diagnosis: { readonly validityDays: number };
  readonly followUp: { readonly firstMinDays: number; readonly secondMinDays: number };
  readonly dormant: { readonly noReplyDays: number; readonly reengageAfterDays: number };
  readonly duplicateLockDays: number;
  readonly reply: { readonly stopProbabilityThreshold: number; readonly confidenceThreshold: number };
  readonly messageLimits: Readonly<Record<DraftChannel, number>>;
  readonly fixedElements: {
    readonly addresseeFormat: string;
    readonly meetingRequest: {
      readonly minMinutes: number;
      readonly maxMinutes: number;
      /** Phrase that tells the reader a reply is optional (5.1 request). */
      readonly optionalReplyPhrase: string;
    };
    /** Number of observation claims a message must carry (5.1 observation points). */
    readonly claimCount: { readonly min: number; readonly max: number };
  };
  readonly optOut: { readonly tokenMinBytes: number };
  readonly ai: { readonly jevTimeoutMs: number };
  readonly weeklyReport: {
    readonly summaryMinSentences: number;
    readonly summaryMaxSentences: number;
    /** Longest summary text accepted when a report is confirmed. */
    readonly narrativeMaxChars: number;
  };
  /** Daily Cron job paging: leads read per page and pages allowed per job (11.1). */
  readonly cron: { readonly batchSize: number; readonly maxBatchesPerJob: number };
}

export type BannedPhraseConfig = Readonly<Record<BannedPhraseCategory, readonly string[]>>;

const ROOT = '$';
const ADDRESSEE_PLACEHOLDER = '{tradeName}';
const MAX_DAYS = 3650;

function childPath(parent: string, key: string | number): string {
  return parent === ROOT ? String(key) : `${parent}.${key}`;
}

/** Reads one JSON object with a closed key set. Unknown keys and missing keys are errors. */
class Section {
  private readonly record: Record<string, unknown>;
  readonly path: string;

  private constructor(record: Record<string, unknown>, path: string) {
    this.record = record;
    this.path = path;
  }

  static of(value: unknown, path: string, allowedKeys: readonly string[]): Section {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new ConfigError('type', path);
    }
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!allowedKeys.includes(key)) throw new ConfigError('unknown_key', childPath(path, key));
    }
    return new Section(record, path);
  }

  pathOf(key: string): string {
    return childPath(this.path, key);
  }

  private raw(key: string): unknown {
    if (!Object.prototype.hasOwnProperty.call(this.record, key)) {
      throw new ConfigError('missing', this.pathOf(key));
    }
    return this.record[key];
  }

  section(key: string, allowedKeys: readonly string[]): Section {
    return Section.of(this.raw(key), this.pathOf(key), allowedKeys);
  }

  integer(key: string, min: number, max: number): number {
    const value = this.raw(key);
    const path = this.pathOf(key);
    if (typeof value !== 'number') throw new ConfigError('type', path);
    if (!Number.isInteger(value) || value < min || value > max) throw new ConfigError('range', path);
    return value;
  }

  decimal(key: string, min: number, max: number): number {
    const value = this.raw(key);
    const path = this.pathOf(key);
    if (typeof value !== 'number') throw new ConfigError('type', path);
    if (!Number.isFinite(value) || value < min || value > max) throw new ConfigError('range', path);
    return value;
  }

  text(key: string): string {
    const value = this.raw(key);
    const path = this.pathOf(key);
    if (typeof value !== 'string') throw new ConfigError('type', path);
    if (value.trim() === '') throw new ConfigError('range', path);
    return value;
  }

  oneOf<T extends string>(key: string, allowed: readonly T[]): T {
    const value = this.raw(key);
    const path = this.pathOf(key);
    if (typeof value !== 'string') throw new ConfigError('type', path);
    if (!(allowed as readonly string[]).includes(value)) throw new ConfigError('enum', path);
    return value as T;
  }

  phrases(key: string): readonly string[] {
    const value = this.raw(key);
    const path = this.pathOf(key);
    if (!Array.isArray(value)) throw new ConfigError('type', path);
    if (value.length === 0) throw new ConfigError('range', path);
    return value.map((item, index) => {
      const itemPath = childPath(path, index);
      if (typeof item !== 'string') throw new ConfigError('type', itemPath);
      if (item.trim() === '') throw new ConfigError('range', itemPath);
      return item;
    });
  }
}

/** Loads and validates config/rules.json. Throws ConfigError for any invalid or missing value. */
export function loadRules(raw: unknown): Rules {
  const root = Section.of(raw, ROOT, [
    'timezone',
    'severity',
    'diagnosis',
    'followUp',
    'dormant',
    'duplicateLockDays',
    'reply',
    'messageLimits',
    'fixedElements',
    'optOut',
    'ai',
    'weeklyReport',
    'cron',
  ]);

  const timezone = root.oneOf('timezone', ['Asia/Tokyo'] as const);

  const severity = root.section('severity', ['discovery', 'selection', 'action']);

  const discovery = severity.section('discovery', ['minimumConfirmedItems', 'minimumPhotoCount', 'staleInstagramDays']);
  const discoveryRule = {
    minimumConfirmedItems: discovery.integer('minimumConfirmedItems', 1, 3),
    minimumPhotoCount: discovery.integer('minimumPhotoCount', 1, 1000),
    staleInstagramDays: discovery.integer('staleInstagramDays', 1, MAX_DAYS),
  };

  const selection = severity.section('selection', [
    'reviewRatioHighBelowPercent',
    'reviewRatioMediumBelowPercent',
    'ownerReplyMaxCount',
    'comparisonMinimumCount',
  ]);
  const highBelow = selection.integer('reviewRatioHighBelowPercent', 1, 100);
  const mediumBelow = selection.integer('reviewRatioMediumBelowPercent', 1, 100);
  if (highBelow >= mediumBelow) {
    throw new ConfigError('range', selection.pathOf('reviewRatioHighBelowPercent'));
  }
  const selectionRule = {
    reviewRatioHighBelowPercent: highBelow,
    reviewRatioMediumBelowPercent: mediumBelow,
    ownerReplyMaxCount: selection.integer('ownerReplyMaxCount', 0, 10),
    comparisonMinimumCount: selection.integer('comparisonMinimumCount', 2, 100),
  };

  const action = severity.section('action', ['bookingMissingSeverity']);
  const booking = action.section('bookingMissingSeverity', INDUSTRIES);
  const bookingMissingSeverity = {} as Record<Industry, Severity>;
  for (const industry of INDUSTRIES) {
    bookingMissingSeverity[industry] = booking.oneOf(industry, SEVERITIES);
  }

  const diagnosis = root.section('diagnosis', ['validityDays']);
  const followUp = root.section('followUp', ['firstMinDays', 'secondMinDays']);
  const dormant = root.section('dormant', ['noReplyDays', 'reengageAfterDays']);
  const reply = root.section('reply', ['stopProbabilityThreshold', 'confidenceThreshold']);
  const limits = root.section('messageLimits', DRAFT_CHANNELS);
  const fixed = root.section('fixedElements', ['addresseeFormat', 'meetingRequest', 'claimCount']);
  const meeting = fixed.section('meetingRequest', ['minMinutes', 'maxMinutes', 'optionalReplyPhrase']);
  const claimCountSection = fixed.section('claimCount', ['min', 'max']);
  const optOut = root.section('optOut', ['tokenMinBytes']);
  const ai = root.section('ai', ['jevTimeoutMs']);
  const weekly = root.section('weeklyReport', ['summaryMinSentences', 'summaryMaxSentences', 'narrativeMaxChars']);
  const cron = root.section('cron', ['batchSize', 'maxBatchesPerJob']);
  const summaryMinSentences = weekly.integer('summaryMinSentences', 1, 100);
  const summaryMaxSentences = weekly.integer('summaryMaxSentences', 1, 100);
  if (summaryMinSentences > summaryMaxSentences) {
    throw new ConfigError('range', weekly.pathOf('summaryMaxSentences'));
  }

  const addresseeFormat = fixed.text('addresseeFormat');
  if (addresseeFormat.split(ADDRESSEE_PLACEHOLDER).length !== 2) {
    throw new ConfigError('format', fixed.pathOf('addresseeFormat'));
  }

  const minMinutes = meeting.integer('minMinutes', 1, 240);
  const maxMinutes = meeting.integer('maxMinutes', 1, 240);
  if (minMinutes > maxMinutes) throw new ConfigError('range', meeting.pathOf('maxMinutes'));
  const optionalReplyPhrase = meeting.text('optionalReplyPhrase');
  const claimMin = claimCountSection.integer('min', 0, 10);
  const claimMax = claimCountSection.integer('max', 1, 10);
  if (claimMin > claimMax) throw new ConfigError('range', claimCountSection.pathOf('max'));

  const messageLimits = {} as Record<DraftChannel, number>;
  for (const channel of DRAFT_CHANNELS) {
    messageLimits[channel] = limits.integer(channel, 1, 100000);
  }

  return {
    timezone,
    severity: {
      discovery: discoveryRule,
      selection: selectionRule,
      action: { bookingMissingSeverity },
    },
    diagnosis: { validityDays: diagnosis.integer('validityDays', 1, MAX_DAYS) },
    followUp: {
      firstMinDays: followUp.integer('firstMinDays', 1, MAX_DAYS),
      secondMinDays: followUp.integer('secondMinDays', 1, MAX_DAYS),
    },
    dormant: {
      noReplyDays: dormant.integer('noReplyDays', 1, MAX_DAYS),
      reengageAfterDays: dormant.integer('reengageAfterDays', 1, MAX_DAYS),
    },
    duplicateLockDays: root.integer('duplicateLockDays', 1, MAX_DAYS),
    reply: {
      stopProbabilityThreshold: reply.decimal('stopProbabilityThreshold', 0, 1),
      confidenceThreshold: reply.decimal('confidenceThreshold', 0, 1),
    },
    messageLimits,
    fixedElements: {
      addresseeFormat,
      meetingRequest: { minMinutes, maxMinutes, optionalReplyPhrase },
      claimCount: { min: claimMin, max: claimMax },
    },
    optOut: { tokenMinBytes: optOut.integer('tokenMinBytes', 16, 1024) },
    ai: { jevTimeoutMs: ai.integer('jevTimeoutMs', 1000, 120000) },
    weeklyReport: { summaryMinSentences, summaryMaxSentences, narrativeMaxChars: weekly.integer('narrativeMaxChars', 1, 100000) },
    cron: {
      batchSize: cron.integer('batchSize', 1, 1000),
      maxBatchesPerJob: cron.integer('maxBatchesPerJob', 1, 1000),
    },
  };
}

/** Loads and validates config/banned-phrases.json. Every category must be present. */
export function loadBannedPhrases(raw: unknown): BannedPhraseConfig {
  const root = Section.of(raw, ROOT, BANNED_PHRASE_CATEGORIES);
  const result = {} as Record<BannedPhraseCategory, readonly string[]>;
  for (const category of BANNED_PHRASE_CATEGORIES) {
    result[category] = root.phrases(category);
  }
  return result;
}
