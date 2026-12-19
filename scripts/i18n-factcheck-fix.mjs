#!/usr/bin/env node
// Issue #169: the fix step of the Japanese pack fact-check. Gemini writes the corrected Japanese for the keys that GPT
// flagged as mismatch; this script only sends, checks and applies those texts. Claude does not write the public text.
// This is a development script. It is not part of the app and does not run in a Worker.
//
//   node scripts/i18n-factcheck-fix.mjs --report <check report> --model <gemini id> --ledger <file> --out <file>
//
// The key is read from GEMINI_API_KEY only. It is never printed and never written to the ledger or a log.
// If any proposal fails a check, nothing is written to ja.json and the run stops with an explicit error.
import { appendFileSync, existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkBudget, ledgerEntry, parseGlossary, readLedger, sumLedger, transportFailure } from './i18n-factcheck.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_BUDGET_USD = 0.1;
const DEFAULT_BATCH_SIZE = 20;
const MAX_OUTPUT_TOKENS = 4000;

// Unit prices in USD per 1 million tokens, from the official Gemini API pricing page, retrieved on the date shown.
// Standard tier, paid, text input and output (output includes thinking tokens).
export const GEMINI_PRICE_TABLE = {
  'gemini-3.1-flash-lite': {
    inputPerMillion: 0.25,
    outputPerMillion: 1.5,
    source: 'https://ai.google.dev/gemini-api/docs/pricing',
    retrieved: '2026-12-16',
    tier: 'standard, paid, text',
  },
};

const SYSTEM_PROMPT = [
  'You write the Japanese text of a software user interface from its English source.',
  'Keep the meaning of the English exactly. Add no claim, promise, guarantee, number, or condition that the English',
  'does not have. Keep every placeholder such as {name} exactly as it is.',
  'Use the glossary Japanese term whenever the English uses a glossary term.',
  'Each item may carry a reviewer note that says what was wrong with the current Japanese. Fix that point and nothing else.',
  'Use no emoji.',
  'Reply with JSON only: an object that maps each given key to its new Japanese text.',
].join(' ');

export function placeholdersOf(text) {
  return [...text.matchAll(/\{[A-Za-z0-9_.]+\}/g)].map((match) => match[0]).sort();
}

// Returns the list of problems with a proposed Japanese text. An empty list means the text may be applied.
export function validateProposal(en, proposed) {
  if (typeof proposed !== 'string') return ['the proposal is not a string'];
  const problems = [];
  if (proposed.trim() === '') problems.push('the proposal is empty');
  if (/\p{Extended_Pictographic}/u.test(proposed)) problems.push('the proposal contains an emoji');
  if (JSON.stringify(placeholdersOf(en)) !== JSON.stringify(placeholdersOf(proposed))) {
    problems.push('the placeholders differ from the English text');
  }
  return problems;
}

// Writes the accepted texts into the pack, keeping the key order of the file. Returns the keys that were set.
export function applyProposals(jaPath, proposals) {
  const pack = JSON.parse(readFileSync(jaPath, 'utf8'));
  const keys = Object.keys(proposals);
  for (const key of keys) {
    if (!Object.hasOwn(pack, key)) throw new Error(`Key ${key} is not in the Japanese pack.`);
    pack[key] = proposals[key];
  }
  writeFileSync(jaPath, `${JSON.stringify(pack, null, 2)}\n`);
  return keys;
}

// Writes the report first, then changes the Japanese pack. A report that cannot be written leaves the pack as it was
// (issue #184). Returns the keys that were set.
export function writeReportThenApply({ jaPath, outPath, report, proposals }) {
  writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
  return applyProposals(jaPath, proposals);
}

export function buildFixPrompt(glossary, items) {
  const terms = glossary.map((row) => `- ${row.english} => ${row.japanese}`).join('\n');
  const list = JSON.stringify(
    items.map(({ key, en, ja, note }) => ({ key, en, currentJa: ja, reviewerNote: note })),
    null,
    1,
  );
  return { system: SYSTEM_PROMPT, user: `Glossary (English => Japanese):\n${terms}\n\nItems:\n${list}` };
}

// Returns the outcome instead of throwing; usage is null when the provider reported none.
export async function callGemini({ model, apiKey, system, user, fetchImpl = fetch }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { responseMimeType: 'application/json', maxOutputTokens: MAX_OUTPUT_TOKENS },
      }),
    });
  } catch (error) {
    return transportFailure(error);
  }
  if (!response.ok) return { ok: false, reason: `Gemini returned HTTP ${response.status}.`, text: '', usage: null };
  let data;
  try {
    data = await response.json();
  } catch {
    return { ok: false, reason: 'Gemini returned a reply that is not JSON.', text: '', usage: null };
  }
  const meta = data.usageMetadata;
  const usage =
    meta === undefined
      ? null
      : {
          inputTokens: meta.promptTokenCount ?? 0,
          outputTokens: (meta.candidatesTokenCount ?? 0) + (meta.thoughtsTokenCount ?? 0),
        };
  const candidate = data.candidates?.[0];
  const text = (candidate?.content?.parts ?? []).map((part) => part.text ?? '').join('');
  if (text === '') return { ok: false, reason: 'Gemini returned no text.', text: '', usage };
  if (candidate.finishReason !== 'STOP') {
    return { ok: false, reason: `Gemini stopped early (finishReason ${candidate.finishReason}).`, text: '', usage };
  }
  return { ok: true, reason: '', text, usage };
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

function jstNow(now = new Date()) {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().replace('Z', '+09:00');
}

