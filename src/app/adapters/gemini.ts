// Gemini (BYOK) adapter for F4 (draft) and F9 (weekly summary). Requirements 5.2, 9, 11.3.
// The key arrives per call and is sent only in the x-goog-api-key header of that request.
// Errors carry a code only: never the key, the prompt, the reply text or upstream text.
// No retry and no fallback to another model or path happens here; failures are returned explicitly.
// Prompts and limits come from config/gemini.json. No module-level mutable state.
import { ConfigError } from '../../core/config';
import type {
  AiFailureKind,
  AiResult,
  ByokCredential,
  DraftRequest,
  MessageDrafter,
  WeeklyNarrativeWriter,
} from '../../core/ports';
import {
  AXES,
  OBSERVATION_ITEM_CATEGORY,
  OBSERVATION_ITEM_IDS,
  type Claim,
  type DraftResult,
  type ObservationItemId,
  type Violation,
  type WeeklyAggregates,
} from '../../core/types';

/**
 * A draft call. Carries the addressee line from config/rules.json, the values code calculates from the observations
 * (comparison median, ratio, days since the last post; core calculatedFiguresOf) and, on the retry only, the F5
 * violations.
 */
export interface DraftAttempt extends DraftRequest {
  readonly addresseeLine: string;
  readonly calculatedFigures: Partial<Record<ObservationItemId, readonly number[]>>;
  readonly previousViolations?: readonly Violation[];
}

export interface GeminiConfig {
  readonly endpointBase: string;
  readonly timeoutMs: number;
  /** Upper bound of generated tokens per call (generationConfig.maxOutputTokens). */
  readonly maxOutputTokens: number;
  /** Largest accepted response body in bytes; a larger one is invalid output. */
  readonly maxResponseBytes: number;
  readonly modelNamePattern: RegExp;
  readonly prompts: { readonly draft: string; readonly retry: string; readonly summary: string };
}

export type GeminiErrorCode =
  | 'key_missing'
  | 'unsupported_model'
  | 'auth_failed'
  | 'quota_exceeded'
  | 'timeout'
  | 'network'
  | 'http_error'
  | 'invalid_output';

/** Typed error raised inside the adapter. The message holds the code only. */
export class GeminiError extends Error {
  readonly code: GeminiErrorCode;

  constructor(code: GeminiErrorCode) {
    super(`GEMINI_${code.toUpperCase()}`);
    this.name = 'GeminiError';
    this.code = code;
  }
}

const FAILURE_OF: Readonly<Record<GeminiErrorCode, AiFailureKind>> = {
  key_missing: 'key_missing',
  unsupported_model: 'unsupported_model',
  auth_failed: 'auth_failed',
  quota_exceeded: 'quota_exceeded',
  timeout: 'provider_error',
  network: 'provider_error',
  http_error: 'provider_error',
  invalid_output: 'provider_error',
};

/** Observation points per draft: one or two (requirements 5.1, item 3). */
const MIN_CLAIMS = 1;
const MAX_CLAIMS = 2;

const DRAFT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    body: { type: 'STRING' },
    claims: {
      type: 'ARRAY',
      minItems: MIN_CLAIMS,
      maxItems: MAX_CLAIMS,
      items: {
        type: 'OBJECT',
        properties: {
          sentence: { type: 'STRING' },
          itemId: { type: 'STRING', enum: [...OBSERVATION_ITEM_IDS] },
          figure: { type: 'NUMBER', nullable: true },
        },
        required: ['sentence', 'itemId', 'figure'],
      },
    },
  },
  required: ['body', 'claims'],
};

const SUMMARY_SCHEMA = {
  type: 'OBJECT',
  properties: { summary: { type: 'STRING' } },
  required: ['summary'],
};

export interface GeminiAdapterOptions {
  readonly config: GeminiConfig;
  readonly fetch: typeof fetch;
}

export type GeminiAdapter = MessageDrafter & WeeklyNarrativeWriter;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalidOutput(): never {
  throw new GeminiError('invalid_output');
}

