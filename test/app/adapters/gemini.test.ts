import { describe, expect, it } from 'vitest';
import rawBannedPhrases from '../../../config/banned-phrases.json';
import rawGemini from '../../../config/gemini.json';
import rawRules from '../../../config/rules.json';
import {
  createGeminiAdapter,
  type DraftAttempt,
  GeminiError,
  type GeminiConfig,
  parseGeminiConfig,
} from '../../../src/app/adapters/gemini';
import { GEMINI_MODEL_NAME_PATTERN } from '../../../src/app/byok/gemini-model-name';
import { draftWithVerification, type DraftOutcome } from '../../../src/app/routes/ai-draft';
import { summarizeWithVerification, type SummaryOutcome } from '../../../src/app/routes/ai-summary';
import { ConfigError, loadBannedPhrases, loadRules } from '../../../src/core/config';
import type { ByokCredential, MessageDrafter, WeeklyNarrativeWriter } from '../../../src/core/ports';
import type { ValidationContext } from '../../../src/core/validate';
import {
  OBSERVATION_ITEM_IDS,
  type Diagnosis,
  type DraftChannel,
  type DraftResult,
  type Observation,
  type ObservationSet,
  type SenderProfile,
  type WeeklyAggregates,
} from '../../../src/core/types';

const KEY = 'SECRET-KEY-VALUE-0123456789';
const MODEL = 'gemini-test-model';
const CREDENTIAL: ByokCredential = { provider: 'gemini', modelName: MODEL, apiKey: KEY };
const RULES = loadRules(rawRules);
const BANNED = loadBannedPhrases(rawBannedPhrases);
const TRADE_NAME = 'テスト美容室';
const ADDRESSEE = `${TRADE_NAME} ご担当者様`;
const OPT_OUT_URL = 'https://opt.example.jp/stop/0123456789abcdef0123456789abcdef';
const SENDER: SenderProfile = {
  businessName: 'テスト株式会社',
  addressOrSourceUrl: 'https://example.com/company',
  contactUrl: 'https://example.com/contact',
};
const CHANNEL: DraftChannel = 'contact_form';
const ALLOWED_HOST = 'https://generativelanguage.googleapis.com/';

type Call = { url: string; init: RequestInit };

/** Scripted fetch: each call takes the next response. Records every call; never reaches the network. */
function scriptedFetch(responses: Array<(init: RequestInit) => Response | Promise<Response>>) {
  const calls: Call[] = [];
  const fetchImpl = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    const next = responses[calls.length - 1];
    if (next === undefined) throw new Error('unexpected extra fetch call');
    return Promise.resolve(next(init ?? {}));
  };
  return { calls, fetchImpl: fetchImpl as typeof fetch };
}

function geminiOk(text: string): Response {
  return Response.json({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] });
}

function geminiStatus(status: number): Response {
  return new Response(`upstream said ${KEY}`, { status });
}

const DRAFT_JSON = JSON.stringify({
  body: `${ADDRESSEE}\n\nこんにちは。\n${OPT_OUT_URL}`,
  claims: [{ sentence: '予約が見つかりにくい', itemId: 'D1', figure: null }],
});

function config(overrides: Partial<GeminiConfig> = {}): GeminiConfig {
  return { ...parseGeminiConfig(rawGemini), ...overrides };
}

function confirmed<V>(value: V): Observation<V> {
  return { status: 'confirmed', value, evidenceUrl: 'https://maps.example.jp/store/1', observedOn: '2026-12-01' };
}

function observations(): ObservationSet {
  return Object.fromEntries(OBSERVATION_ITEM_IDS.map((id) => [id, { status: 'unconfirmed' }])) as ObservationSet;
}

const DIAGNOSIS: Diagnosis = {
  industry: 'hair_salon',
  diagnosedOn: '2026-12-10',
  validUntil: '2027-01-09',
  axes: {
    discovery: { axis: 'discovery', severity: 'none', evidence: [] },
    selection: { axis: 'selection', severity: 'none', evidence: [] },
    action: { axis: 'action', severity: 'none', evidence: [] },
    return: { axis: 'return', severity: 'none', evidence: [] },
  },
  fit: { status: 'fit', primaryAxis: 'discovery' },
};

