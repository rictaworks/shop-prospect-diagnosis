import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../../src/app/i18n/en.json';
import { findHardcodedStrings, listFiles, scan } from './scanner';

const ROOT = resolve(__dirname, '../..');

describe('views use i18n keys only', () => {
  it('src/app/views has no hardcoded user-facing text', () => {
    expect(scan(ROOT, ['src/app/views'], ['.tsx'], findHardcodedStrings)).toEqual([]);
  });

  it('every key passed to t() in src exists in en.json', () => {
    const keys = new Set(Object.keys(en));
    const used: string[] = [];
    for (const file of listFiles(resolve(ROOT, 'src'), ['.ts', '.tsx'])) {
      const source = readFileSync(file, 'utf8');
      for (const m of source.matchAll(/\bt\(\s*'([^']+)'\s*\)/g)) used.push(m[1] ?? '');
    }
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((key) => !keys.has(key))).toEqual([]);
  });
});
