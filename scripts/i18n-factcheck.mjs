#!/usr/bin/env node
// Issue #169: fact-check of the Japanese language pack by GPT (AI_POLICY: fact-check is GPT's job).
// This is a development script. It is not part of the app and does not run in a Worker.
//
//   node scripts/i18n-factcheck.mjs --mode benchmark --model <id> --ledger <file> --out <file>
//   node scripts/i18n-factcheck.mjs --mode check --model <id> --ledger <file> --benchmark-report <file> --out <file>
//
// The API key is read from OPENAI_API_KEY only. It is never printed and never written to the ledger or a report.
// The ledger and the reports are kept outside the repository: they hold the spend and the review detail.
// A call is made only when the ledger total plus the worst-case cost of the call stays within the budget.
import { appendFileSync, existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_BUDGET_USD = 0.1;
const BATCH_SIZE = 50;
const MAX_OUTPUT_TOKENS = 6000;
const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';
const BENCHMARK_PLAN = ['term', 'term', 'term', 'term', 'number', 'number', 'number', 'promise', 'promise', 'promise'];
const DIGITS = ['7', '8', '9'];

// Unit prices in USD per 1 million tokens, from the official OpenAI pricing page, retrieved on the date shown.
// The page lists three tiers per model; the first one is taken as the standard tier. Add a model here, with its
// official price and source, before it can be used. A model without a price is an explicit error.
export const PRICE_TABLE = {
  'gpt-6-luna': {
    inputPerMillion: 0.1,
    cachedInputPerMillion: 0.01,
    outputPerMillion: 0.5,
    source: 'https://openai.com/api/pricing/',
    retrieved: '2026-12-16',
    tier: 'standard (first of three tiers listed)',
  },
};

export class UnknownModelError extends Error {
  constructor(model) {
    super(`No unit price is recorded for model "${model}". Add its official price and source to PRICE_TABLE first.`);
    this.name = 'UnknownModelError';
  }
}

export class BudgetExceededError extends Error {
  constructor(spentUsd, estimateUsd, budgetUsd) {
    super(
      `The call would take the total to ${(spentUsd + estimateUsd).toFixed(6)} USD, above the budget of ${budgetUsd} USD. Nothing was sent.`,
    );
    this.name = 'BudgetExceededError';
  }
}

export class VerdictFormatError extends Error {
  constructor(message) {
    super(`Fact-check reply rejected: ${message}`);
    this.name = 'VerdictFormatError';
  }
}

export class ApiError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ApiError';
  }
}

export function priceFor(model) {
  const price = PRICE_TABLE[model];
  if (price === undefined) throw new UnknownModelError(model);
  return { model, ...price };
}

// Rows of the glossary table: | English | Japanese | Usage |. The header and separator rows are skipped.
export function parseGlossary(markdown) {
  return markdown
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    )
    .filter((cells) => cells.length >= 2 && cells[0] !== 'English' && !/^-+$/.test(cells[0] ?? ''))
    .map((cells) => ({ english: cells[0] ?? '', japanese: cells[1] ?? '', usage: cells[2] ?? '' }));
}

export function buildBatches(keys, size) {
  if (!Number.isInteger(size) || size < 1) throw new Error(`Batch size must be a positive integer, got ${size}.`);
  const batches = [];
  for (let i = 0; i < keys.length; i += size) batches.push(keys.slice(i, i + size));
  return batches;
}

const SYSTEM_PROMPT = [
  'You fact-check the Japanese text of a software user interface against its English source.',
  'For each item, answer "ok" when the Japanese says the same thing as the English: the same meaning, the same',
  'conditions, the same negations, and the same numbers.',
  'Answer "mismatch" when the Japanese adds a claim, a promise, a guarantee, a number, or a condition that the English',
  'does not have; drops or reverses a meaning; or uses a glossary English term with a different Japanese term.',
  'Use the glossary: when the English contains a glossary term, the Japanese must use the glossary Japanese term.',
  'Judge meaning only. Do not judge style, politeness, or word choice that keeps the meaning.',
  'Reply with JSON only, in this shape: {"verdicts":[{"key":"...","verdict":"ok" or "mismatch","reason":"..."}]}.',
  'Return exactly one entry for every key you are given. Use an empty reason for "ok". Give a short reason for "mismatch".',
].join(' ');

