import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../../src/app/i18n/en.json';
import ja from '../../src/app/i18n/ja.json';
import { packFor, translatorFor } from '../../src/app/i18n/packs';

const ROOT = resolve(__dirname, '../..');

// Rows of the glossary table: | English | Japanese | Usage |. The header and the separator row are skipped.
function glossaryRows(): { english: string; japanese: string }[] {
  const text = readFileSync(resolve(ROOT, 'docs/i18n-glossary.md'), 'utf8');
  return text
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    )
    .filter((cells) => cells.length >= 2 && cells[0] !== 'English' && !/^-+$/.test(cells[0] ?? ''))
    .map((cells) => ({ english: cells[0] ?? '', japanese: cells[1] ?? '' }));
}

describe('Japanese language pack', () => {
  it('has exactly the keys of the English pack', () => {
    expect(Object.keys(ja).sort()).toEqual(Object.keys(en).sort());
  });

  it('has a non-empty string for every key', () => {
    for (const [key, value] of Object.entries(ja)) {
      expect(typeof value, key).toBe('string');
      expect(value.trim().length, key).toBeGreaterThan(0);
    }
  });

  it('contains no emoji (the interface uses Font Awesome icons)', () => {
    for (const [key, value] of Object.entries(ja)) {
      expect(/\p{Extended_Pictographic}/u.test(value), key).toBe(false);
    }
  });

  // A glossary term may be left out of a Japanese sentence when the subject is clear (for example "Store closed" is
  // written as 閉店 without 店舗), and an English verb ("stores") is not the noun. So this checks that each glossary
  // word is used in the pack at all; the per-sentence wording is checked by review.
  it('uses each glossary Japanese term somewhere in the pack', () => {
    const values = Object.values(ja).join('\n');
    for (const { english, japanese } of glossaryRows()) {
      expect(values, `${english} -> ${japanese}`).toContain(japanese);
    }
  });

  it('lists every term the translation depends on in the glossary', () => {
    const english = glossaryRows().map((row) => row.english);
    for (const term of [
      'Owner',
      'lead',
      'store',
      'Draft',
      'Meeting',
      'reply',
      'Stop contact',
      'workspace',
      'Candidate',
      'Observation',
      'Eligibility',
      'Diagnosis',
      'Weekly',
      'Gemini',
      'Jev',
    ]) {
      expect(english, term).toContain(term);
    }
  });

  it('is served by the language pack registry', () => {
    expect(() => packFor('ja')).not.toThrow();
    expect(translatorFor('ja')('nav.dashboard')).toBe(ja['nav.dashboard']);
  });
});
