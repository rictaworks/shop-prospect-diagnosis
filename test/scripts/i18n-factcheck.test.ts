import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../../src/app/i18n/en.json';
import ja from '../../src/app/i18n/ja.json';

// Issue #169: the fact-check and fix scripts are dev scripts outside src/. They are loaded by URL so that this test does
// not depend on type declarations for .mjs files. No test calls the network: every API call is mocked or not made.
const ROOT = resolve(__dirname, '../..');

interface Price {
  model: string;
  inputPerMillion: number;
  cachedInputPerMillion: number;
  outputPerMillion: number;
  source: string;
  retrieved: string;
}
interface GlossaryRow {
  english: string;
  japanese: string;
}
interface BenchmarkItem {
  key: string;
  en: string;
  ja: string;
  seeded: boolean;
  kind: 'term' | 'number' | 'promise' | null;
}
interface Verdict {
  verdict: 'ok' | 'mismatch';
  reason: string;
}
interface Factcheck {
  priceFor(model: string): Price;
  parseGlossary(markdown: string): GlossaryRow[];
  buildBatches(keys: string[], size: number): string[][];
  buildPrompt(
    glossary: GlossaryRow[],
    items: { key: string; en: string; ja: string }[],
  ): { system: string; user: string };
  parseVerdicts(text: string, expectedKeys: string[]): Map<string, Verdict>;
  costUsd(usage: { inputTokens: number; cachedInputTokens: number; outputTokens: number }, price: Price): number;
  checkBudget(input: { spentUsd: number; estimateUsd: number; budgetUsd: number }): void;
  benchmarkItems(en: Record<string, string>, ja: Record<string, string>, glossary: GlossaryRow[]): BenchmarkItem[];
  benchmarkPasses(
    items: BenchmarkItem[],
    verdicts: Map<string, Verdict>,
  ): { passed: boolean; seededCount: number; missed: string[]; falsePositives: number };
  ledgerEntry(input: Record<string, unknown>): Record<string, unknown>;
  sumLedger(entries: { costUsd: number }[]): number;
  UnknownModelError: new (...args: never[]) => Error;
  BudgetExceededError: new (...args: never[]) => Error;
  VerdictFormatError: new (...args: never[]) => Error;
  main(argv: string[], env: Record<string, string | undefined>, fetchImpl?: unknown): Promise<void>;
  callOpenAi(input: { model: string; system: string; user: string; apiKey: string; fetchImpl: unknown }): Promise<{
    ok: boolean;
    text: string;
    reason: string;
    usage: { inputTokens: number; cachedInputTokens: number; outputTokens: number } | null;
  }>;
}
interface Fix {
  main(argv: string[], env: Record<string, string | undefined>): Promise<void>;
  callGemini(input: { model: string; system: string; user: string; apiKey: string; fetchImpl: unknown }): Promise<{
    ok: boolean;
    reason: string;
    text: string;
    usage: { inputTokens: number; outputTokens: number } | null;
  }>;
  placeholdersOf(text: string): string[];
  validateProposal(en: string, proposed: unknown): string[];
  applyProposals(jaPath: string, proposals: Record<string, string>): string[];
  writeReportThenApply(input: {
    jaPath: string;
    outPath: string;
    report: unknown;
    proposals: Record<string, string>;
  }): string[];
}

const load = async <T>(file: string): Promise<T> =>
  (await import(/* @vite-ignore */ new URL(file, import.meta.url).href)) as T;

const factcheck = () => load<Factcheck>('../../scripts/i18n-factcheck.mjs');
const fix = () => load<Fix>('../../scripts/i18n-factcheck-fix.mjs');

// Temporary folders are created in the system temp folder and are not removed by the tests.
const tempDir = () => mkdtempSync(join(tmpdir(), 'i18n-factcheck-'));

const glossaryText = readFileSync(resolve(ROOT, 'docs/i18n-glossary.md'), 'utf8');