export function buildPrompt(glossary, items) {
  const terms = glossary.map((row) => `- ${row.english} => ${row.japanese}`).join('\n');
  const list = JSON.stringify(
    items.map(({ key, en, ja }) => ({ key, en, ja })),
    null,
    1,
  );
  return {
    system: SYSTEM_PROMPT,
    user: `Glossary (English => Japanese):\n${terms}\n\nItems:\n${list}`,
  };
}

export function parseVerdicts(text, expectedKeys) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new VerdictFormatError('the reply is not valid JSON.');
  }
  if (data === null || typeof data !== 'object' || !Array.isArray(data.verdicts)) {
    throw new VerdictFormatError('the reply has no "verdicts" list.');
  }
  const result = new Map();
  for (const entry of data.verdicts) {
    if (entry === null || typeof entry !== 'object' || typeof entry.key !== 'string') {
      throw new VerdictFormatError('an entry has no key.');
    }
    if (result.has(entry.key)) throw new VerdictFormatError(`duplicate verdict for key ${entry.key}.`);
    if (entry.verdict !== 'ok' && entry.verdict !== 'mismatch') {
      throw new VerdictFormatError(`unknown verdict for key ${entry.key}.`);
    }
    if (typeof entry.reason !== 'string') throw new VerdictFormatError(`no reason text for key ${entry.key}.`);
    result.set(entry.key, { verdict: entry.verdict, reason: entry.reason });
  }
  const missing = expectedKeys.filter((key) => !result.has(key));
  if (missing.length > 0) {
    throw new VerdictFormatError(`missing verdicts for ${missing.length} key(s), for example ${missing[0]}.`);
  }
  const expected = new Set(expectedKeys);
  const extra = [...result.keys()].filter((key) => !expected.has(key));
  if (extra.length > 0) throw new VerdictFormatError(`verdict for a key that was not asked: ${extra[0]}.`);
  return result;
}

// usage.inputTokens are uncached input tokens; usage.cachedInputTokens are billed at the cached rate.
export function costUsd(usage, price) {
  return (
    (usage.inputTokens * price.inputPerMillion +
      usage.cachedInputTokens * price.cachedInputPerMillion +
      usage.outputTokens * price.outputPerMillion) /
    1_000_000
  );
}

export function checkBudget({ spentUsd, estimateUsd, budgetUsd }) {
  if (![spentUsd, estimateUsd, budgetUsd].every(Number.isFinite)) throw new Error('Budget values must be numbers.');
  if (spentUsd + estimateUsd > budgetUsd) throw new BudgetExceededError(spentUsd, estimateUsd, budgetUsd);
}

const LEDGER_FIELDS = [
  'atJst',
  'provider',
  'model',
  'purpose',
  'inputTokens',
  'cachedInputTokens',
  'outputTokens',
  'costUsd',
  'priceSource',
  'priceRetrieved',
];

export function ledgerEntry(input) {
  for (const field of LEDGER_FIELDS) {
    if (input[field] === undefined) throw new Error(`Ledger entry is missing "${field}".`);
  }
  if (typeof input.costUsd !== 'number' || !Number.isFinite(input.costUsd) || input.costUsd < 0) {
    throw new Error('Ledger entry has an invalid cost.');
  }
  return Object.fromEntries(LEDGER_FIELDS.map((field) => [field, input[field]]));
}

export function sumLedger(entries) {
  for (const entry of entries) {
    if (!Number.isFinite(entry.costUsd)) throw new Error('The ledger has an entry without a valid cost.');
  }
  return entries.reduce((total, entry) => total + entry.costUsd, 0);
}

function spread(list, count) {
  if (list.length < count) throw new Error(`Need ${count} candidates, found ${list.length}.`);
  const step = list.length / count;
  return Array.from({ length: count }, (_, i) => list[Math.floor(i * step)]);
}

const WORD_CHAR = /[A-Za-z0-9_]/;