export async function main(argv, env, fetchImpl = fetch) {
  const args = parseArgs(argv);
  for (const name of ['report', 'model', 'ledger', 'out']) {
    if (args[name] === undefined) throw new Error(`--${name} is required.`);
  }
  const price = GEMINI_PRICE_TABLE[args.model];
  if (price === undefined) {
    throw new Error(`No unit price is recorded for model "${args.model}". Add its official price and source first.`);
  }
  const budgetUsd = args.budget === undefined ? DEFAULT_BUDGET_USD : Number(args.budget);
  if (!Number.isFinite(budgetUsd) || budgetUsd <= 0 || budgetUsd > DEFAULT_BUDGET_USD) {
    throw new Error(`--budget must be above 0 and at most ${DEFAULT_BUDGET_USD} USD (the cap of issue #169).`);
  }
  const batchSize = args['batch-size'] === undefined ? DEFAULT_BATCH_SIZE : Number(args['batch-size']);
  if (!Number.isInteger(batchSize) || batchSize < 1) throw new Error('--batch-size must be a positive integer.');
  const apiKey = env.GEMINI_API_KEY;
  if (apiKey === undefined || apiKey === '') {
    throw new Error('GEMINI_API_KEY is not set. Set it in the environment. It is never written to a file.');
  }
  const ledgerPath = outsideRepo(args.ledger, '--ledger');
  const outPath = outsideRepo(args.out, '--out');
  const report = JSON.parse(readFileSync(args.report, 'utf8'));
  if (report.mode !== 'check') throw new Error('--report must be a fact-check report (mode check).');

  const en = JSON.parse(readFileSync(resolve(ROOT, 'src/app/i18n/en.json'), 'utf8'));
  const jaPath = resolve(ROOT, 'src/app/i18n/ja.json');
  const ja = JSON.parse(readFileSync(jaPath, 'utf8'));
  const glossary = parseGlossary(readFileSync(resolve(ROOT, 'docs/i18n-glossary.md'), 'utf8'));

  // --skip lists keys that are not sent to Gemini (for example a product name that must stay in English). They are
  // reported by the caller instead of being rewritten.
  const skip = new Set(args.skip === undefined ? [] : args.skip.split(',').filter((key) => key !== ''));
  const flagged = Object.entries(report.verdicts)
    .filter(([key, value]) => value.verdict === 'mismatch' && !skip.has(key))
    .map(([key, value]) => ({ key, note: value.reason }));
  if (flagged.length === 0) {
    console.log('fix: no mismatch in the report. Nothing was changed.');
    return;
  }
  for (const { key } of flagged) {
    if (!Object.hasOwn(en, key) || !Object.hasOwn(ja, key)) throw new Error(`Flagged key ${key} is not in both packs.`);
  }

  const proposals = {};
  const log = [];
  for (let start = 0; start < flagged.length; start += batchSize) {
    const batch = flagged.slice(start, start + batchSize);
    const items = batch.map(({ key, note }) => ({ key, en: en[key], ja: ja[key], note }));
    const prompt = buildFixPrompt(glossary, items);
    const estimateUsd =
      ((prompt.system.length + prompt.user.length) * price.inputPerMillion +
        MAX_OUTPUT_TOKENS * price.outputPerMillion) /
      1_000_000;
    checkBudget({ spentUsd: sumLedger(readLedger(ledgerPath)), estimateUsd, budgetUsd });
    const result = await callGemini({
      model: args.model,
      apiKey,
      system: prompt.system,
      user: prompt.user,
      fetchImpl,
    });
    const usage = result.usage ?? { inputTokens: 0, outputTokens: 0 };
    // Without usage the pre-call estimate is recorded, so a failed call cannot understate the spend.
    const cost =
      result.usage === null
        ? estimateUsd
        : (usage.inputTokens * price.inputPerMillion + usage.outputTokens * price.outputPerMillion) / 1_000_000;
    const recordedPurpose =
      result.usage === null ? `fix-batch-${start / batchSize + 1}-no-usage` : `fix-batch-${start / batchSize + 1}`;
    const text = result.text;
    appendFileSync(
      ledgerPath,
      `${JSON.stringify(
        ledgerEntry({
          atJst: jstNow(),
          provider: 'google',
          model: args.model,
          purpose: recordedPurpose,
          inputTokens: usage.inputTokens,
          cachedInputTokens: 0,
          outputTokens: usage.outputTokens,
          costUsd: cost,
          priceSource: price.source,
          priceRetrieved: price.retrieved,
        }),
      )}\n`,
    );
    console.log(
      `call fix-batch-${start / batchSize + 1}: ${usage.inputTokens} in, ${usage.outputTokens} out, ${cost.toFixed(6)} USD`,
    );

    if (!result.ok) throw new Error(`${result.reason} Nothing was applied. The call is in the ledger.`);
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('Gemini reply is not valid JSON. Nothing was applied.');
    }
    for (const { key } of batch) {
      const proposed = data?.[key];
      const problems = validateProposal(en[key], proposed);
      if (problems.length > 0) {
        throw new Error(`Proposal for ${key} rejected (${problems.join('; ')}). Nothing was applied.`);
      }
      proposals[key] = proposed;
      log.push({ key, before: ja[key], after: proposed });
    }
  }

  const applied = writeReportThenApply({
    jaPath,
    outPath,
    report: { model: args.model, generatedAt: jstNow(), changed: log },
    proposals,
  });
  console.log(`fix: ${applied.length} key(s) updated in ja.json`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2), process.env).catch((error) => {
    console.error(`i18n-factcheck-fix: ${error.message}`);
    process.exitCode = 1;
  });
}