function draftRequest(): DraftAttempt {
  return {
    tradeName: TRADE_NAME,
    addresseeLine: ADDRESSEE,
    observations: observations(),
    diagnosis: DIAGNOSIS,
    primaryAxis: 'discovery',
    services: [{ id: 's1', axis: 'discovery', priority: 1, description: 'Listing support' }],
    channel: CHANNEL,
    sender: SENDER,
    charLimit: RULES.messageLimits[CHANNEL],
    calculatedFigures: {},
  };
}

const VALIDATION: ValidationContext = {
  observations: observations(),
  primaryAxis: 'discovery',
  channel: CHANNEL,
  sender: SENDER,
  tradeName: TRADE_NAME,
  optOutUrl: OPT_OUT_URL,
};

const AGGREGATES = {
  newLeads: 5,
  excludedByReason: {},
  hqRoute: 0,
  notFitByReason: {},
  sentByChannel: {},
  followUps: 0,
  repliesByIntent: {},
  meetingsSet: 0,
  meetingsHeld: 0,
  outcomes: {},
  lostByReason: {},
  stopRequests: 0,
  declines: 0,
  leadsByState: {},
  primaryAxisCounts: {},
} as unknown as WeeklyAggregates;

const LIMITS = { summaryMinSentences: 3, summaryMaxSentences: 5 };

describe('Gemini adapter: transport and key handling', () => {
  it('sends the key only in the request header, never in the URL or body', async () => {
    const { calls, fetchImpl } = scriptedFetch([() => geminiOk(DRAFT_JSON)]);
    const adapter = createGeminiAdapter({ config: config(), fetch: fetchImpl });
    const result = await adapter.draft(draftRequest(), CREDENTIAL);

    expect(result.ok).toBe(true);
    const call = calls[0];
    if (call === undefined) throw new Error('no call recorded');
    expect(call.url.startsWith(`${ALLOWED_HOST}v1beta/models/${MODEL}:generateContent`)).toBe(true);
    expect(call.url.includes(KEY)).toBe(false);
    expect(String(call.init.body).includes(KEY)).toBe(false);
    const headers = call.init.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe(KEY);
  });

  it('returns a parsed draft with its claims on success', async () => {
    const text = JSON.stringify({
      body: `${ADDRESSEE}\n\n${OPT_OUT_URL}`,
      claims: [{ sentence: '予約が見つかりにくい', itemId: 'D1', figure: null }],
    });
    const { fetchImpl } = scriptedFetch([() => geminiOk(text)]);
    const result = await createGeminiAdapter({ config: config(), fetch: fetchImpl }).draft(draftRequest(), CREDENTIAL);
    expect(result).toEqual({
      ok: true,
      value: {
        body: `${ADDRESSEE}\n\n${OPT_OUT_URL}`,
        claims: [{ sentence: '予約が見つかりにくい', itemId: 'D1', figure: null }],
      },
    });
  });

  it('returns a summary text on success', async () => {
    const { fetchImpl } = scriptedFetch([() => geminiOk(JSON.stringify({ summary: '今週は5件でした。' }))]);
    const result = await createGeminiAdapter({ config: config(), fetch: fetchImpl }).summarize(AGGREGATES, CREDENTIAL);
    expect(result).toEqual({ ok: true, value: '今週は5件でした。' });
  });

  it('returns key_missing without any network call when the key is blank', async () => {
    const { calls, fetchImpl } = scriptedFetch([]);
    const adapter = createGeminiAdapter({ config: config(), fetch: fetchImpl });
    const result = await adapter.draft(draftRequest(), { ...CREDENTIAL, apiKey: '   ' });
    expect(result).toEqual({ ok: false, failure: 'key_missing' });
    expect(calls).toHaveLength(0);
  });

  it('returns unsupported_model without a network call when the model name is not well-formed', async () => {
    const { calls, fetchImpl } = scriptedFetch([]);
    const adapter = createGeminiAdapter({ config: config(), fetch: fetchImpl });
    const result = await adapter.summarize(AGGREGATES, { ...CREDENTIAL, modelName: 'x/../../evil' });
    expect(result).toEqual({ ok: false, failure: 'unsupported_model' });
    expect(calls).toHaveLength(0);
  });

  it.each([
    [400, 'provider_error'],
    [401, 'auth_failed'],
    [403, 'auth_failed'],
    [404, 'unsupported_model'],
    [429, 'quota_exceeded'],
    [500, 'provider_error'],
    [503, 'provider_error'],
  ] as const)('maps HTTP %i to %s and makes exactly one call (no retry, no fallback)', async (status, failure) => {
    const { calls, fetchImpl } = scriptedFetch([() => geminiStatus(status)]);
    const result = await createGeminiAdapter({ config: config(), fetch: fetchImpl }).draft(draftRequest(), CREDENTIAL);
    expect(result).toEqual({ ok: false, failure });
    expect(calls).toHaveLength(1);
  });

  it('maps a timeout to provider_error by aborting the request signal', async () => {
    const hangingFetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('timed out', 'TimeoutError')));
      })) as typeof fetch;
    const adapter = createGeminiAdapter({ config: config({ timeoutMs: 5 }), fetch: hangingFetch });
    const result = await adapter.summarize(AGGREGATES, CREDENTIAL);
    expect(result).toEqual({ ok: false, failure: 'provider_error' });
  });

  it('maps a network failure to provider_error', async () => {
    const failingFetch = (() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch;
    const result = await createGeminiAdapter({ config: config(), fetch: failingFetch }).summarize(
      AGGREGATES,
      CREDENTIAL,
    );
    expect(result).toEqual({ ok: false, failure: 'provider_error' });
  });

  it.each([
    ['no candidates', () => Response.json({ candidates: [] })],
    ['non-JSON text', () => geminiOk('not json')],
    [
      'unknown itemId',
      () => geminiOk(JSON.stringify({ body: 'x', claims: [{ sentence: 'x', itemId: 'Z9', figure: null }] })),
    ],
    [
      'figure as string',
      () => geminiOk(JSON.stringify({ body: 'x', claims: [{ sentence: 'x', itemId: 'D1', figure: '3' }] })),
    ],
    ['body missing', () => geminiOk(JSON.stringify({ claims: [] }))],
  ])('treats invalid output (%s) as provider_error', async (_label, respond) => {
    const { fetchImpl } = scriptedFetch([respond]);
    const result = await createGeminiAdapter({ config: config(), fetch: fetchImpl }).draft(draftRequest(), CREDENTIAL);
    expect(result).toEqual({ ok: false, failure: 'provider_error' });
  });

  it('never leaks the key into any returned value or thrown error', async () => {
    const outcomes: unknown[] = [];
    for (const status of [400, 401, 404, 429, 500]) {
      const { fetchImpl } = scriptedFetch([() => geminiStatus(status)]);
      outcomes.push(
        await createGeminiAdapter({ config: config(), fetch: fetchImpl }).draft(draftRequest(), CREDENTIAL),
      );
    }
    const networkDown = (() => Promise.reject(new TypeError(`bad header ${KEY}`))) as typeof fetch;
    outcomes.push(
      await createGeminiAdapter({ config: config(), fetch: networkDown }).summarize(AGGREGATES, CREDENTIAL),
    );
    expect(JSON.stringify(outcomes).includes(KEY)).toBe(false);
  });

  it('GeminiError carries only a code, not the key or upstream text', () => {
    const error = new GeminiError('auth_failed');
    expect(error.message.includes(KEY)).toBe(false);
    expect(error.code).toBe('auth_failed');
  });
});