function isWordChar(ch) {
  return ch !== undefined && WORD_CHAR.test(ch);
}

// Whole-word check for a glossary term, without building a RegExp: the term is compared as plain text, so characters
// such as "+" or "." have no special meaning. A match needs the edge of the text or a non-word character on both
// sides, and the English may take a plural "s" (the same rule as a word boundary, then "s?", then a word boundary).
function hasWord(text, term) {
  const haystack = text.toLowerCase();
  const needle = term.toLowerCase();
  if (needle === '') return false;
  return [needle, `${needle}s`].some((form) => {
    for (let at = haystack.indexOf(form); at !== -1; at = haystack.indexOf(form, at + 1)) {
      if (!isWordChar(haystack[at - 1]) && !isWordChar(haystack[at + form.length])) return true;
    }
    return false;
  });
}

// A seeded error is a wrong Japanese text made by a script: a glossary term swapped for another glossary term, a
// number that the English does not have, or a guarantee that the English does not make.
function seedFor(kind, en, ja, glossary) {
  if (kind === 'term') {
    for (const from of glossary) {
      if (!ja.includes(from.japanese) || !hasWord(en, from.english)) continue;
      const to = glossary.find((row) => row.japanese !== from.japanese && !ja.includes(row.japanese));
      if (to !== undefined) return ja.replace(from.japanese, to.japanese);
    }
    return null;
  }
  if (kind === 'number') {
    const digit = DIGITS.find((d) => !en.includes(d));
    return digit === undefined ? null : `${ja}（全 ${digit} 件）`;
  }
  return `${ja} 必ず成果が出ます。`;
}

// Benchmark data from the real pack: 10 correct pairs (unchanged Japanese) and 10 seeded errors, on other keys.
export function benchmarkItems(en, ja, glossary) {
  const keys = Object.keys(en).filter((key) => typeof ja[key] === 'string');
  const sentences = keys.filter((key) => ja[key].length >= 20 && ja[key].length <= 120);
  const correctKeys = spread(sentences, 10);
  const used = new Set(correctKeys);
  const items = correctKeys.map((key) => ({ key, en: en[key], ja: ja[key], seeded: false, kind: null }));
  for (const kind of BENCHMARK_PLAN) {
    let picked = null;
    for (const key of keys) {
      if (used.has(key)) continue;
      const text = seedFor(kind, en[key], ja[key], glossary);
      if (text !== null) {
        picked = { key, text };
        break;
      }
    }
    if (picked === null) throw new Error(`No key can take a seeded "${kind}" error.`);
    used.add(picked.key);
    items.push({ key: picked.key, en: en[picked.key], ja: picked.text, seeded: true, kind });
  }
  return items;
}

// Pass rule, fixed before the run: every seeded error is flagged, and at most one correct pair is flagged.
export function benchmarkPasses(items, verdicts) {
  const seeded = items.filter((item) => item.seeded);
  const correct = items.filter((item) => !item.seeded);
  const missed = seeded.filter((item) => verdicts.get(item.key)?.verdict !== 'mismatch').map((item) => item.key);
  const falsePositives = correct.filter((item) => verdicts.get(item.key)?.verdict === 'mismatch').length;
  return {
    passed: seeded.length > 0 && missed.length === 0 && falsePositives <= 1,
    seededCount: seeded.length,
    missed,
    falsePositives,
  };
}

function jstNow(now = new Date()) {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().replace('Z', '+09:00');
}

// A request that fails before any reply (a reset connection, a DNS error) may still have been billed. The failure is
// returned instead of thrown, with usage null, so the caller records its pre-call estimate. Only the error type is
// kept: the message may hold a URL, and the key is never part of the output.
export function transportFailure(error) {
  const kind = error instanceof Error ? error.name : 'non-error value';
  return { ok: false, reason: `The request failed before a reply arrived (${kind}).`, text: '', usage: null };
}

