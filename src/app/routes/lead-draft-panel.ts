// Builds the message draft area of the lead detail screen (requirements 5, 11.5): the current or sent draft,
// its live F5 result and the reason a message cannot be written. Reads only; every read is workspace-scoped.
import rawRules from '../../../config/rules.json';
import type { ChannelEvaluation } from '../../core/channels';
import type { DiagnoseOutcome } from '../../core/diagnose';
import { editRatio } from '../../core/draft-text';
import { loadRules, type Rules } from '../../core/config';
import {
  type Claim,
  DRAFT_CHANNELS,
  type DraftChannel,
  type EligibilityResult,
  type Lead,
  type ObservationSet,
  type SenderProfile,
  type StoreIdentity,
  type ValidationResult,
  type Violation,
} from '../../core/types';
import { toJstCalendarDate } from '../../core/lead-state';
import type { D1Like } from '../adapters/d1/database';
import { D1LeadRepository, type StoredDraft } from '../adapters/d1/leads';
import { D1SettingsRepository } from '../adapters/d1/settings';
import { DRAFTS_CONFIG } from '../drafts/config';
import {
  assessDrafting,
  BaseUrlError,
  DEFAULT_BANNED_PHRASES,
  type DraftAssessment,
  mergeBannedPhrases,
  resolveBaseUrl,
  validateStoredText,
} from '../drafts/support';
import type { AppEnv } from '../env';
import type { Shell } from '../views/render';
import type { DraftNotice, DraftPanelProps, DraftView, ViolationView } from '../views/lead-detail/draft';

export const DRAFT_RULES: Rules = loadRules(rawRules);
const PERCENT = 100;

export interface DraftPanelInput {
  readonly db: D1Like;
  readonly shell: Shell;
  readonly basePath: string;
  readonly role: 'Owner' | 'Rep';
  readonly workspaceId: string;
  readonly lead: Lead;
  readonly store: StoreIdentity;
  readonly observations: ObservationSet;
  readonly sender: SenderProfile | null;
  readonly eligibility: EligibilityResult;
  readonly diagnosis: DiagnoseOutcome | null;
  readonly channels: ChannelEvaluation | null;
  readonly appBaseUrl: string | undefined;
  readonly appEnv: AppEnv;
  readonly requestUrl: string;
  readonly notice: DraftNotice | null;
  /** Current JST instant, for the follow-up due check. */
  readonly now: string;
}

function violationView(violation: Violation, claims: readonly Claim[]): ViolationView {
  const claim = violation.claimIndex === undefined ? undefined : claims[violation.claimIndex];
  return {
    rule: violation.rule,
    bannedCategory: violation.bannedCategory,
    claimNumber: violation.claimIndex === undefined ? undefined : violation.claimIndex + 1,
    claimSentence: claim?.sentence,
    reason: violation.reason,
  };
}

function viewOf(
  draft: StoredDraft,
  validation: ValidationResult | null,
  editPercent: number | null,
): DraftView {
  const stored = validation ?? { sendable: false as const, violations: [] as unknown as readonly [Violation, ...Violation[]] };
  return {
    id: draft.id,
    channel: draft.channel as DraftChannel,
    body: draft.result.body,
    sentAt: draft.sentAt,
    sendable: stored.sendable,
    violations: stored.sendable ? [] : stored.violations.map((violation) => violationView(violation, draft.result.claims)),
    claims: draft.result.claims,
    length: [...draft.result.body].length,
    limit: DRAFT_RULES.messageLimits[draft.channel as DraftChannel],
    editPercent,
  };
}

/** Live F5 result of an unsent draft, or null when it cannot be computed now (the stored result is shown). */
async function liveValidation(
  input: DraftPanelInput,
  draft: StoredDraft,
  assessment: DraftAssessment,
  baseUrl: string,
): Promise<ValidationResult | null> {
  if (!assessment.ok) return null;
  const repo = new D1LeadRepository(input.db);
  const tokenHash = await repo.getOptOutTokenHash(input.workspaceId, input.lead.id);
  if (tokenHash === null) return null;
  const custom = await new D1SettingsRepository(input.db).listCustomBannedPhrases(input.workspaceId);
  return validateStoredText({
    body: draft.result.body,
    claims: draft.result.claims,
    channel: draft.channel as DraftChannel,
    observations: input.observations,
    primaryAxis: assessment.primaryAxis,
    sender: assessment.sender,
    tradeName: input.store.tradeName,
    baseUrl,
    tokenHash,
    rules: DRAFT_RULES,
    bannedPhrases: mergeBannedPhrases(DEFAULT_BANNED_PHRASES, custom),
  });
}

/** The re-engagement button of a Dormant lead: once, after the due day (6.2). */
function reengageOf(lead: Lead, today: string, isRep: boolean): DraftPanelProps['reengage'] {
  if (!isRep || lead.state !== 'Dormant' || lead.dormantCount !== 1 || lead.nextDueOn === null) return null;
  return { available: today >= lead.nextDueOn, dueOn: lead.nextDueOn };
}

export async function buildDraftPanel(input: DraftPanelInput): Promise<DraftPanelProps> {
  const repo = new D1LeadRepository(input.db);
  const sent = await repo.latestSentDraft(input.workspaceId, input.lead.id);
  const active = await repo.latestActiveDraft(input.workspaceId, input.lead.id);
  const assessment = assessDrafting({
    state: input.lead.state,
    today: toJstCalendarDate(input.now),
    nextDueOn: input.lead.nextDueOn,
    eligibility: input.eligibility,
    diagnosis: input.diagnosis,
    channels: input.channels,
    sender: input.sender,
  });
  const isRep = input.role === 'Rep';

  let baseUrl: string | null = null;
  let baseUrlMissing = false;
  try {
    baseUrl = resolveBaseUrl(input.appBaseUrl, input.appEnv, input.requestUrl);
  } catch (error) {
    if (!(error instanceof BaseUrlError)) throw error;
    baseUrlMissing = true;
  }

  let draft: DraftView | null = null;
  if (active === null && sent !== null) {
    draft = viewOf(sent, sent.validation, sent.editRatio === null ? null : Math.round(sent.editRatio * PERCENT));
  } else if (active !== null) {
    const live = baseUrl === null ? null : await liveValidation(input, active, assessment, baseUrl);
    const percent = active.aiBody === null ? null : Math.round(editRatio(active.aiBody, active.result.body) * PERCENT);
    draft = viewOf(active, live ?? active.validation, percent);
  }

  const canWrite = isRep && assessment.ok && !baseUrlMissing;
  let blockedKey: string | null = null;
  if (isRep) {
    if (baseUrlMissing) blockedKey = 'leads.draft.baseUrlMissing';
    else if (!assessment.ok) blockedKey = `leads.draft.blocked.${assessment.reason}`;
  }
  return {
    shell: input.shell,
    basePath: input.basePath,
    canWrite,
    readOnlyForRole: !isRep,
    blockedKey,
    channels: DRAFT_CHANNELS.map((channel) => ({
      channel,
      available: assessment.ok && assessment.availableChannels.includes(channel),
    })),
    draft,
    notice: input.notice,
    reengage: reengageOf(input.lead, toJstCalendarDate(input.now), isRep),
    bodyRows: DRAFTS_CONFIG.bodyRows,
  };
}