describe('i18n fact-check script', () => {
  it('reads the glossary table and skips the header and separator', async () => {
    const { parseGlossary } = await factcheck();
    const rows = parseGlossary(glossaryText);
    expect(rows).toContainEqual(expect.objectContaining({ english: 'Owner', japanese: 'オーナー' }));
    expect(rows.some((row) => row.english === 'English')).toBe(false);
    expect(rows.length).toBeGreaterThanOrEqual(14);
  });

  it('splits keys into batches that cover each key exactly once', async () => {
    const { buildBatches } = await factcheck();
    const keys = Object.keys(en);
    const batches = buildBatches(keys, 50);
    expect(batches.every((batch) => batch.length <= 50)).toBe(true);
    expect(batches.flat()).toEqual(keys);
  });

  it('parses a valid verdict list and keeps every expected key', async () => {
    const { parseVerdicts } = await factcheck();
    const text = JSON.stringify({
      verdicts: [
        { key: 'a', verdict: 'ok', reason: '' },
        { key: 'b', verdict: 'mismatch', reason: '数字が増えている' },
      ],
    });
    const result = parseVerdicts(text, ['a', 'b']);
    expect(result.get('b')).toEqual({ verdict: 'mismatch', reason: '数字が増えている' });
    expect(result.size).toBe(2);
  });

  it('rejects malformed, incomplete, extra, duplicate and unknown verdicts explicitly', async () => {
    const { parseVerdicts, VerdictFormatError } = await factcheck();
    const one = (entry: unknown) => JSON.stringify({ verdicts: [entry] });
    expect(() => parseVerdicts('not json', ['a'])).toThrow(VerdictFormatError);
    expect(() => parseVerdicts(one({ key: 'a', verdict: 'ok', reason: '' }), ['a', 'b'])).toThrow(VerdictFormatError);
    expect(() => parseVerdicts(one({ key: 'z', verdict: 'ok', reason: '' }), ['a'])).toThrow(VerdictFormatError);
    expect(() => parseVerdicts(one({ key: 'a', verdict: 'maybe', reason: '' }), ['a'])).toThrow(VerdictFormatError);
    expect(() =>
      parseVerdicts(
        JSON.stringify({
          verdicts: [
            { key: 'a', verdict: 'ok', reason: '' },
            { key: 'a', verdict: 'ok', reason: '' },
          ],
        }),
        ['a'],
      ),
    ).toThrow(VerdictFormatError);
  });

  it('prices cached input at the cached rate and refuses a model with no price (no fallback)', async () => {
    const { priceFor, costUsd, UnknownModelError } = await factcheck();
    const price = priceFor('gpt-6-luna');
    expect(price.inputPerMillion).toBe(0.1);
    expect(price.outputPerMillion).toBe(0.5);
    expect(price.source).toMatch(/^https:\/\/openai\.com\//);
    expect(price.retrieved).toBe('2026-12-16');
    // inputTokens are the uncached input tokens; cachedInputTokens are billed at the cached rate, not the input rate.
    const cost = costUsd({ inputTokens: 1_000_000, cachedInputTokens: 1_000_000, outputTokens: 1_000_000 }, price);
    expect(cost).toBeCloseTo(0.1 + 0.01 + 0.5, 10);
    expect(() => priceFor('no-such-model')).toThrow(UnknownModelError);
  });

  it('does not let an argument raise the cap above 0.10 USD', async () => {
    const { main } = await factcheck();
    const ledger = join(tempDir(), 'ledger.jsonl');
    const out = join(tempDir(), 'report.json');
    await expect(
      main(['--mode', 'check', '--model', 'gpt-6-luna', '--ledger', ledger, '--out', out, '--budget', '5'], {
        OPENAI_API_KEY: 'proxy-injected',
      }),
    ).rejects.toThrow(/at most 0.1 USD/);
  });

  it('refuses a non-numeric cost, so NaN cannot pass the budget check', async () => {
    const { sumLedger, checkBudget } = await factcheck();
    expect(() => sumLedger([{ costUsd: Number.NaN }])).toThrow();
    expect(() => checkBudget({ spentUsd: Number.NaN, estimateUsd: 0.001, budgetUsd: 0.1 })).toThrow();
  });

  it('returns the usage of a billed reply that is not used, so the ledger can record it', async () => {
    const { callOpenAi } = await factcheck();
    const billed = await callOpenAi({
      model: 'gpt-6-luna',
      system: 's',
      user: 'u',
      apiKey: 'k',
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '{}' }, finish_reason: 'length' }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }),
      }),
    });
    expect(billed.ok).toBe(false);
    expect(billed.usage).toEqual({ inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 });
    const refused = await callOpenAi({
      model: 'gpt-6-luna',
      system: 's',
      user: 'u',
      apiKey: 'k',
      fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    });
    expect(refused.ok).toBe(false);
    expect(refused.usage).toBeNull();
  });

  it('records the estimate when the reply is not JSON', async () => {
    const { callOpenAi } = await factcheck();
    const garbled = await callOpenAi({
      model: 'gpt-6-luna',
      system: 's',
      user: 'u',
      apiKey: 'k',
      fetchImpl: async () => ({
        ok: true,
        json: async () => {
          throw new SyntaxError('Unexpected token');
        },
      }),
    });
    expect(garbled.ok).toBe(false);
    expect(garbled.usage).toBeNull();
  });

  it('returns a failed outcome when the request fails before a reply, so the call can still be recorded', async () => {
    const { callOpenAi } = await factcheck();
    const failed = await callOpenAi({
      model: 'gpt-6-luna',
      system: 's',
      user: 'u',
      apiKey: 'k',
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      },
    });
    expect(failed.ok).toBe(false);
    expect(failed.usage).toBeNull();
    expect(failed.reason).toContain('before a reply arrived');
    // The reason names the error type only: the message and any URL or key stay out of the output.
    expect(failed.reason).toContain('TypeError');
    expect(failed.reason).not.toContain('fetch failed');
  });

  it('writes a ledger line for a call that fails in transit, then refuses the reply', async () => {
    const { main } = await factcheck();
    const dir = tempDir();
    const ledger = join(dir, 'ledger.jsonl');
    const out = join(dir, 'report.json');
    const benchmarkReport = join(dir, 'benchmark.json');
    writeFileSync(benchmarkReport, JSON.stringify({ mode: 'benchmark', passed: true, model: 'gpt-6-luna' }));
    await expect(
      main(
        [
          '--mode',
          'check',
          '--model',
          'gpt-6-luna',
          '--ledger',
          ledger,
          '--out',
          out,
          '--budget',
          '0.1',
          '--benchmark-report',
          benchmarkReport,
        ],
        { OPENAI_API_KEY: 'proxy-injected' },
        async () => {
          throw new TypeError('fetch failed');
        },
      ),
    ).rejects.toThrow(/The call is in the ledger/);
    const lines = readFileSync(ledger, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0] ?? '');
    expect(entry.purpose).toMatch(/-no-usage$/);
    expect(entry.costUsd).toBeGreaterThan(0);
  });

  it('refuses a ledger inside the repository', async () => {
    const { main } = await factcheck();
    await expect(
      main(
        [
          '--mode',
          'check',
          '--model',
          'gpt-6-luna',
          '--ledger',
          resolve(ROOT, 'ledger-under-test.jsonl'),
          '--out',
          join(tempDir(), 'r.json'),
        ],
        { OPENAI_API_KEY: 'proxy-injected' },
      ),
    ).rejects.toThrow(/outside the repository/);
  });

  it('refuses a call that would take the total above the budget', async () => {
    const { checkBudget, BudgetExceededError } = await factcheck();
    expect(() => checkBudget({ spentUsd: 0.024543, estimateUsd: 0.002, budgetUsd: 0.1 })).not.toThrow();
    expect(() => checkBudget({ spentUsd: 0.099, estimateUsd: 0.002, budgetUsd: 0.1 })).toThrow(BudgetExceededError);
  });

  it('builds a benchmark of 10 correct pairs and 10 seeded errors from the real pack', async () => {
    const { benchmarkItems, parseGlossary } = await factcheck();
    const items = benchmarkItems(en, ja, parseGlossary(glossaryText));
    const seeded = items.filter((item) => item.seeded);
    const correct = items.filter((item) => !item.seeded);
    expect(correct).toHaveLength(10);
    expect(seeded).toHaveLength(10);
    for (const item of correct) expect(item.ja).toBe(ja[item.key as keyof typeof ja]);
    for (const item of seeded) expect(item.ja).not.toBe(ja[item.key as keyof typeof ja]);
    const kinds = seeded.map((item) => item.kind).sort();
    expect(kinds.filter((kind) => kind === 'term')).toHaveLength(4);
    expect(kinds.filter((kind) => kind === 'number')).toHaveLength(3);
    expect(kinds.filter((kind) => kind === 'promise')).toHaveLength(3);
  });

  it('treats a glossary term with regex characters as plain text when it seeds an error', async () => {
    const { benchmarkItems, parseGlossary } = await factcheck();
    // "C++" is not a valid pattern on its own, and "U.S" would match "UxS" if the dot were a wildcard.
    const glossary = [
      { english: 'C++', japanese: 'リード' },
      { english: 'U.S', japanese: 'オーナー' },
      ...parseGlossary(glossaryText),
    ];
    const items = benchmarkItems(en, ja, glossary);
    expect(items.filter((item) => item.seeded)).toHaveLength(10);
  });

  it('passes the benchmark only when every seeded error is flagged and at most one correct pair is flagged', async () => {
    const { benchmarkItems, benchmarkPasses, parseGlossary } = await factcheck();
    const items = benchmarkItems(en, ja, parseGlossary(glossaryText));
    const verdictsFor = (flagged: (item: BenchmarkItem) => boolean) =>
      new Map(items.map((item) => [item.key, { verdict: flagged(item) ? 'mismatch' : 'ok', reason: '' } as Verdict]));
    const seededOnly = verdictsFor((item) => item.seeded);
    expect(benchmarkPasses(items, seededOnly).passed).toBe(true);
    const oneFalse = verdictsFor((item) => item.seeded || item.key === items.find((i) => !i.seeded)?.key);
    expect(benchmarkPasses(items, oneFalse).passed).toBe(true);
    const twoFalse = verdictsFor(
      (item) =>
        item.seeded ||
        item.key === items.filter((i) => !i.seeded)[0]?.key ||
        item.key === items.filter((i) => !i.seeded)[1]?.key,
    );
    expect(benchmarkPasses(items, twoFalse).passed).toBe(false);
    const oneMissed = verdictsFor((item) => item.seeded && item.kind !== 'promise');
    const missed = benchmarkPasses(items, oneMissed);
    expect(missed.passed).toBe(false);
    expect(missed.missed).toHaveLength(3);
  });

  it('records one ledger entry per call with the tokens, unit prices and cost, and no key', async () => {
    const { ledgerEntry, sumLedger } = await factcheck();
    const entry = ledgerEntry({
      atJst: '2026-12-16T10:00:00+09:00',
      provider: 'openai',
      model: 'gpt-6-luna',
      purpose: 'benchmark',
      inputTokens: 1000,
      cachedInputTokens: 0,
      outputTokens: 500,
      costUsd: 0.00035,
      priceSource: 'https://openai.com/api/pricing/',
      priceRetrieved: '2026-12-16',
    });
    expect(entry).toMatchObject({ provider: 'openai', model: 'gpt-6-luna', costUsd: 0.00035 });
    expect(JSON.stringify(entry)).not.toMatch(/sk-|Bearer|api[_-]?key/i);
    expect(sumLedger([{ costUsd: 0.001 }, { costUsd: 0.002 }])).toBeCloseTo(0.003, 10);
    expect(() => ledgerEntry({ provider: 'openai' })).toThrow();
  });

  it('builds a prompt that carries the glossary and the English and Japanese pairs', async () => {
    const { buildPrompt, parseGlossary } = await factcheck();
    const prompt = buildPrompt(parseGlossary(glossaryText), [{ key: 'k', en: 'Lead list', ja: 'リード一覧' }]);
    expect(prompt.user).toContain('Lead list');
    expect(prompt.user).toContain('リード一覧');
    expect(prompt.user).toContain('Owner');
    expect(prompt.system).toMatch(/mismatch/);
  });
});

