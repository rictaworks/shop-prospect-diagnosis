import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import adminEn from '../../src/admin/i18n/en.json';
import en from '../../src/app/i18n/en.json';
import { findHardcodedStrings, listFiles, scan } from './scanner';

const ROOT = resolve(__dirname, '../..');

describe('views use i18n keys only', () => {
  it('src/app/views has no hardcoded user-facing text', () => {
    expect(scan(ROOT, ['src/app/views'], ['.tsx'], findHardcodedStrings)).toEqual([]);
  });

  it('src/app/views has no style attributes (CSP forbids them; use classes in a nonce style block)', () => {
    const files = listFiles(resolve(ROOT, 'src/app/views'), ['.tsx']);
    const offenders = files.filter((file) => /\sstyle=\{?["']/.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('every key passed to t() in src/app exists in the app en.json', () => {
    const used = collectKeys('src/app');
    expect(used.length).toBeGreaterThan(0);
    expect(missingKeys(used, Object.keys(en))).toEqual([]);
  });

  it('every key passed to t() in src/admin exists in the admin en.json', () => {
    const used = collectKeys('src/admin');
    expect(used.length).toBeGreaterThan(0);
    expect(missingKeys(used, Object.keys(adminEn))).toEqual([]);
  });

  it('detects a t() key missing from a dictionary', () => {
    expect(missingKeys(['incidents.title', 'no.such.key'], Object.keys(adminEn))).toEqual(['no.such.key']);
  });
});

function collectKeys(dir: string): string[] {
  const used: string[] = [];
  for (const file of listFiles(resolve(ROOT, dir), ['.ts', '.tsx'])) {
    const source = readFileSync(file, 'utf8');
    for (const m of source.matchAll(/\bt\(\s*'([^']+)'\s*\)/g)) used.push(m[1] ?? '');
  }
  return used;
}

function missingKeys(used: string[], dictionary: string[]): string[] {
  const keys = new Set(dictionary);
  return used.filter((key) => !keys.has(key));
}