describe('Gemini config loader', () => {
  it('parses config/gemini.json', () => {
    const parsed = parseGeminiConfig(rawGemini);
    expect(parsed.endpointBase).toBe('https://generativelanguage.googleapis.com/v1beta');
    expect(parsed.timeoutMs).toBe(30000);
    expect(GEMINI_MODEL_NAME_PATTERN.test(MODEL)).toBe(true);
  });

  it('rejects a non-HTTPS endpoint and a missing prompt explicitly', () => {
    expect(() => parseGeminiConfig({ ...rawGemini, endpointBase: 'http://example.com' })).toThrow(ConfigError);
    expect(() => parseGeminiConfig({ ...rawGemini, prompts: { draft: 'x', summary: 'y' } })).toThrow(ConfigError);
  });

  it('only contacts Google in the bundled config', () => {
    expect(rawGemini.endpointBase.startsWith('https://generativelanguage.googleapis.com/')).toBe(true);
  });
});

describe('Gemini output and response limits (config)', () => {
  const SUMMARY_JSON = JSON.stringify({ summary: 'ok' });

  it('sends maxOutputTokens from config in the generation config', async () => {
    const { calls, fetchImpl } = scriptedFetch([() => geminiOk(SUMMARY_JSON)]);
    const adapter = createGeminiAdapter({ config: config({ maxOutputTokens: 321 }), fetch: fetchImpl });
    await adapter.summarize({} as WeeklyAggregates, CREDENTIAL);
    const body = JSON.parse(String(calls[0]?.init.body)) as { generationConfig: { maxOutputTokens: number } };
    expect(body.generationConfig.maxOutputTokens).toBe(321);
  });

  it('refuses a response larger than the configured cap as invalid output, without reading it as a result', async () => {
    const { fetchImpl } = scriptedFetch([() => geminiOk(`${SUMMARY_JSON}${' '.repeat(200)}`)]);
    const adapter = createGeminiAdapter({ config: config({ maxResponseBytes: 100 }), fetch: fetchImpl });
    expect(await adapter.summarize({} as WeeklyAggregates, CREDENTIAL)).toEqual({ ok: false, failure: 'provider_error' });
  });

  it('parses both limits from config/gemini.json and rejects a missing or non-positive value', () => {
    const parsed = parseGeminiConfig(rawGemini);
    expect(parsed.maxOutputTokens).toBeGreaterThan(0);
    expect(parsed.maxResponseBytes).toBeGreaterThan(0);
    expect(() => parseGeminiConfig({ ...rawGemini, maxOutputTokens: 0 })).toThrow(ConfigError);
    const { maxResponseBytes: _omitted, ...without } = rawGemini as Record<string, unknown>;
    expect(() => parseGeminiConfig(without)).toThrow(ConfigError);
  });
});