describe('i18n fix script', () => {
  it('returns a failed outcome when the Gemini request fails before a reply, so the call can still be recorded', async () => {
    const { callGemini } = await fix();
    const failed = await callGemini({
      model: 'gemini-3.1-flash-lite',
      system: 's',
      user: 'u',
      apiKey: 'k',
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      },
    });
    expect(failed.ok).toBe(false);
    expect(failed.usage).toBeNull();
    expect(failed.reason).toContain('before a reply arrived');
    expect(failed.reason).toContain('TypeError');
    expect(failed.reason).not.toContain('fetch failed');
  });

  it('refuses a batch size that is not a positive integer', async () => {
    const { main } = await fix();
    await expect(
      main(
        [
          '--report',
          join(tempDir(), 'x.json'),
          '--model',
          'gemini-3.1-flash-lite',
          '--ledger',
          join(tempDir(), 'l.jsonl'),
          '--out',
          join(tempDir(), 'o.json'),
          '--batch-size',
          '0',
        ],
        { GEMINI_API_KEY: 'proxy-injected' },
      ),
    ).rejects.toThrow(/positive integer/);
  });

  it('lists the placeholders in a text', async () => {
    const { placeholdersOf } = await fix();
    expect(placeholdersOf('Hello {name}, {count} items')).toEqual(['{count}', '{name}']);
    expect(placeholdersOf('no placeholder')).toEqual([]);
  });

  it('rejects an empty text, an emoji, or a changed placeholder, and accepts a clean text', async () => {
    const { validateProposal } = await fix();
    expect(validateProposal('Hello {name}', 'こんにちは {name}')).toEqual([]);
    expect(validateProposal('Hello {name}', '')).not.toEqual([]);
    expect(validateProposal('Hello {name}', 'こんにちは 👋 {name}')).not.toEqual([]);
    expect(validateProposal('Hello {name}', 'こんにちは')).not.toEqual([]);
    expect(validateProposal('Hello', 42)).not.toEqual([]);
  });

  it('writes accepted proposals into the pack in its existing key order', async () => {
    const { applyProposals } = await fix();
    const dir = tempDir();
    const path = join(dir, 'ja.json');
    writeFileSync(path, `${JSON.stringify({ a: '一', b: '二', c: '三' }, null, 2)}\n`);
    const changed = applyProposals(path, { c: '三（改）', a: '一（改）' });
    expect(changed.sort()).toEqual(['a', 'c']);
    const written = readFileSync(path, 'utf8');
    expect(Object.keys(JSON.parse(written))).toEqual(['a', 'b', 'c']);
    expect(JSON.parse(written)).toEqual({ a: '一（改）', b: '二', c: '三（改）' });
    expect(readdirSync(dir)).toEqual(['ja.json']);
  });
});