// Returns the outcome instead of throwing, so the caller can record the spend of a billed reply before it fails.
// usage is null when the provider reported none; the caller then records its pre-call estimate.
export async function callOpenAi({ model, system, user, apiKey, fetchImpl = fetch }) {
  let response;
  try {
    response = await fetchImpl(OPENAI_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        response_format: { type: 'json_object' },
        max_completion_tokens: MAX_OUTPUT_TOKENS,
      }),
    });
  } catch (error) {
    return transportFailure(error);
  }
  if (!response.ok) return { ok: false, reason: `OpenAI returned HTTP ${response.status}.`, text: '', usage: null };
  let data;
  try {
    data = await response.json();
  } catch {
    return { ok: false, reason: 'OpenAI returned a reply that is not JSON.', text: '', usage: null };
  }
  const cached = data.usage?.prompt_tokens_details?.cached_tokens ?? 0;
  const usage =
    data.usage === undefined
      ? null
      : {
          inputTokens: (data.usage.prompt_tokens ?? 0) - cached,
          cachedInputTokens: cached,
          outputTokens: data.usage.completion_tokens ?? 0,
        };
  const choice = data.choices?.[0];
  if (choice === undefined || typeof choice.message?.content !== 'string') {
    return { ok: false, reason: 'OpenAI returned no text.', text: '', usage };
  }
  if (choice.finish_reason !== 'stop') {
    return {
      ok: false,
      reason: `OpenAI stopped early (finish_reason ${choice.finish_reason}).`,
      text: '',
      usage,
    };
  }
  return { ok: true, reason: '', text: choice.message.content, usage };
}