/** The request body the adapter sent: the prompt text, its JSON payload (after the last blank line) and the schema. */
function sentDraft(calls: Call[]): {
  prompt: string;
  payload: Record<string, unknown>;
  schema: { properties: { claims: { minItems?: number; maxItems?: number } } };
} {
  const call = calls[0];
  if (call === undefined) throw new Error('no call recorded');
  const body = JSON.parse(String(call.init.body)) as {
    contents: Array<{ parts: Array<{ text: string }> }>;
    generationConfig: { responseSchema: { properties: { claims: { minItems?: number; maxItems?: number } } } };
  };
  const prompt = body.contents[0]?.parts[0]?.text ?? '';
  const payload = JSON.parse(prompt.slice(prompt.lastIndexOf('\n\n') + 2)) as Record<string, unknown>;
  return { prompt, payload, schema: body.generationConfig.responseSchema };
}

const SERVICES_BOTH_AXES: DraftAttempt['services'] = [
  { id: 's1', axis: 'discovery', priority: 1, description: 'Listing support' },
  { id: 's2', axis: 'selection', priority: 2, description: 'Menu photo support' },
];

describe('F4 draft structure (requirements 5.1)', () => {
  it('sends only the service of the primary axis (4. 提案は主課題の軸のサービス定義)', async () => {
    const { calls, fetchImpl } = scriptedFetch([() => geminiOk(DRAFT_JSON)]);
    const request: DraftAttempt = { ...draftRequest(), services: SERVICES_BOTH_AXES };
    await createGeminiAdapter({ config: config(), fetch: fetchImpl }).draft(request, CREDENTIAL);
    expect(sentDraft(calls).payload.services).toEqual([
      { id: 's1', axis: 'discovery', description: 'Listing support' },
    ]);
  });

  it('sends only the observations of the primary axis (3. 観察は主課題の軸について)', async () => {
    const { calls, fetchImpl } = scriptedFetch([() => geminiOk(DRAFT_JSON)]);
    const observed = {
      ...observations(),
      D1: { status: 'confirmed', value: 3, observedOn: '2026-12-01' },
      C1: { status: 'confirmed', value: 2, observedOn: '2026-12-01' },
    } as unknown as ObservationSet;
    const request: DraftAttempt = { ...draftRequest(), observations: observed };
    await createGeminiAdapter({ config: config(), fetch: fetchImpl }).draft(request, CREDENTIAL);
    expect(sentDraft(calls).payload.observations).toEqual([
      { itemId: 'D1', value: 3, observedOn: '2026-12-01', calculated: [] },
    ]);
  });

  // Issue 75: the prompt allows calculated values and observed dates, so the payload carries them.
  it('sends the observation date and the calculated values of each primary-axis observation', async () => {
    const { calls, fetchImpl } = scriptedFetch([() => geminiOk(DRAFT_JSON)]);
    const observed = {
      ...observations(),
      D4: { status: 'confirmed', value: '2026-11-01', observedOn: '2026-12-01' },
    } as unknown as ObservationSet;
    const request: DraftAttempt = { ...draftRequest(), observations: observed, calculatedFigures: { D4: [30] } };
    await createGeminiAdapter({ config: config(), fetch: fetchImpl }).draft(request, CREDENTIAL);
    expect(sentDraft(calls).payload.observations).toEqual([
      { itemId: 'D4', value: '2026-11-01', observedOn: '2026-12-01', calculated: [30] },
    ]);
  });

  it('constrains the claim list to one or two observation points in the output schema', async () => {
    const { calls, fetchImpl } = scriptedFetch([() => geminiOk(DRAFT_JSON)]);
    await createGeminiAdapter({ config: config(), fetch: fetchImpl }).draft(draftRequest(), CREDENTIAL);
    const { schema } = sentDraft(calls);
    expect(schema.properties.claims.minItems).toBe(1);
    expect(schema.properties.claims.maxItems).toBe(2);
  });

  it.each([
    ['no observation point', 0],
    ['three observation points', 3],
  ])('lets a draft with %s through so that F5 can check it (not invalid_output)', async (_label, count) => {
    const claims = Array.from({ length: count }, (_, index) => ({
      sentence: `point ${index}`,
      itemId: 'D1',
      figure: null,
    }));
    const { fetchImpl } = scriptedFetch([() => geminiOk(JSON.stringify({ body: 'x', claims }))]);
    const result = await createGeminiAdapter({ config: config(), fetch: fetchImpl }).draft(draftRequest(), CREDENTIAL);
    expect(result).toEqual({ ok: true, value: { body: 'x', claims } });
  });

  it('asks the model in the draft prompt for the 5.1 parts, including the name, the 15-30 minute request and the optional reply', async () => {
    const { calls, fetchImpl } = scriptedFetch([() => geminiOk(DRAFT_JSON)]);
    await createGeminiAdapter({ config: config(), fetch: fetchImpl }).draft(draftRequest(), CREDENTIAL);
    const { prompt } = sentDraft(calls);
    expect(prompt).toContain('sender.businessName');
    expect(prompt).toContain('one or two');
    expect(prompt).toContain('primaryAxis');
    expect(prompt).toContain('15 to 30 minute');
    expect(prompt).toContain('返信は任意');
  });
});

