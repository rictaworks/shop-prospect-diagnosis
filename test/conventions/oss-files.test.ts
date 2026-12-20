import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Public files for people who read or use the open-source project (issue #194).
const ROOT = resolve(__dirname, '../..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

// The gitleaks action, pinned to a full commit SHA and its release tag (v2.3.9).
const GITLEAKS_ACTION_PIN = 'gitleaks/gitleaks-action@ff98106e4c7b2bc287b24eaf42907196329070c7 # v2.3.9';

describe('public files for readers and contributors (issue #194)', () => {
  it('SECURITY.md says where to report a vulnerability and asks reporters not to publish it first', () => {
    expect(existsSync(resolve(ROOT, 'SECURITY.md'))).toBe(true);
    const text = read('SECURITY.md');
    expect(text).toContain('info@rictaworks.jp');
    expect(text).toMatch(/Supported versions/i);
    expect(text).toMatch(/do not .*public issue/i);
  });

  it('CONTRIBUTING.md names the install, typecheck, test and lint commands and links to SECURITY.md', () => {
    expect(existsSync(resolve(ROOT, 'CONTRIBUTING.md'))).toBe(true);
    const text = read('CONTRIBUTING.md');
    for (const command of ['npm ci', 'npm run typecheck', 'npm test', 'npm run lint']) {
      expect(text).toContain(command);
    }
    expect(text).toContain('SECURITY.md');
  });

  it('CI scans the full git history for secrets with a pinned gitleaks action', () => {
    const ci = read('.github/workflows/ci.yml');
    expect(ci).toContain(GITLEAKS_ACTION_PIN);
    expect(ci).toMatch(/fetch-depth: 0/);
  });
});

describe('e2e fake credentials are not shaped like live keys (issue #194)', () => {
  it('the Gemini sentinel does not start with the Google API key prefix and is labelled fake', () => {
    const match = /geminiKey: '([^']*)'/.exec(read('test/e2e/support.ts'));
    expect(match).not.toBeNull();
    const value = match?.[1] ?? '';
    expect(value).not.toMatch(/^AIza/);
    expect(value).toMatch(/fake/i);
  });
});
