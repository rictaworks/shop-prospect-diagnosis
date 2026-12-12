import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  findEmoji,
  findInlineStyleAttributes,
  findHardcodedStrings,
  findModuleMutableState,
  findNativeDialogs,
  scan,
  SOURCE_EXTENSIONS,
} from './scanner';

const ROOT = resolve(__dirname, '../..');
const SOURCE_DIRS = ['src'];
const TEXT_DIRS = ['src', 'config', 'SPEC', 'docs', 'migrations'];
const TEXT_EXTENSIONS = [...SOURCE_EXTENSIONS, '.json', '.md', '.sql', '.toml'];

describe('repository conventions', () => {
  it('src has no hardcoded user-facing strings (use config / i18n)', () => {
    expect(scan(ROOT, SOURCE_DIRS, SOURCE_EXTENSIONS, findHardcodedStrings)).toEqual([]);
  });

  it('src does not use native alert / confirm / prompt', () => {
    expect(scan(ROOT, SOURCE_DIRS, SOURCE_EXTENSIONS, findNativeDialogs)).toEqual([]);
  });

  it('src has no inline style attributes (CSP style-src is nonce-only)', () => {
    expect(scan(ROOT, SOURCE_DIRS, ['.tsx'], findInlineStyleAttributes)).toEqual([]);
  });

  it('src has no module-level mutable state', () => {
    expect(scan(ROOT, SOURCE_DIRS, SOURCE_EXTENSIONS, findModuleMutableState)).toEqual([]);
  });

  it('source, config and docs contain no emoji', () => {
    expect(scan(ROOT, TEXT_DIRS, TEXT_EXTENSIONS, findEmoji)).toEqual([]);
    const rootDocs = ['README.md', 'CLAUDE.md'].flatMap((name) =>
      findEmoji(name, readFileSync(resolve(ROOT, name), 'utf8')),
    );
    expect(rootDocs).toEqual([]);
  });

  // A fingerprint without a commit matches that line forever, so a different value put there would be hidden.
  it('.gitleaksignore accepts findings of specific past commits only', () => {
    const entries = readFileSync(resolve(ROOT, '.gitleaksignore'), 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#'));
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.filter((entry) => !/^[0-9a-f]{40}:[^:]+:[a-z0-9-]+:\d+$/.test(entry))).toEqual([]);
  });
});