export function readLedger(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line));
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i];
    const value = argv[i + 1];
    if (name === undefined || !name.startsWith('--')) throw new Error(`Unexpected argument: ${name}`);
    if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${name}.`);
    args[name.slice(2)] = value;
  }
  return args;
}

function isSymbolicLink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

// Compares real paths, so a symlink that points into the repository does not pass.
function outsideRepo(path, label) {
  const absolute = resolve(path);
  // A symbolic link is refused outright, including a dangling one, because writing through it could reach the repository.
  if (isSymbolicLink(absolute)) throw new Error(`${label} must not be a symbolic link.`);
  const real = existsSync(absolute)
    ? realpathSync(absolute)
    : join(realpathSync(dirname(absolute)), basename(absolute));
  const root = realpathSync(resolve(ROOT));
  if (real === root || real.startsWith(root + sep)) throw new Error(`${label} must be outside the repository.`);
  return absolute;
}

function loadPack(file) {
  return JSON.parse(readFileSync(resolve(ROOT, 'src/app/i18n', file), 'utf8'));
}

export async function main(argv, env, fetchImpl = fetch) {
  const args = parseArgs(argv);
  const mode = args.mode;
  if (mode !== 'benchmark' && mode !== 'check') throw new Error('--mode must be benchmark or check.');
  if (args.model === undefined) throw new Error('--model is required.');
  if (args.ledger === undefined) throw new Error('--ledger is required.');
  if (args.out === undefined) throw new Error('--out is required.');
  const budgetUsd = args.budget === undefined ? DEFAULT_BUDGET_USD : Number(args.budget);
  if (!Number.isFinite(budgetUsd) || budgetUsd <= 0 || budgetUsd > DEFAULT_BUDGET_USD) {
    throw new Error(`--budget must be above 0 and at most ${DEFAULT_BUDGET_USD} USD (the cap of issue #169).`);
  }
  const apiKey = env.OPENAI_API_KEY;
  if (apiKey === undefined || apiKey === '') {
    throw new Error('OPENAI_API_KEY is not set. Set it in the environment. It is never written to a file.');
  }
  const price = priceFor(args.model);
  const ledgerPath = outsideRepo(args.ledger, '--ledger');
  const outPath = outsideRepo(args.out, '--out');

  const en = loadPack('en.json');
  const ja = loadPack('ja.json');
  const glossary = parseGlossary(readFileSync(resolve(ROOT, 'docs/i18n-glossary.md'), 'utf8'));

  const callModel = async (purpose, prompt) => {
    const estimateUsd =
      ((prompt.system.length + prompt.user.length) * price.inputPerMillion +
        MAX_OUTPUT_TOKENS * price.outputPerMillion) /
      1_000_000;
    checkBudget({ spentUsd: sumLedger(readLedger(ledgerPath)), estimateUsd, budgetUsd });
    const result = await callOpenAi({
      model: price.model,
      system: prompt.system,
      user: prompt.user,
      apiKey,
      fetchImpl,
    });
    const usage = result.usage ?? { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };
    // Without usage the pre-call estimate is recorded, so a failed call cannot understate the spend.
    const cost = result.usage === null ? estimateUsd : costUsd(result.usage, price);
    const recordedPurpose = result.usage === null ? `${purpose}-no-usage` : purpose;
    appendFileSync(
      ledgerPath,
      `${JSON.stringify(
        ledgerEntry({
          atJst: jstNow(),
          provider: 'openai',
          model: price.model,
          purpose: recordedPurpose,
          inputTokens: usage.inputTokens,
          cachedInputTokens: usage.cachedInputTokens,
          outputTokens: usage.outputTokens,
          costUsd: cost,
          priceSource: price.source,
          priceRetrieved: price.retrieved,
        }),
      )}\n`,
    );
    console.log(
      `call ${purpose}: ${usage.inputTokens} in, ${usage.cachedInputTokens} cached, ${usage.outputTokens} out, ${cost.toFixed(6)} USD`,
    );
    if (!result.ok) throw new ApiError(`${result.reason} The reply was not used. The call is in the ledger.`);
    return result.text;
  };

  if (mode === 'benchmark') {
    const items = benchmarkItems(en, ja, glossary);
    const text = await callModel('benchmark', buildPrompt(glossary, items));
    const verdicts = parseVerdicts(
      text,
      items.map((item) => item.key),
    );
    const result = benchmarkPasses(items, verdicts);
    const report = {
      mode,
      model: price.model,
      generatedAt: jstNow(),
      ...result,
      items: items.map((item) => ({
        key: item.key,
        seeded: item.seeded,
        kind: item.kind,
        verdict: verdicts.get(item.key)?.verdict,
        reason: verdicts.get(item.key)?.reason,
      })),
    };
    writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
    console.log(
      `benchmark ${result.passed ? 'PASSED' : 'FAILED'}: missed ${result.missed.length} of ${result.seededCount} seeded, ${result.falsePositives} correct pair(s) flagged`,
    );
    if (!result.passed) throw new Error('Benchmark failed. No pack check was run and no other model was tried.');
    return;
  }

  if (args['benchmark-report'] === undefined) throw new Error('--benchmark-report is required in check mode.');
  const benchmark = JSON.parse(readFileSync(args['benchmark-report'], 'utf8'));
  if (benchmark.mode !== 'benchmark' || benchmark.passed !== true || benchmark.model !== price.model) {
    throw new Error('The benchmark report does not show a pass for this model. Run the benchmark first.');
  }
  const enKeys = Object.keys(en);
  const notInJa = enKeys.filter((key) => typeof ja[key] !== 'string');
  const notInEn = Object.keys(ja).filter((key) => en[key] === undefined);
  if (notInJa.length > 0 || notInEn.length > 0) throw new Error('ja.json keys do not match en.json keys.');
  const batchSize = args['batch-size'] === undefined ? BATCH_SIZE : Number(args['batch-size']);
  const verdicts = new Map();
  for (const [index, keys] of buildBatches(enKeys, batchSize).entries()) {
    const items = keys.map((key) => ({ key, en: en[key], ja: ja[key] }));
    const text = await callModel(`factcheck-batch-${index + 1}`, buildPrompt(glossary, items));
    for (const [key, value] of parseVerdicts(text, keys)) verdicts.set(key, value);
  }
  const ok = [...verdicts.values()].filter((v) => v.verdict === 'ok').length;
  const report = {
    mode,
    model: price.model,
    generatedAt: jstNow(),
    total: verdicts.size,
    ok,
    mismatch: verdicts.size - ok,
    verdicts: Object.fromEntries(verdicts),
  };
  writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`fact-check done: ${ok} ok, ${verdicts.size - ok} mismatch of ${verdicts.size} keys`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2), process.env).catch((error) => {
    console.error(`i18n-factcheck: ${error.message}`);
    process.exitCode = 1;
  });
}
