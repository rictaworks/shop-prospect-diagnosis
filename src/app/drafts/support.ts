// Shared rules for contact message drafting on the lead detail screen (requirements 4.5, 4.6, 5, 10).
// Pure decisions plus the F5 call for a stored text. Nothing here reads D1 or the network.
import rawBannedPhrases from '../../../config/banned-phrases.json';
import { type BannedPhraseConfig, loadBannedPhrases, type Rules } from '../../core/config';
import type { ChannelEvaluation } from '../../core/channels';
import type { DiagnoseOutcome, DiagnosisDetail } from '../../core/diagnose';
import { verifiedOptOutUrl } from '../../core/draft-text';
import { hashOptOutToken } from '../../core/opt-out';
import {
  DRAFT_CHANNELS,
  type Axis,
  type CalendarDate,
  type Claim,
  type DraftChannel,
  type EligibilityResult,
  type LeadState,
  type ObservationItemId,
  type ObservationSet,
  type SenderProfile,
  type ValidationResult,
} from '../../core/types';
import { validateMessage } from '../../core/validate';
import type { AppEnv } from '../env';
import { DRAFTS_CONFIG } from './config';

export const DEFAULT_BANNED_PHRASES: BannedPhraseConfig = loadBannedPhrases(rawBannedPhrases);

/** Why a message cannot be written now. The names are i18n keys under leads.draft.blocked.*. */
export const DRAFT_BLOCK_REASONS = [
  'state',
  'follow_up_not_due',
  'token_unrecoverable',
  'not_eligible',
  'diagnosis_expired',
  'not_fit',
  'sender_missing',
  'no_channel',
] as const;
export type DraftBlockReason = (typeof DRAFT_BLOCK_REASONS)[number];

/** Which message of the contact sequence a draft is: the first one (also after re-engagement) or follow-up 1 or 2 (6.2). */
export type DraftKind = 'initial' | 'follow_up_1' | 'follow_up_2';

const KIND_OF_STATE: Readonly<Partial<Record<LeadState, DraftKind>>> = {
  Candidate: 'initial',
  Ready: 'initial',
  Contacted: 'follow_up_1',
  FollowedUp1: 'follow_up_2',
};

export type DraftAssessment =
  | {
      readonly ok: true;
      readonly kind: DraftKind;
      readonly diagnosis: DiagnosisDetail;
      readonly primaryAxis: Axis;
      readonly sender: SenderProfile;
      readonly availableChannels: readonly DraftChannel[];
    }
  | { readonly ok: false; readonly reason: DraftBlockReason };

export interface AssessInput {
  readonly state: LeadState;
  /** Today in JST and the lead's next due day: a follow-up cannot be written before it is due (6.2). */
  readonly today: CalendarDate;
  readonly nextDueOn: CalendarDate | null;
  readonly eligibility: EligibilityResult;
  readonly diagnosis: DiagnoseOutcome | null;
  readonly channels: ChannelEvaluation | null;
  readonly sender: SenderProfile | null;
}

function senderIsRegistered(sender: SenderProfile | null): sender is SenderProfile {
  return (
    sender !== null &&
    sender.businessName.trim() !== '' &&
    sender.addressOrSourceUrl.trim() !== '' &&
    sender.contactUrl.trim() !== ''
  );
}

/** Whether a first message may be written now: a fit lead, a valid diagnosis (4.5), a usable channel (4.6). */
export function assessDrafting(input: AssessInput): DraftAssessment {
  if (input.eligibility.status !== 'eligible' || input.diagnosis === null) return { ok: false, reason: 'not_eligible' };
  if (input.diagnosis.status === 'expired') return { ok: false, reason: 'diagnosis_expired' };
  const { diagnosis } = input.diagnosis;
  if (diagnosis.fit.status !== 'fit') return { ok: false, reason: 'not_fit' };
  const kind = KIND_OF_STATE[input.state];
  if (kind === undefined) return { ok: false, reason: 'state' };
  if (kind !== 'initial' && input.nextDueOn !== null && input.today < input.nextDueOn) {
    return { ok: false, reason: 'follow_up_not_due' };
  }
  if (!senderIsRegistered(input.sender)) return { ok: false, reason: 'sender_missing' };
  // Instagram DM is for the first message only (4.6), so a follow-up never uses it.
  const availableChannels = DRAFT_CHANNELS.filter(
    (channel) =>
      !(kind !== 'initial' && channel === 'instagram_dm') &&
      input.channels?.channels.some((entry) => entry.channel === channel && entry.available),
  );
  if (availableChannels.length === 0) return { ok: false, reason: 'no_channel' };
  return { ok: true, kind, diagnosis, primaryAxis: diagnosis.fit.primaryAxis, sender: input.sender, availableChannels };
}

/** The default phrases plus the workspace's own, which are checked and measured under one configured category. */
export function mergeBannedPhrases(base: BannedPhraseConfig, custom: readonly string[]): BannedPhraseConfig {
  const category = DRAFTS_CONFIG.customPhraseCategory;
  return { ...base, [category]: [...base[category], ...custom] };
}

