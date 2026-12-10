// Call-site interfaces for external AI (requirements.md 3, 11.3). Core declares the shape only;
// the adapters under src/app/adapters implement them. Keys arrive per request from the browser
// and are never stored or logged by Core.
import type {
  Axis,
  Diagnosis,
  DraftChannel,
  DraftResult,
  ObservationSet,
  ReplyClassification,
  ReplyIntent,
  SenderProfile,
  ServiceCatalog,
  WeeklyAggregates,
} from './types';

export type ByokProvider = 'gemini' | 'jev';

/** BYOK credential passed for a single call. */
export interface ByokCredential {
  readonly provider: ByokProvider;
  readonly modelName: string;
  readonly apiKey: string;
}

export const AI_FAILURE_KINDS = [
  'key_missing',
  'auth_failed',
  'quota_exceeded',
  'unsupported_model',
  'provider_error',
] as const;
export type AiFailureKind = (typeof AI_FAILURE_KINDS)[number];

/** Explicit success or failure. A failed call is never retried on another model or path. */
export type AiResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: AiFailureKind };

export interface DraftRequest {
  readonly tradeName: string;
  readonly observations: ObservationSet;
  readonly diagnosis: Diagnosis;
  readonly primaryAxis: Axis;
  readonly services: ServiceCatalog;
  readonly channel: DraftChannel;
  readonly sender: SenderProfile;
  /** Character limit for the channel, read from config/rules.json. */
  readonly charLimit: number;
}

/** F4: Gemini (BYOK) writes the message and its claims as structured output. */
export interface MessageDrafter {
  draft(request: DraftRequest, credential: ByokCredential): Promise<AiResult<DraftResult>>;
}

/** Raw classifier output before Core adds the time and the confirmation flag. */
export interface ReplyClassifierOutput {
  readonly intent: ReplyIntent;
  readonly confidence: number;
  readonly stopProbability: number;
  readonly model: ReplyClassification['model'];
}

/** F7: Jev (BYOK) classifies one reply. The reply text is sent for this call only. */
export interface ReplyClassifier {
  classify(replyText: string, credential: ByokCredential): Promise<AiResult<ReplyClassifierOutput>>;
}

/** F9: Gemini (BYOK) writes a summary from aggregate values only. */
export interface WeeklyNarrativeWriter {
  summarize(aggregates: WeeklyAggregates, credential: ByokCredential): Promise<AiResult<string>>;
}
