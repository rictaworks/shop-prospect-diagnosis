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
});