export class BaseUrlError extends Error {
  constructor(code: 'APP_BASE_URL_MISSING' | 'APP_BASE_URL_INVALID') {
    super(code);
    this.name = 'BaseUrlError';
  }
}

/**
 * Public origin used in the stop-page URL. APP_BASE_URL must be a bare origin. Only development may omit it
 * (the request origin is used); production without it is an explicit error.
 */
export function resolveBaseUrl(configured: string | undefined, appEnv: AppEnv, requestUrl: string): string {
  if (configured === undefined || configured === '') {
    if (appEnv !== 'development') throw new BaseUrlError('APP_BASE_URL_MISSING');
    return new URL(requestUrl).origin;
  }
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new BaseUrlError('APP_BASE_URL_INVALID');
  }
  const secure = url.protocol === 'https:' || (appEnv === 'development' && url.protocol === 'http:');
  if (!secure || url.origin !== configured.replace(/\/+$/, '')) throw new BaseUrlError('APP_BASE_URL_INVALID');
  return url.origin;
}

export interface StoredTextCheck {
  readonly body: string;
  readonly claims: readonly Claim[];
  readonly channel: DraftChannel;
  readonly observations: ObservationSet;
  readonly primaryAxis: Axis;
  readonly sender: SenderProfile;
  readonly tradeName: string;
  readonly baseUrl: string;
  /** Hash of the lead's current stop-page token, from D1. */
  readonly tokenHash: string;
  readonly rules: Rules;
  readonly bannedPhrases: BannedPhraseConfig;
}

// A URL no text can contain: used when the text holds no stop-page URL that belongs to this lead, so F5 reports it.
const MISSING_URL_MARK = '\u0000';

/**
 * F5 for a text the system does not hold the raw token for. The stop-page URL counts only if its token hashes to the
 * lead's stored hash, so an edited or foreign token fails the stop-notice check (5.3).
 */
export async function validateStoredText(input: StoredTextCheck): Promise<ValidationResult> {
  const found = await verifiedOptOutUrl(
    input.body,
    input.baseUrl,
    DRAFTS_CONFIG.optOutPath,
    input.rules,
    input.tokenHash,
    hashOptOutToken,
  );
  return validateMessage(
    { body: input.body, claims: input.claims },
    {
      observations: input.observations,
      primaryAxis: input.primaryAxis,
      channel: input.channel,
      sender: input.sender,
      tradeName: input.tradeName,
      optOutUrl: found ?? `${input.baseUrl}${DRAFTS_CONFIG.optOutPath}?token=${MISSING_URL_MARK}`,
    },
    input.rules,
    input.bannedPhrases,
  );
}

/** Form field that marks a submitted text as carrying the claims the Rep re-entered (even when there are none). */
export const CLAIMS_SUBMITTED_FIELD = 'claimsSubmitted';

/** The text fields of one repeated form name, or null when a value is not a plain string. */
function repeatedText(value: unknown): string[] | null {
  if (value === undefined) return [];
  const list: unknown[] = Array.isArray(value) ? value : [value];
  return list.every((item) => typeof item === 'string') ? (list as string[]) : null;
}

/** A figure field: blank is no figure, a plain number is its value, anything else is undefined (malformed). */
function figureField(text: string): number | null | undefined {
  const normalized = text.normalize('NFKC').trim();
  if (normalized === '') return null;
  if (!/^\d+(?:,\d{3})*(?:\.\d+)?$/.test(normalized)) return undefined;
  return Number(normalized.replace(/,/g, ''));
}

/**
 * The claims a Rep entered with a text, one row per sentence (sentence, item ID, figure). Blank rows are skipped. Without
 * the marker field the fallback (the stored claims) is kept. Null when the rows are malformed or over the input cap.
 */
export function claimsFromForm(form: Record<string, unknown>, fallback: readonly Claim[]): readonly Claim[] | null {
  if (form[CLAIMS_SUBMITTED_FIELD] === undefined) return fallback;
  const sentences = repeatedText(form.claimSentence);
  const items = repeatedText(form.claimItemId);
  const figures = repeatedText(form.claimFigure);
  if (sentences === null || items === null || figures === null) return null;
  if (sentences.length !== items.length || items.length !== figures.length) return null;
  const claims: Claim[] = [];
  for (const [index, rawSentence] of sentences.entries()) {
    const sentence = rawSentence.normalize('NFKC').trim();
    const itemId = (items[index] ?? '').trim();
    const figure = figureField(figures[index] ?? '');
    if (sentence === '' && itemId === '' && figure === null) continue;
    if (figure === undefined) return null;
    // The item ID is not checked here: an unknown one is a violation that F5 reports, not a malformed request.
    claims.push({ sentence, itemId: itemId as ObservationItemId, figure });
  }
  return claims.length > DRAFTS_CONFIG.claimsInputMax ? null : claims;
}