describe('F4 draft flow (requirements 5.2)', () => {
  function drafterReturning(results: DraftResult[]): MessageDrafter & { requests: DraftAttempt[] } {
    const requests: DraftAttempt[] = [];
    let index = 0;
    return {
      requests,
      draft(request: DraftAttempt) {
        requests.push(request);
        const value = results[index++];
        if (value === undefined) throw new Error('unexpected extra draft call');
        return Promise.resolve({ ok: true, value });
      },
    };
  }

  const POINT = '予約が見つかりにくい状況です。';
  const CLAIM_D1 = { sentence: POINT, itemId: 'D1' as const, figure: null };
  const proseBody = (addressee: string, intro: string) =>
    `${addressee}\n${intro}\n${POINT}\nオンラインで15〜30分のご説明をお願いできませんか。返信は任意です。\n${OPT_OUT_URL}`;
  const GOOD: DraftResult = { body: proseBody(ADDRESSEE, `${SENDER.businessName}です。`), claims: [CLAIM_D1] };
  const BAD: DraftResult = { body: proseBody('別の宛名', `${SENDER.businessName}です。`), claims: [CLAIM_D1] };

  function verify() {
    return {
      context: { ...VALIDATION, observations: { ...observations(), D1: confirmed<'yes'>('yes') } },
      rules: RULES,
      bannedPhrases: BANNED,
    };
  }

  it('returns usable on the first attempt when F5 passes', async () => {
    const drafter = drafterReturning([GOOD]);
    const outcome: DraftOutcome = await draftWithVerification(drafter, draftRequest(), CREDENTIAL, verify());
    expect(outcome).toEqual({ status: 'usable', draft: GOOD, attempts: 1 });
    expect(drafter.requests).toHaveLength(1);
  });

  it('regenerates once with the violation list when F5 fails, then returns usable', async () => {
    const drafter = drafterReturning([BAD, GOOD]);
    const outcome = await draftWithVerification(drafter, draftRequest(), CREDENTIAL, verify());
    expect(outcome).toEqual({ status: 'usable', draft: GOOD, attempts: 2 });
    expect(drafter.requests[1]?.previousViolations).toEqual([{ rule: 'addressee' }]);
  });

  it('hands the draft with its violations to manual editing when the retry also fails', async () => {
    const drafter = drafterReturning([BAD, BAD]);
    const outcome = await draftWithVerification(drafter, draftRequest(), CREDENTIAL, verify());
    expect(outcome).toEqual({ status: 'manual_edit', draft: BAD, violations: [{ rule: 'addressee' }] });
    expect(drafter.requests).toHaveLength(2);
  });

  it.each([
    ['no observation point', [] as DraftResult['claims']],
    ['three observation points', [CLAIM_D1, CLAIM_D1, CLAIM_D1] as DraftResult['claims']],
  ])('a draft with %s fails F5, is regenerated once with the violation, and a second failure goes to manual editing', async (_label, claims) => {
    const wrongCount: DraftResult = { ...GOOD, claims };
    const drafter = drafterReturning([wrongCount, wrongCount]);
    const outcome = await draftWithVerification(drafter, draftRequest(), CREDENTIAL, verify());
    expect(outcome).toEqual({ status: 'manual_edit', draft: wrongCount, violations: [{ rule: 'claim_count' }] });
    expect(drafter.requests).toHaveLength(2);
    expect(drafter.requests[1]?.previousViolations).toEqual([{ rule: 'claim_count' }]);
  });

  it('recovers when the regenerated draft has the right number of observation points', async () => {
    const drafter = drafterReturning([{ ...GOOD, claims: [] }, GOOD]);
    const outcome = await draftWithVerification(drafter, draftRequest(), CREDENTIAL, verify());
    expect(outcome).toEqual({ status: 'usable', draft: GOOD, attempts: 2 });
  });

  it('stops with the explicit failure kind and does not retry a key or provider failure', async () => {
    const requests: DraftAttempt[] = [];
    const failing: MessageDrafter = {
      draft(request: DraftAttempt) {
        requests.push(request);
        return Promise.resolve({ ok: false, failure: 'auth_failed' as const });
      },
    };
    const outcome = await draftWithVerification(failing, draftRequest(), CREDENTIAL, verify());
    expect(outcome).toEqual({ status: 'failed', failure: 'auth_failed' });
    expect(requests).toHaveLength(1);
  });
});

