import { readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listFiles } from '../conventions/scanner';

// CLAUDE.md 3 and requirements.md 3: Domain Core (src/core) must not depend on
// Workers, D1, Hono, external AI SDKs or the network. Only relative imports
// that stay inside src/core are allowed.
const ROOT = resolve(__dirname, '../..');
const CORE = resolve(ROOT, 'src/core');
const SPECIFIER = /(?:^|\n)\s*(?:import|export)\s[^;]*?\bfrom\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
const FORBIDDEN_GLOBALS = /\b(fetch|XMLHttpRequest|WebSocket|D1Database|R2Bucket|KVNamespace|Response)\s*[(\]>]/;

function importSpecifiers(source: string): string[] {
  const out: string[] = [];
  for (const match of source.matchAll(SPECIFIER)) {
    const specifier = match[1] ?? match[2] ?? match[3];
    if (specifier !== undefined) out.push(specifier);
  }
  return out;
}

describe('Domain Core dependency boundary', () => {
  const files = listFiles(CORE, ['.ts']);

  it('has core source files to inspect', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('imports only modules inside src/core', () => {
    const violations: string[] = [];
    for (const file of files) {
      for (const specifier of importSpecifiers(readFileSync(file, 'utf8'))) {
        if (!specifier.startsWith('.')) {
          violations.push(`${relative(ROOT, file)} -> ${specifier}`);
          continue;
        }
        const target = resolve(dirname(file), specifier);
        if (!target.startsWith(CORE)) {
          violations.push(`${relative(ROOT, file)} -> ${specifier}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('does not reference network or storage globals', () => {
    const hits = files.flatMap((file) => {
      const match = readFileSync(file, 'utf8').match(FORBIDDEN_GLOBALS);
      return match ? [`${relative(ROOT, file)}: ${match[0]}`] : [];
    });
    expect(hits).toEqual([]);
  });

  it('keeps the Domain Core importable without Workers or Hono', async () => {
    const types = await import('../../src/core/types');
    const config = await import('../../src/core/config');
    expect(types.OBSERVATION_ITEM_IDS.length).toBe(17);
    expect(typeof config.loadRules).toBe('function');
  });
});
