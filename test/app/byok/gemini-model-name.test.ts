import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import rawGemini from '../../../config/gemini.json';
import { GEMINI_MODEL_NAME_PATTERN } from '../../../src/app/byok/gemini-model-name';
import { BYOK_CLIENT_SCRIPT } from '../../../src/app/static/byok-client';

// The Gemini model-name rule is defined once in server code (src/app/byok/gemini-model-name.ts) as a regex literal.
describe('Gemini model-name rule (server constant)', () => {
  it('keeps the accepted language of the previous config pattern', () => {
    expect(GEMINI_MODEL_NAME_PATTERN.source).toBe('^gemini-[a-z0-9][a-z0-9.-]{0,59}$');
    expect(GEMINI_MODEL_NAME_PATTERN.flags).toBe('');
  });

  const CASES: ReadonlyArray<readonly [string, boolean]> = [
    ['gemini-2.5-flash', true],
    ['gemini-1.5-pro', true],
    ['gemini-a', true],
    [`gemini-${'a'.repeat(60)}`, true],
    ['Gemini-x', false],
    ['gemini-', false],
    ['gemini_x', false],
    ['gpt-4o', false],
    [`gemini-${'a'.repeat(61)}`, false],
    [' gemini-2.5-flash', false],
    ['', false],
  ];

  it.each(CASES)('model name %j expected accepted = %s', (name, accepted) => {
    expect(GEMINI_MODEL_NAME_PATTERN.test(name)).toBe(accepted);
  });
});

// The browser script interpolates the same constant, so the literal it runs is the server's rule, not a copy.
describe('browser copy of the rule (src/app/static/byok-client.ts)', () => {
  it('embeds the server constant as its modelPattern literal', () => {
    expect(BYOK_CLIENT_SCRIPT).toContain(`var modelPattern = ${GEMINI_MODEL_NAME_PATTERN};`);
  });

  it('no longer reads the pattern from a DOM attribute', () => {
    expect(BYOK_CLIENT_SCRIPT).not.toContain('data-model-pattern');
  });
});

describe('config/gemini.json', () => {
  it('no longer carries the model-name pattern', () => {
    expect(rawGemini).not.toHaveProperty('modelNamePattern');
  });
});

// Guard for release gate finding D-2: no RegExp is built at run time from a config or DOM value. Every src/ file is
// scanned. The only exceptions are the files in the allowlist below, whose RegExp is built from code constants only.
const SRC = new URL('../../../src/', import.meta.url);
const ALLOWED_REGEXP_FILES: ReadonlySet<string> = new Set(['core/validate.ts']);

function listSourceFiles(dir: URL): URL[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return listSourceFiles(new URL(`${entry.name}/`, dir));
    return /\.tsx?$/.test(entry.name) ? [new URL(entry.name, dir)] : [];
  });
}

function relativeToSrc(url: URL): string {
  return decodeURIComponent(url.pathname.slice(SRC.pathname.length));
}

describe('no run-time RegExp in src/ outside the reviewed allowlist (release gate D-2)', () => {
  const files = listSourceFiles(SRC);

  it('scans the whole src/ tree', () => {
    expect(files.map(relativeToSrc)).toContain('app/static/byok-client.ts');
  });

  it('builds no RegExp outside the allowlist', () => {
    const offenders = files
      .filter((url) => !ALLOWED_REGEXP_FILES.has(relativeToSrc(url)))
      .filter((url) => /\bRegExp\s*\(/.test(readFileSync(url, 'utf8')))
      .map(relativeToSrc);
    expect(offenders).toEqual([]);
  });

  it('keeps the allowlist exact: each allowed file still builds a RegExp', () => {
    const stale = [...ALLOWED_REGEXP_FILES].filter(
      (rel) => !/\bRegExp\s*\(/.test(readFileSync(new URL(rel, SRC), 'utf8')),
    );
    expect(stale).toEqual([]);
  });
});