function isTimeoutError(error: unknown): boolean {
  return isRecord(error) && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

function codeForStatus(status: number): GeminiErrorCode | null {
  if (status >= 200 && status < 300) return null;
  if (status === 401 || status === 403) return 'auth_failed';
  if (status === 404) return 'unsupported_model';
  if (status === 429) return 'quota_exceeded';
  return 'http_error';
}

/** Text of the first candidate part, or invalid_output. */
function textOf(payload: unknown): string {
  if (!isRecord(payload) || !Array.isArray(payload.candidates)) return invalidOutput();
  const first: unknown = payload.candidates[0];
  if (!isRecord(first) || !isRecord(first.content)) return invalidOutput();
  const parts: unknown = first.content.parts;
  const part: unknown = Array.isArray(parts) ? parts[0] : undefined;
  if (!isRecord(part) || typeof part.text !== 'string') return invalidOutput();
  return part.text;
}

function parseJsonObject(text: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return invalidOutput();
  }
  return isRecord(value) ? value : invalidOutput();
}

function isObservationItemId(value: unknown): value is ObservationItemId {
  return typeof value === 'string' && (OBSERVATION_ITEM_IDS as readonly string[]).includes(value);
}

function claimOf(value: unknown): Claim {
  if (!isRecord(value) || typeof value.sentence !== 'string' || !isObservationItemId(value.itemId)) {
    return invalidOutput();
  }
  const raw = value.figure;
  let figure: number | null;
  if (raw === null) figure = null;
  else if (typeof raw === 'number' && Number.isFinite(raw)) figure = raw;
  else return invalidOutput();
  return { sentence: value.sentence, itemId: value.itemId, figure };
}

/** Parses the structured draft output. Anything outside the schema is invalid_output. */
export function parseDraftOutput(text: string): DraftResult {
  const record = parseJsonObject(text);
  if (typeof record.body !== 'string' || !Array.isArray(record.claims)) return invalidOutput();
  return { body: record.body, claims: record.claims.map(claimOf) };
}

function parseSummaryOutput(text: string): string {
  const summary = parseJsonObject(text).summary;
  return typeof summary === 'string' && summary.trim() !== '' ? summary : invalidOutput();
}

/** Validates the raw config/gemini.json value. Missing or invalid values throw ConfigError. */
export function parseGeminiConfig(raw: unknown): GeminiConfig {
  if (!isRecord(raw)) throw new ConfigError('type', '$');
  const endpoint = raw.endpointBase;
  if (typeof endpoint !== 'string') throw new ConfigError('type', 'endpointBase');
  if (!endpoint.startsWith('https://')) throw new ConfigError('format', 'endpointBase');
  const timeoutMs = raw.timeoutMs;
  if (typeof timeoutMs !== 'number') throw new ConfigError('type', 'timeoutMs');
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) throw new ConfigError('range', 'timeoutMs');
  const positiveInteger = (key: 'maxOutputTokens' | 'maxResponseBytes'): number => {
    const value = raw[key];
    if (value === undefined) throw new ConfigError('missing', key);
    if (typeof value !== 'number') throw new ConfigError('type', key);
    if (!Number.isInteger(value) || value <= 0) throw new ConfigError('range', key);
    return value;
  };
  const maxOutputTokens = positiveInteger('maxOutputTokens');
  const maxResponseBytes = positiveInteger('maxResponseBytes');
  const pattern = raw.modelNamePattern;
  if (typeof pattern !== 'string') throw new ConfigError('type', 'modelNamePattern');
  let modelNamePattern: RegExp;
  try {
    modelNamePattern = new RegExp(pattern);
  } catch {
    throw new ConfigError('format', 'modelNamePattern');
  }
  const prompts = raw.prompts;
  if (!isRecord(prompts)) throw new ConfigError('type', 'prompts');
  const text = (key: 'draft' | 'retry' | 'summary'): string => {
    const value = prompts[key];
    if (value === undefined) throw new ConfigError('missing', `prompts.${key}`);
    if (typeof value !== 'string' || value.trim() === '') throw new ConfigError('type', `prompts.${key}`);
    return value;
  };
  return {
    endpointBase: endpoint.replace(/\/+$/, ''),
    timeoutMs,
    maxOutputTokens,
    maxResponseBytes,
    modelNamePattern,
    prompts: { draft: text('draft'), retry: text('retry'), summary: text('summary') },
  };
}

