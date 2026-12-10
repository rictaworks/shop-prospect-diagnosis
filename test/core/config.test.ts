import { describe, expect, it } from 'vitest';
import rawBannedPhrases from '../../config/banned-phrases.json';
import rawRules from '../../config/rules.json';
import { ConfigError, loadBannedPhrases, loadRules } from '../../src/core/config';

function clone<T>(value: T): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function withPath(source: Record<string, unknown>, path: readonly string[], value: unknown): Record<string, unknown> {
  const copy = clone(source);
  let node: Record<string, unknown> = copy;
  for (const key of path.slice(0, -1)) {
    node = node[key] as Record<string, unknown>;
  }
  const last = path[path.length - 1];
  if (last === undefined) throw new Error('empty path');
  node[last] = value;
  return copy;
}

function withoutPath(source: Record<string, unknown>, path: readonly string[]): Record<string, unknown> {
  const copy = clone(source);
  let node: Record<string, unknown> = copy;
  for (const key of path.slice(0, -1)) {
    node = node[key] as Record<string, unknown>;
  }
  const last = path[path.length - 1];
  if (last === undefined) throw new Error('empty path');
  delete node[last];
  return copy;
}

function expectConfigError(fn: () => unknown, code: string, path: string): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as ConfigError).code).toBe(code);
    expect((error as ConfigError).path).toBe(path);
    return;
  }
  throw new Error(`expected ConfigError ${code} at ${path}`);
}

describe('loadRules with the shipped config/rules.json', () => {
  it('loads the thresholds of 4.3', () => {
    const rules = loadRules(rawRules);
    expect(rules.severity.discovery).toEqual({
      minimumConfirmedItems: 2,
      minimumPhotoCount: 10,
      staleInstagramDays: 90,
    });
    expect(rules.severity.selection).toEqual({
      reviewRatioHighBelowPercent: 50,
      reviewRatioMediumBelowPercent: 80,
      ownerReplyMaxCount: 2,
      comparisonMinimumCount: 2,
    });
    expect(rules.severity.action.bookingMissingSeverity).toEqual({
      hair_salon: 'high',
      esthetic_salon: 'high',
      restaurant: 'medium',
    });
  });

  it('loads the diagnosis validity, follow-up intervals, dormancy and duplicate lock (4.5, 6.2)', () => {
    const rules = loadRules(rawRules);
    expect(rules.timezone).toBe('Asia/Tokyo');
    expect(rules.diagnosis.validityDays).toBe(30);
    expect(rules.followUp).toEqual({ firstMinDays: 7, secondMinDays: 14 });
    expect(rules.dormant).toEqual({ noReplyDays: 14, reengageAfterDays: 90 });
    expect(rules.duplicateLockDays).toBe(30);
  });

  it('loads the reply thresholds of 7 and the fixed text elements of 5', () => {
    const rules = loadRules(rawRules);
    expect(rules.reply).toEqual({ stopProbabilityThreshold: 0.3, confidenceThreshold: 0.7 });
    expect(rules.messageLimits).toEqual({
      email: expect.any(Number),
      contact_form: expect.any(Number),
      instagram_dm: expect.any(Number),
    });
    expect(rules.fixedElements.addresseeFormat).toContain('{tradeName}');
    expect(rules.fixedElements.meetingRequest).toEqual({
      minMinutes: 15,
      maxMinutes: 30,
      optionalReplyPhrase: '返信は任意',
    });
    expect(rules.fixedElements.claimCount).toEqual({ min: 1, max: 2 });
    expect(rules.optOut.tokenMinBytes).toBe(16);
  });

  it('loads the weekly report sentence limits of 9', () => {
    expect(loadRules(rawRules).weeklyReport).toEqual({ summaryMinSentences: 3, summaryMaxSentences: 5, narrativeMaxChars: 1000 });
  });
});

