import { describe, expect, it } from 'vitest';
import en from '../../src/app/i18n/en.json';
import { createTranslator } from '../../src/app/i18n';

describe('createTranslator', () => {
  const t = createTranslator(en);

  it('returns the English text for an existing key', () => {
    expect(t('nav.dashboard')).toBe('Dashboard');
  });

  it('throws for a missing key instead of falling back', () => {
    expect(() => t('nav.does-not-exist')).toThrow(/nav\.does-not-exist/);
  });

  it('throws for an empty message map key lookup', () => {
    const empty = createTranslator({});
    expect(() => empty('nav.dashboard')).toThrow(/nav\.dashboard/);
  });
});

describe('en.json', () => {
  it('is a flat map of non-empty strings', () => {
    for (const [key, value] of Object.entries(en)) {
      expect(typeof value, key).toBe('string');
      expect((value as string).trim().length, key).toBeGreaterThan(0);
    }
  });

  it('contains the sidebar labels from app-ui', () => {
    expect(Object.values(en)).toEqual(expect.arrayContaining(['Dashboard', 'Leads', 'Weekly report', 'Settings']));
  });
});