function draftPrompt(request: DraftAttempt, config: GeminiConfig): string {
  const { diagnosis } = request;
  const payload = {
    addresseeLine: request.addresseeLine,
    tradeName: request.tradeName,
    channel: request.channel,
    charLimit: request.charLimit,
    primaryAxis: request.primaryAxis,
    diagnosis: {
      industry: diagnosis.industry,
      fit: diagnosis.fit,
      axes: AXES.map((axis) => ({
        axis,
        severity: diagnosis.axes[axis].severity,
        evidence: diagnosis.axes[axis].evidence,
      })),
    },
    // Observation points (3) and the proposal (4) both concern the primary axis only.
    observations: OBSERVATION_ITEM_IDS.flatMap((itemId) => {
      const observation = request.observations[itemId];
      if (OBSERVATION_ITEM_CATEGORY[itemId] !== request.primaryAxis) return [];
      if (observation.status !== 'confirmed') return [];
      // The prompt allows observed dates and calculated values only, so both are given here.
      return [
        {
          itemId,
          value: observation.value,
          observedOn: observation.observedOn,
          calculated: request.calculatedFigures[itemId] ?? [],
        },
      ];
    }),
    services: request.services
      .filter((service) => service.axis === request.primaryAxis)
      .map(({ id, axis, description }) => ({ id, axis, description })),
    sender: request.sender,
    previousViolations: request.previousViolations ?? [],
  };
  const retry = request.previousViolations !== undefined && request.previousViolations.length > 0;
  return [config.prompts.draft, retry ? config.prompts.retry : '', JSON.stringify(payload)]
    .filter((part) => part !== '')
    .join('\n\n');
}

function summaryPrompt(aggregates: WeeklyAggregates, config: GeminiConfig): string {
  return `${config.prompts.summary}\n\n${JSON.stringify({ aggregates })}`;
}

/** Runs one call. Explicit GeminiError results become failure kinds; other errors are rethrown. */
async function settle<T>(work: () => Promise<T>): Promise<AiResult<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    if (error instanceof GeminiError) return { ok: false, failure: FAILURE_OF[error.code] };
    throw error;
  }
}

export function createGeminiAdapter(options: GeminiAdapterOptions): GeminiAdapter {
  const { config } = options;

  async function generate(credential: ByokCredential, prompt: string, schema: object): Promise<string> {
    if (credential.apiKey.trim() === '') throw new GeminiError('key_missing');
    if (!config.modelNamePattern.test(credential.modelName)) throw new GeminiError('unsupported_model');

    const url = `${config.endpointBase}/models/${credential.modelName}:generateContent`;
    let response: Response;
    try {
      response = await options.fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': credential.apiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: schema,
            maxOutputTokens: config.maxOutputTokens,
          },
        }),
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch (error) {
      throw new GeminiError(isTimeoutError(error) ? 'timeout' : 'network');
    }

    const failed = codeForStatus(response.status);
    if (failed !== null) throw new GeminiError(failed);

    let payload: unknown;
    try {
      const bodyText = await response.text();
      if (new TextEncoder().encode(bodyText).byteLength > config.maxResponseBytes) invalidOutput();
      payload = JSON.parse(bodyText);
    } catch (error) {
      if (error instanceof GeminiError) throw error;
      throw new GeminiError(isTimeoutError(error) ? 'timeout' : 'invalid_output');
    }
    return textOf(payload);
  }

  return {
    draft: (request: DraftAttempt, credential) =>
      settle(async () => parseDraftOutput(await generate(credential, draftPrompt(request, config), DRAFT_SCHEMA))),
    summarize: (aggregates, credential) =>
      settle(async () =>
        parseSummaryOutput(await generate(credential, summaryPrompt(aggregates, config), SUMMARY_SCHEMA)),
      ),
  };
}