describe('loadRules cron section (6.2, 11.1)', () => {
  it('loads the daily job batch size and the batches-per-job limit', () => {
    expect(loadRules(rawRules).cron).toEqual({ batchSize: 100, maxBatchesPerJob: 50 });
  });

  it('rejects a missing, unknown or out-of-range cron value without defaults', () => {
    expectConfigError(() => loadRules(withoutPath(rawRules, ['cron'])), 'missing', 'cron');
    expectConfigError(() => loadRules(withoutPath(rawRules, ['cron', 'batchSize'])), 'missing', 'cron.batchSize');
    expectConfigError(() => loadRules(withPath(rawRules, ['cron', 'batchSize'], 0)), 'range', 'cron.batchSize');
    expectConfigError(() => loadRules(withPath(rawRules, ['cron', 'batchSize'], '100')), 'type', 'cron.batchSize');
    expectConfigError(
      () => loadRules(withPath(rawRules, ['cron', 'maxBatchesPerJob'], 1.5)),
      'range',
      'cron.maxBatchesPerJob',
    );
    expectConfigError(() => loadRules(withPath(rawRules, ['cron', 'extra'], 1)), 'unknown_key', 'cron.extra');
  });
});

describe('loadRules rejects invalid or missing configuration', () => {
  it('does not substitute defaults for an empty object or null', () => {
    expectConfigError(() => loadRules({}), 'missing', 'timezone');
    expectConfigError(() => loadRules(null), 'type', '$');
  });

  it('reports a missing section by its path', () => {
    expectConfigError(
      () => loadRules(withoutPath(rawRules, ['severity', 'discovery'])),
      'missing',
      'severity.discovery',
    );
  });

  it('reports a missing threshold by its path', () => {
    expectConfigError(
      () => loadRules(withoutPath(rawRules, ['followUp', 'secondMinDays'])),
      'missing',
      'followUp.secondMinDays',
    );
  });

  it('requires the weekly report limits without a default and keeps min within max', () => {
    expectConfigError(() => loadRules(withoutPath(rawRules, ['weeklyReport'])), 'missing', 'weeklyReport');
    expectConfigError(
      () => loadRules(withoutPath(rawRules, ['weeklyReport', 'summaryMaxSentences'])),
      'missing',
      'weeklyReport.summaryMaxSentences',
    );
    expectConfigError(
      () => loadRules(withPath(rawRules, ['weeklyReport', 'summaryMinSentences'], 6)),
      'range',
      'weeklyReport.summaryMaxSentences',
    );
  });

  it('requires the stored summary length cap without a default', () => {
    expectConfigError(
      () => loadRules(withoutPath(rawRules, ['weeklyReport', 'narrativeMaxChars'])),
      'missing',
      'weeklyReport.narrativeMaxChars',
    );
  });

  it('loads the Jev call timeout of 20000 ms from config', () => {
    expect(loadRules(rawRules).ai).toEqual({ jevTimeoutMs: 20000 });
  });

  it('requires the AI timeout without a default and bounds it', () => {
    expectConfigError(() => loadRules(withoutPath(rawRules, ['ai'])), 'missing', 'ai');
    expectConfigError(() => loadRules(withoutPath(rawRules, ['ai', 'jevTimeoutMs'])), 'missing', 'ai.jevTimeoutMs');
    expectConfigError(() => loadRules(withPath(rawRules, ['ai', 'jevTimeoutMs'], 0)), 'range', 'ai.jevTimeoutMs');
    expectConfigError(() => loadRules(withPath(rawRules, ['ai', 'jevTimeoutMs'], 'x')), 'type', 'ai.jevTimeoutMs');
  });

  it('rejects unknown keys so that a typo cannot be ignored', () => {
    expectConfigError(
      () => loadRules(withPath(rawRules, ['diagnosis', 'validityDay'], 30)),
      'unknown_key',
      'diagnosis.validityDay',
    );
  });

  it('rejects a value of the wrong type', () => {
    expectConfigError(
      () => loadRules(withPath(rawRules, ['diagnosis', 'validityDays'], '30')),
      'type',
      'diagnosis.validityDays',
    );
  });

  it('rejects non-integer and non-positive day counts', () => {
    expectConfigError(
      () => loadRules(withPath(rawRules, ['diagnosis', 'validityDays'], 30.5)),
      'range',
      'diagnosis.validityDays',
    );
    expectConfigError(
      () => loadRules(withPath(rawRules, ['diagnosis', 'validityDays'], 0)),
      'range',
      'diagnosis.validityDays',
    );
  });

  it('rejects a confidence threshold outside 0 to 1', () => {
    expectConfigError(
      () => loadRules(withPath(rawRules, ['reply', 'confidenceThreshold'], 1.5)),
      'range',
      'reply.confidenceThreshold',
    );
  });

  it('rejects review ratio thresholds that are not ordered high below medium', () => {
    expectConfigError(
      () => loadRules(withPath(rawRules, ['severity', 'selection', 'reviewRatioHighBelowPercent'], 80)),
      'range',
      'severity.selection.reviewRatioHighBelowPercent',
    );
  });

  it('requires a severity for every industry and only known severities', () => {
    expectConfigError(
      () => loadRules(withoutPath(rawRules, ['severity', 'action', 'bookingMissingSeverity', 'restaurant'])),
      'missing',
      'severity.action.bookingMissingSeverity.restaurant',
    );
    expectConfigError(
      () => loadRules(withPath(rawRules, ['severity', 'action', 'bookingMissingSeverity', 'restaurant'], 'extreme')),
      'enum',
      'severity.action.bookingMissingSeverity.restaurant',
    );
  });

  it('rejects an addressee format without the store name placeholder', () => {
    expectConfigError(
      () => loadRules(withPath(rawRules, ['fixedElements', 'addresseeFormat'], 'ご担当者様')),
      'format',
      'fixedElements.addresseeFormat',
    );
  });

  it('rejects a timezone other than Asia/Tokyo', () => {
    expectConfigError(() => loadRules(withPath(rawRules, ['timezone'], 'UTC')), 'enum', 'timezone');
  });

  it('rejects a non-positive character limit for a channel', () => {
    expectConfigError(
      () => loadRules(withPath(rawRules, ['messageLimits', 'email'], 0)),
      'range',
      'messageLimits.email',
    );
  });
});