describe('F9 summary flow (requirements 9)', () => {
  function writerReturning(texts: string[]): WeeklyNarrativeWriter & { calls: number } {
    const state = { calls: 0 };
    return {
      get calls() {
        return state.calls;
      },
      summarize() {
        const value = texts[state.calls++];
        if (value === undefined) throw new Error('unexpected extra summary call');
        return Promise.resolve({ ok: true, value });
      },
    };
  }

  const VALID = '今週は5件の新規登録がありました。接触は進んでいます。来週も継続します。';

  it('returns the summary when every number is an aggregate value', async () => {
    const writer = writerReturning([VALID]);
    const outcome: SummaryOutcome = await summarizeWithVerification(writer, AGGREGATES, CREDENTIAL, LIMITS);
    expect(outcome).toEqual({ status: 'summary', text: VALID, attempts: 1 });
    expect(writer.calls).toBe(1);
  });

  it('regenerates once when a number is not in the aggregates, then returns the summary', async () => {
    const invalid = '今週は99件でした。接触は進んでいます。来週も継続します。';
    const writer = writerReturning([invalid, VALID]);
    const outcome = await summarizeWithVerification(writer, AGGREGATES, CREDENTIAL, LIMITS);
    expect(outcome).toEqual({ status: 'summary', text: VALID, attempts: 2 });
  });

  it('returns no_summary when the regenerated text also fails verification', async () => {
    const invalid = '今週は99件でした。接触は進んでいます。来週も継続します。';
    const writer = writerReturning([invalid, invalid]);
    const outcome = await summarizeWithVerification(writer, AGGREGATES, CREDENTIAL, LIMITS);
    expect(outcome).toEqual({ status: 'no_summary', reason: 'invalid_summary' });
    expect(writer.calls).toBe(2);
  });

  it('returns no_summary with the key failure and does not retry', async () => {
    let calls = 0;
    const writer: WeeklyNarrativeWriter = {
      summarize() {
        calls++;
        return Promise.resolve({ ok: false, failure: 'key_missing' });
      },
    };
    const outcome = await summarizeWithVerification(writer, AGGREGATES, CREDENTIAL, LIMITS);
    expect(outcome).toEqual({ status: 'no_summary', reason: 'key_missing' });
    expect(calls).toBe(1);
  });
});
