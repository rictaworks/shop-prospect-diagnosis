// Jev (TypeSafe System One) reply classifier for F7, BYOK (requirements 7, 11.3, 14.2).
// One call carries a Choice question (intent) and a Noul question (stop request) together.
// The key arrives per call from the browser. It is sent only in the Authorization header and is
// never stored, logged or echoed. The reply text is sent as `state` and is not kept.
// Failures are returned as explicit AiResult failures. There is no retry on another model or path.
import type { AiFailureKind, AiResult, ByokCredential, ReplyClassifier, ReplyClassifierOutput } from '../../core/ports';
import { REPLY_INTENTS, type ReplyIntent } from '../../core/types';
import jevQuestionMessages from '../../../config/jev-questions.json';

/** Model pinned by requirements 7 and 11.3. Aliases such as jev-latest are never sent. */
export const JEV_MODEL = 'jev-1.13.0' as const;

const JEV_ENDPOINT = 'https://api.typesafe.ai/v1/systemone';
const INTENT_QUESTION = 'intent';
const STOP_QUESTION = 'stop_request';

const MESSAGES: Readonly<Record<string, string>> = jevQuestionMessages;

export interface JevReplyClassifierOptions {
  /** Injected so tests can replace the HTTP layer. Production passes the global fetch. */
  readonly fetch: typeof fetch;
  /** Upper bound for one call. A timeout is reported as provider_error. */
  readonly timeoutMs: number;
}

function questionText(key: string): string {
  const value = MESSAGES[key];
  if (value === undefined) {
    throw new Error(`JEV_QUESTION_TEXT_MISSING:${key}`);
  }
  return value;
}

function buildRequestBody(replyText: string): Record<string, unknown> {
  const criteria = Object.fromEntries(REPLY_INTENTS.map((intent) => [intent, questionText(`jev.question.intent.${intent}`)]));
  return {
    model: JEV_MODEL,
    state: replyText,
    questions: {
      [INTENT_QUESTION]: {
        type: 'choice',
        instructions: questionText('jev.question.intent.instructions'),
        criteria,
      },
      [STOP_QUESTION]: {
        type: 'noul',
        instructions: questionText('jev.question.stopRequest.instructions'),
      },
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUnitInterval(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

function isReplyIntent(value: unknown): value is ReplyIntent {
  return typeof value === 'string' && (REPLY_INTENTS as readonly string[]).includes(value);
}

function fail(failure: AiFailureKind): { readonly ok: false; readonly failure: AiFailureKind } {
  return { ok: false, failure };
}

// Maps an HTTP status to an explicit failure kind. Only the status is used; the body is never copied.
function failureForStatus(status: number): AiFailureKind {
  if (status === 401) return 'auth_failed';
  if (status === 429) return 'quota_exceeded';
  return 'provider_error';
}

// Validates the System One response. Any missing or out-of-range field is an explicit provider_error.
function parseResponse(json: unknown): AiResult<ReplyClassifierOutput> {
  if (!isRecord(json)) return fail('provider_error');
  if (json.model !== JEV_MODEL) return fail('unsupported_model');
  const answers = json.answers;
  if (!isRecord(answers)) return fail('provider_error');

  const intentAnswer = answers[INTENT_QUESTION];
  const stopAnswer = answers[STOP_QUESTION];
  if (!isRecord(intentAnswer) || intentAnswer.type !== 'choice') return fail('provider_error');
  if (!isReplyIntent(intentAnswer.choice) || !isUnitInterval(intentAnswer.confidence)) return fail('provider_error');
  if (!isRecord(stopAnswer) || stopAnswer.type !== 'noul' || !isUnitInterval(stopAnswer.noul)) {
    return fail('provider_error');
  }

  return {
    ok: true,
    value: {
      intent: intentAnswer.choice,
      confidence: intentAnswer.confidence,
      stopProbability: stopAnswer.noul,
      model: JEV_MODEL,
    },
  };
}

export class JevReplyClassifier implements ReplyClassifier {
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: JevReplyClassifierOptions) {
    this.fetchFn = options.fetch;
    this.timeoutMs = options.timeoutMs;
  }

  async classify(replyText: string, credential: ByokCredential): Promise<AiResult<ReplyClassifierOutput>> {
    if (credential.provider !== 'jev' || credential.modelName !== JEV_MODEL) {
      return fail('unsupported_model');
    }
    if (credential.apiKey.trim() === '') {
      return fail('key_missing');
    }

    // Built outside the try block so a missing question text is an explicit error, not a provider_error.
    const body = JSON.stringify(buildRequestBody(replyText));
    let response: Response;
    try {
      response = await this.fetchFn(JEV_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${credential.apiKey}`,
          'Content-Type': 'application/json',
        },
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      // Network error or timeout. The cause is not copied, so nothing sensitive can leak.
      return fail('provider_error');
    }

    if (!response.ok) {
      return fail(failureForStatus(response.status));
    }

    let json: unknown;
    try {
      json = await response.json();
    } catch {
      return fail('provider_error');
    }
    return parseResponse(json);
  }
}