describe('loadBannedPhrases with the shipped config/banned-phrases.json', () => {
  it('loads the four default categories of 5.3', () => {
    const phrases = loadBannedPhrases(rawBannedPhrases);
    expect(Object.keys(phrases).sort()).toEqual([
      'fear_appeal',
      'guarantee',
      'rating_reference',
      'review_manipulation',
    ]);
    expect(phrases.guarantee).toContain('必ず');
    expect(phrases.fear_appeal).toContain('このままでは');
    for (const list of Object.values(phrases)) {
      expect(list.length).toBeGreaterThan(0);
    }
  });

  it('rejects a missing category', () => {
    expectConfigError(
      () => loadBannedPhrases(withoutPath(rawBannedPhrases, ['fear_appeal'])),
      'missing',
      'fear_appeal',
    );
  });

  it('rejects an unknown category', () => {
    expectConfigError(() => loadBannedPhrases({ ...clone(rawBannedPhrases), other: ['x'] }), 'unknown_key', 'other');
  });

  it('rejects an empty or blank phrase', () => {
    expectConfigError(
      () => loadBannedPhrases(withPath(rawBannedPhrases, ['guarantee'], ['必ず', ''])),
      'range',
      'guarantee.1',
    );
    expectConfigError(
      () => loadBannedPhrases(withPath(rawBannedPhrases, ['guarantee'], ['  '])),
      'range',
      'guarantee.0',
    );
  });

  it('rejects a category that is not a list', () => {
    expectConfigError(() => loadBannedPhrases(withPath(rawBannedPhrases, ['guarantee'], '必ず')), 'type', 'guarantee');
  });
});
