// Public text checks (issue #193). The repository is public, so CLAUDE.md must not name internal
// references or internal operating rules, and the README must state the release status and where
// OPENAI_API_KEY is used. Pure file reads: no network.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const read = (relative: string): string => readFileSync(resolve(ROOT, relative), 'utf8');
const README = read('README.md');
const CLAUDE = read('CLAUDE.md');

// Internal references and internal operating rules. None may appear in the public CLAUDE.md.
const INTERNAL_MARKERS = [
  'rictaworks/context',
  'Manager.md',
  'AI_POLICY',
  '本人指示',
  'Opus',
  'Sonnet',
  'Haiku',
  'GPT',
  'DELETE/',
  'ENV/',
  '.claude/',
  'sandbox',
  'security-gate',
];

// Rules that must stay in the public CLAUDE.md: the prohibitions and the product rules.
const KEPT_RULES = [
  '削除するコマンド',
  'シークレットをコミットしない',
  'BYOK',
  'alert()',
  'フォールバック禁止',
  'info@rictaworks.jp',
];

describe('CLAUDE.md is public-safe (issue #193)', () => {
  it('names no internal reference or internal operating rule', () => {
    const found = INTERNAL_MARKERS.filter((marker) => CLAUDE.includes(marker));
    expect(found).toEqual([]);
  });

  it('keeps the prohibitions and product rules', () => {
    const missing = KEPT_RULES.filter((rule) => !CLAUDE.includes(rule));
    expect(missing).toEqual([]);
  });

  it('keeps the file (it is edited, not deleted)', () => {
    expect(CLAUDE.length).toBeGreaterThan(0);
  });
});

describe('README status and OPENAI_API_KEY note (issue #193)', () => {
  it('states that the project is released, and keeps the version sentence the tests pin', () => {
    const status = README.split('\n').find((line) => line.startsWith('Status:'));
    expect(status).toBeDefined();
    expect(status).not.toContain('under development');
    expect(status).toMatch(/^Status: released\b/);
    expect(README).toContain('Current version is 01.02.00.');
  });

  it('says OPENAI_API_KEY is read only by the development fact-check script, not by the application', () => {
    const paragraphs = README.split(/\n\s*\n/);
    const note = paragraphs.find((paragraph) => paragraph.includes('OPENAI_API_KEY'));
    expect(note).toBeDefined();
    expect(note).toContain('scripts/i18n-factcheck.mjs');
    expect(note).toMatch(/\bonly\b/);
    expect(note).toMatch(/application does not use/);
  });
});

describe('README contact and identity wording stays public-safe', () => {
  it('does not add internal references', () => {
    for (const marker of ['rictaworks/context', 'Manager.md']) {
      expect(README).not.toContain(marker);
    }
  });
});
