// Release archive checks (release gate finding F). Pure file reads: no git call, no network.
// `git archive` applies export-ignore only from the committed tree, so this test checks the
// attribute file itself. The produced archive is verified separately after the commit.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const attributeLines = readFileSync(resolve(ROOT, '.gitattributes'), 'utf8').split(/\r?\n/);

describe('release archive attributes', () => {
  it('excludes .gitignore and .env.example from git archive output', () => {
    expect(attributeLines).toContain('.gitignore export-ignore');
    expect(attributeLines).toContain('.env.example export-ignore');
  });

  it('keeps the LF text normalisation rule', () => {
    expect(attributeLines).toContain('* text=auto eol=lf');
  });
});
