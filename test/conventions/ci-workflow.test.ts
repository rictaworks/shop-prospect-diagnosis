// CI workflow action pin checks (release gate D-1). Pure file reads: no network, no GitHub API call.
// Every `uses:` reference must name a full commit SHA, with the release tag kept in a trailing comment,
// so a mutable tag such as @v4 cannot silently change what the workflow runs.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const WORKFLOWS = resolve(ROOT, '.github/workflows');

// A `uses:` line, with or without the leading list dash; group 1 is the value after `uses:`.
const USES_VALUE = /^\s*(?:-\s+)?uses:\s*(.*?)\s*$/;
// The pinned form: owner/repo@<40 lowercase hex characters>, then `# vX.Y.Z` on the same line.
const PINNED_VALUE = /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}\s+#\s*v\d+\.\d+\.\d+$/;

const workflowFiles = readdirSync(WORKFLOWS)
  .filter((name) => /\.ya?ml$/.test(name))
  .sort();

// Every line of one workflow file that carries a `uses:` key.
function usesLines(file: string): string[] {
  return readFileSync(resolve(WORKFLOWS, file), 'utf8')
    .split('\n')
    .filter((line) => USES_VALUE.test(line));
}

// The four pins for ci.yml (verified with gh api), with how many uses lines each one covers.
const PINS: ReadonlyArray<readonly [string, number]> = [
  ['actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0', 3],
  ['actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0', 2],
  ['actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 # v4.6.2', 1],
  ['gitleaks/gitleaks-action@ff98106e4c7b2bc287b24eaf42907196329070c7 # v2.3.9', 1],
];

describe('CI workflow action pins (release gate D-1)', () => {
  it('finds workflow files and at least one uses reference to check', () => {
    expect(workflowFiles).toContain('ci.yml');
    expect(workflowFiles.flatMap((file) => usesLines(file)).length).toBeGreaterThan(0);
  });

  it('every uses reference is owner/repo@<40 hex SHA> with a # vX.Y.Z comment on the same line', () => {
    const offenders = workflowFiles.flatMap((file) =>
      usesLines(file)
        .filter((line) => !PINNED_VALUE.test(USES_VALUE.exec(line)?.[1] ?? ''))
        .map((line) => `${file}: ${line.trim()}`),
    );
    expect(offenders).toEqual([]);
  });

  it.each(PINS)('ci.yml pins "%s" on exactly %i uses lines', (pin, count) => {
    const values = usesLines('ci.yml').map((line) => USES_VALUE.exec(line)?.[1]);
    expect(values.filter((value) => value === pin).length).toBe(count);
  });
});
