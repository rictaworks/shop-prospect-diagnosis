import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Issue #198: the app and its design mocks must not carry the project operator's own name, address or URLs. The app
// takes the contact address from operator.json (CONTACT_EMAIL); the mocks in app-ui/ use generic example values.
const ROOT = resolve(__dirname, '../..');
const LITERALS = [/info@rictaworks\.jp/, /Ricta Works/, /rictaworks\.jp/, /github\.com\/rictaworks/];
const SCANNED = [
  { dir: 'src', exts: ['.ts', '.tsx', '.json'] },
  { dir: 'app-ui', exts: ['.html', '.md', '.json'] },
];

function filesUnder(dir: string, exts: readonly string[]): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return filesUnder(path, exts);
    return exts.some((ext) => name.endsWith(ext)) ? [path] : [];
  });
}

describe('src/ and app-ui/ carry no fixed operator identity (issue #198)', () => {
  it('no literal operator name, address or URL remains', () => {
    const found = SCANNED.flatMap(({ dir, exts }) => filesUnder(join(ROOT, dir), exts)).flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      return LITERALS.filter((pattern) => pattern.test(text)).map(
        (pattern) => `${relative(ROOT, file)}: ${pattern.source}`,
      );
    });
    expect(found).toEqual([]);
  });
});