// Issue #184: the report is written before the Japanese pack changes, so a failed report write leaves the pack as it was.
describe('i18n fix script: the report is written before the pack (issue #184)', () => {
  it('leaves the Japanese pack unchanged when the report cannot be written', async () => {
    const Fix = await fix();
    const dir = mkdtempSync(join(tmpdir(), 'ja-pack-'));
    const jaPath = join(dir, 'ja.json');
    const original = '{\n  "a": "before"\n}\n';
    writeFileSync(jaPath, original);
    expect(() =>
      Fix.writeReportThenApply({
        jaPath,
        outPath: join(dir, 'missing', 'report.json'),
        report: { changed: [] },
        proposals: { a: 'after' },
      }),
    ).toThrow(/ENOENT/);
    expect(readFileSync(jaPath, 'utf8')).toBe(original);
  });

  it('writes the report, then changes the pack', async () => {
    const Fix = await fix();
    const dir = mkdtempSync(join(tmpdir(), 'ja-pack-'));
    const jaPath = join(dir, 'ja.json');
    const outPath = join(dir, 'report.json');
    writeFileSync(jaPath, '{\n  "a": "before"\n}\n');
    const keys = Fix.writeReportThenApply({
      jaPath,
      outPath,
      report: { changed: [{ key: 'a' }] },
      proposals: { a: 'after' },
    });
    expect(keys).toEqual(['a']);
    expect(JSON.parse(readFileSync(outPath, 'utf8'))).toEqual({ changed: [{ key: 'a' }] });
    expect(JSON.parse(readFileSync(jaPath, 'utf8'))).toEqual({ a: 'after' });
  });
});
