import { readFileSync } from 'node:fs';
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

  it.each(CASES)('model name %j is accepted: %s', (name, accepted) => {
    expect(GEMINI_MODEL_NAME_PATTERN.test(name)).toBe(accepted);
  });
});

// The browser script is a string served by src/app/static/byok-client.ts, so it carries its own copy of the literal.
describe('browser copy of the rule (src/app/static/byok-client.ts)', () => {
  it('carries a regex literal whose source equals the server constant', () => {
    const literal = /var modelPattern = (\/.+\/);/.exec(BYOK_CLIENT_SCRIPT)?.[1];
    expect(literal).toBeDefined();
    expect(literal?.slice(1, -1)).toBe(GEMINI_MODEL_NAME_PATTERN.source);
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

// Guard for the release gate finding D-2: no RegExp is built from a config or DOM value in these files.
describe('no run-time RegExp in the files that handled the config or DOM pattern', () => {
  const FILES = [
    '../../../src/app/adapters/gemini.ts',
    '../../../src/app/byok/keys.ts',
    '../../../src/app/settings/config.ts',
    '../../../src/app/static/byok-client.ts',
  ];

  it.each(FILES)('%s does not call new RegExp(', (path) => {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    expect(source).not.toMatch(/new RegExp\(/);
  });
});
