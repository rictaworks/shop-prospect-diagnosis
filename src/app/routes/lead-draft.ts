// Lead detail, message drafting (requirements 4.5, 5, 6.1, 6.2, 10, 11.3, 11.6). A Rep writes a first message for an
// own lead with Gemini (BYOK) or by hand, sees the F5 result, and records that the message was sent. The app never
// sends anything. Every route checks membership first (non-member: 404); a Rep acts only on own leads, an Owner
// reads them; every POST checks the same-origin header. Validation runs on the server on every save and on
// "mark as sent", and a sent draft is immutable.
import type { Context } from 'hono';
import { Hono } from 'hono';
import rawRules from '../../../config/rules.json';
import { type Rules, loadRules } from '../../core/config';
import {
  editRatio,
  ensureFixedElements,
  recoverOptOutToken,
  fixedAddresseeBody,
  manualSkeleton,
  optOutUrlFor,
} from '../../core/draft-text';
import {
  addCalendarDays,
  type ContactHistory,
  LeadTransitionError,
  toJstCalendarDate,
  transitionLead,
} from '../../core/lead-state';
import { observationSetToInput } from '../../core/observation-input';
import { generateOptOutToken, hashOptOutToken } from '../../core/opt-out';
import type { AiFailureKind, ByokCredential, MessageDrafter } from '../../core/ports';
import {
  DRAFT_CHANNELS,
  OBSERVATION_ITEM_CATEGORY,
  OBSERVATION_ITEM_IDS,
  type Axis,
  type BannedPhraseCategory,
  type CalendarDate,
  type Claim,
  type DraftChannel,
  type ObservationItemId,
  type ObservationSet,
  type ValidationResult,
  type Violation,
} from '../../core/types';
import { calculatedFiguresOf } from '../../core/validate';
import type { DraftAttempt } from '../adapters/gemini';
import type { D1Like } from '../adapters/d1/database';
import { type ContactEventRecord, D1LeadRepository, type StoredDraft } from '../adapters/d1/leads';
import { recordMetricEvent } from '../adapters/d1/metrics';
import { D1SettingsRepository } from '../adapters/d1/settings';
import type { AuthEnvironment } from '../auth/bindings';
import { isSameOriginRequest } from '../auth/csrf';
import { draftWithVerification } from './ai-draft';
import { guardRepAction, pageFailure, transitionFailure } from './lead-flow';
import { DRAFTS_CONFIG } from '../drafts/config';
import {
  assessDrafting,
  claimsFromForm,
  DEFAULT_BANNED_PHRASES,
  type DraftAssessment,
  mergeBannedPhrases,
  resolveBaseUrl,
  validateStoredText,
} from '../drafts/support';
import { SUMMARY_KEY_HEADER, SUMMARY_MODEL_HEADER } from '../static/byok-client';
import { renderLowerHalf } from './lead-lower-half';
import { errorResponse } from './leads';
import {
  type Access,
  evaluateStored,
  phoneVisitUsable,
  type LeadContext,
  loadContext,
  renderPage,
  resolveAccess,
} from './lead-detail';
import { type AuthDeps, currentUser, nowJst, nowSeconds, shellOf, sessionWithSidebar } from './shared';

const RULES: Rules = loadRules(rawRules);
const READY_STATE = 'Ready';
const CANDIDATE_STATE = 'Candidate';

export interface LeadDraftOptions {
  /** The Gemini adapter in production; a fake in tests. No other drafter exists: failures stop, they are not rerouted. */
  readonly drafter: MessageDrafter;
}

type Failure = Response | Promise<Response>;
interface Prepared {
  readonly access: Access;
  readonly db: D1Like;
  readonly repo: D1LeadRepository;
  readonly context: LeadContext;
  readonly assessment: DraftAssessment;
  readonly now: string;
  readonly today: string;
  readonly baseUrl: string;
  /** The newest message already marked as sent: its stop token is reused by every later message. */
  readonly lastSent: StoredDraft | null;
  readonly addressee: string;
  readonly bannedPhrases: ReturnType<typeof mergeBannedPhrases>;
}

/** Violation kinds as measurement events (11.6). Only the closed rule and category are recorded, never text. */
async function recordViolations(
  db: D1Like,
  workspaceId: string,
  leadId: string,
  now: string,
  validation: ValidationResult,
): Promise<void> {
  if (validation.sendable) return;
  for (const violation of validation.violations) {
    const category: BannedPhraseCategory | undefined = violation.bannedCategory;
    await recordMetricEvent(db, {
      id: crypto.randomUUID(),
      workspaceId,
      leadId,
      event: {
        name: 'draft_violation',
        payload: category === undefined ? { rule: violation.rule } : { rule: violation.rule, bannedCategory: category },
      },
      occurredAt: now,
    });
  }
}

/** The F5 result for a draft that failed its checks twice: always at least one violation. */
function failedValidation(violations: readonly Violation[]): ValidationResult {
  const [first, ...rest] = violations;
  if (first === undefined) throw new Error('DRAFT_WITHOUT_VIOLATION');
  return { sendable: false, violations: [first, ...rest] };
}

/** The send history of the current contact round: the newest first message and the follow-ups after it. */
function historyOf(events: readonly ContactEventRecord[]): ContactHistory {
  const initial = events.filter((event) => event.kind === 'sent_initial').at(-1) ?? null;
  const followUps =
    initial === null
      ? []
      : events.filter((event) => event.kind === 'sent_follow_up' && event.occurredOn >= initial.occurredOn);
  return {
    initialChannel: (initial?.channel ?? null) as ContactHistory['initialChannel'],
    initialSentOn: initial?.occurredOn ?? null,
    followUp1SentOn: followUps[0]?.occurredOn ?? null,
    otherFollowUpChannelAvailable: true,
  };
}

export function createLeadDraftRoutes(deps: AuthDeps, options: LeadDraftOptions): Hono<AuthEnvironment> {
  const router = new Hono<AuthEnvironment>();
  const session = sessionWithSidebar(deps);

  /**
   * Everything a draft action needs, after the guards: Rep on an own lead (Owner: 403, anything else: 404), the
   * evaluation of the stored observations, and whether a message may be written now. Returns a response on refusal.
   */
  async function prepare(
    c: Context<AuthEnvironment>,
    json: boolean,
  ): Promise<{ prepared: Prepared } | { refusal: Failure }> {
    const user = currentUser(c);
    // The JSON endpoint renders no page, so it never reads the page-link setting (shellOf validates it).
    const refuse = (status: 403 | 404, kind: 'forbidden' | 'notFound'): { refusal: Failure } => ({
      refusal: json
        ? c.json({ status: kind === 'forbidden' ? 'forbidden' : 'not_found' }, status)
        : errorResponse(c, shellOf(c, user), kind),
    });
    if (!isSameOriginRequest(c.req.raw)) return refuse(403, 'forbidden');
    const access = await resolveAccess(c, c.req.param('id') ?? '', c.req.param('leadId') ?? '', user.sub);
    if (access === null) return refuse(404, 'notFound');
    if (access.role !== 'Rep') return refuse(403, 'forbidden');

    const db = c.env.DB as unknown as D1Like;
    const repo = new D1LeadRepository(db);
    const context = await loadContext(db, access.workspace.id, access.lead);
    const now = nowJst(deps);
    const { evaluation, channels } = evaluateStored(access, context, now);
    const sent = await repo.latestSentDraft(access.workspace.id, access.lead.id);
    const assessment = assessDrafting({
      state: access.lead.state,
      today: toJstCalendarDate(now),
      nextDueOn: access.lead.nextDueOn,
      eligibility: evaluation.eligibility,
      diagnosis: evaluation.diagnosis,
      channels,
      sender: context.sender,
    });
    const custom = await new D1SettingsRepository(db).listCustomBannedPhrases(access.workspace.id);
    return {
      prepared: {
        access,
        db,
        repo,
        context,
        assessment,
        now,
        today: toJstCalendarDate(now),
        // Resolved last among the reads and before any write: a missing production base URL is an explicit error.
        baseUrl: resolveBaseUrl(c.env.APP_BASE_URL, c.get('appEnv'), c.req.url),
        lastSent: sent,
        addressee: RULES.fixedElements.addresseeFormat.split('{tradeName}').join(access.store.tradeName),
        bannedPhrases: mergeBannedPhrases(DEFAULT_BANNED_PHRASES, custom),
      },
    };
  }

  /**
   * The stop token for a new message. A lead that never sent anything gets a fresh one (its hash replaces the old
   * one). After a send the token is taken back from the sent text, found by its stored hash, so the link already
   * delivered keeps working and no second raw copy is kept. Null when it cannot be found.
   */
  async function stopToken(
    p: Prepared,
  ): Promise<{ token: string; newHash: string | null; keepEarlier: boolean } | null> {
    if (p.lastSent === null) {
      // While an unsent draft exists its token is kept, so regenerating does not void it and no edit is lost.
      const active = await p.repo.latestActiveDraft(p.access.workspace.id, p.access.lead.id);
      const activeHash =
        active === null ? null : await p.repo.getOptOutTokenHash(p.access.workspace.id, p.access.lead.id);
      if (active !== null && activeHash !== null) {
        const kept = await recoverOptOutToken(active.result.body, RULES, activeHash, hashOptOutToken);
        if (kept !== null) return { token: kept, newHash: null, keepEarlier: true };
      }
      const token = generateOptOutToken(RULES, (length) => crypto.getRandomValues(new Uint8Array(length)));
      return { token, newHash: await hashOptOutToken(token), keepEarlier: false };
    }
    const stored = await p.repo.getOptOutTokenHash(p.access.workspace.id, p.access.lead.id);
    const token =
      stored === null ? null : await recoverOptOutToken(p.lastSent.result.body, RULES, stored, hashOptOutToken);
    return token === null ? null : { token, newHash: null, keepEarlier: false };
  }

  function blocked(c: Context<AuthEnvironment>, json: boolean, reason: string): Failure {
    if (json) return c.json({ status: 'blocked', reason }, 409);
    return errorResponse(c, shellOf(c, currentUser(c)), 'conflict');
  }

  /**
   * Moves a Candidate to Ready once a valid draft exists (6.1). The state write is conditional (issue 101): it happens
   * only while the lead is still Candidate and `draftId`, the text that just passed, is still its newest active draft
   * with a passing result, checked in the same statement as the write. When another actor moved the lead or a failing
   * text was saved after it, nothing is written, as in markNotReady. Returns nothing: neither caller reads the lead
   * after this write (issue 103).
   */
  async function markReady(p: Prepared, draftId: string): Promise<void> {
    if (p.access.lead.state !== CANDIDATE_STATE || !p.assessment.ok) return;
    const result = transitionLead(
      p.access.lead,
      { type: 'draft_validated' },
      {
        now: p.now,
        rules: RULES,
        draft: { diagnosisValidUntil: p.assessment.diagnosis.validUntil, invalidated: false },
      },
    );
    await p.repo.updateLeadStatusIfState(
      p.access.workspace.id,
      p.access.lead.id,
      CANDIDATE_STATE,
      {
        state: result.lead.state,
        lockUntil: result.lead.lockUntil,
        nextDueOn: result.lead.nextDueOn,
        dormantCount: result.lead.dormantCount,
      },
      { sendableLatestDraftId: draftId },
    );
  }

  /**
   * Sends a Ready lead back to Candidate when the text just written fails F5 (6.1, issue 99): Ready means a sendable
   * draft exists. The text stays saved. The state write is conditional on Ready, so when another actor moved the lead
   * in the meantime nothing is written. Returns the access with the lead as it is now.
   */
  async function markNotReady(p: Prepared, validation: ValidationResult): Promise<Access> {
    if (validation.sendable || p.access.lead.state !== READY_STATE) return p.access;
    const result = transitionLead(p.access.lead, { type: 'draft_invalidated' }, { now: p.now, rules: RULES });
    const moved = await p.repo.updateLeadStatusIfState(p.access.workspace.id, p.access.lead.id, READY_STATE, {
      state: result.lead.state,
      lockUntil: result.lead.lockUntil,
      nextDueOn: result.lead.nextDueOn,
      dormantCount: result.lead.dormantCount,
    });
    return moved ? { ...p.access, lead: result.lead } : p.access;
  }

  /** The editable draft of this lead, or a refusal: 404 when it is not this lead's, 409 when sent or voided. */
  async function openDraft(
    c: Context<AuthEnvironment>,
    p: Prepared,
  ): Promise<{ draft: StoredDraft } | { refusal: Failure }> {
    const shell = shellOf(c, currentUser(c));
    const draft = await p.repo.getDraft(p.access.workspace.id, c.req.param('draftId') ?? '');
    if (draft === null || draft.leadId !== p.access.lead.id) return { refusal: errorResponse(c, shell, 'notFound') };
    if (draft.sentAt !== null || draft.status !== 'active') return { refusal: errorResponse(c, shell, 'conflict') };
    return { draft };
  }

  /** The text from the form, the addressee line forced back. Null when it is missing or over the input cap. */
  function submittedBody(form: Record<string, unknown>, addressee: string): string | null {
    const value = form.body;
    if (typeof value !== 'string') return null;
    if ([...value].length > DRAFTS_CONFIG.bodyInputMaxChars) return null;
    return fixedAddresseeBody(value, addressee);
  }

  async function check(
    p: Prepared,
    draft: StoredDraft,
    body: string,
    claims: readonly Claim[],
  ): Promise<ValidationResult> {
    if (!p.assessment.ok) throw new Error('DRAFT_NOT_ASSESSED');
    const tokenHash = await p.repo.getOptOutTokenHash(p.access.workspace.id, p.access.lead.id);
    if (tokenHash === null) throw new Error('LEAD_NOT_IN_WORKSPACE');
    return validateStoredText({
      body,
      claims,
      channel: draft.channel as DraftChannel,
      observations: p.context.observations,
      primaryAxis: p.assessment.primaryAxis,
      sender: p.assessment.sender,
      tradeName: p.access.store.tradeName,
      baseUrl: p.baseUrl,
      tokenHash,
      rules: RULES,
      bannedPhrases: p.bannedPhrases,
    });
  }

  // Gemini draft. The key and model arrive in request headers from the browser, are used for this one request and
  // are never stored, logged or echoed. One generation and one regeneration at most (5.2); any failure is returned
  // with its reason and nothing is written.
  router.post('/workspaces/:id/leads/:leadId/draft/generate', session, async (c) => {
    const step = await prepare(c, true);
    if ('refusal' in step) return step.refusal;
    const p = step.prepared;
    const form = await c.req.parseBody();
    const channel = DRAFT_CHANNELS.find((name) => name === form.channel);
    if (channel === undefined) return c.json({ status: 'bad_request' }, 400);
    if (!p.assessment.ok) return blocked(c, true, p.assessment.reason);
    if (!p.assessment.availableChannels.includes(channel)) return blocked(c, true, 'channel_unavailable');

    const { sender } = p.assessment;
    const stop = await stopToken(p);
    if (stop === null) return blocked(c, true, 'token_unrecoverable');
    const optOutUrl = optOutUrlFor(p.baseUrl, DRAFTS_CONFIG.optOutPath, stop.token);
    // The stop URL and sender block are fixed elements the system adds; the model is told only the room left.
    const reserved = [...ensureFixedElements('', channel, sender, optOutUrl)].length;
    const request: DraftAttempt = {
      tradeName: p.access.store.tradeName,
      observations: p.context.observations,
      diagnosis: p.assessment.diagnosis,
      primaryAxis: p.assessment.primaryAxis,
      services: p.context.catalog,
      channel,
      sender,
      charLimit: Math.max(1, RULES.messageLimits[channel] - reserved),
      addresseeLine: p.addressee,
      calculatedFigures: calculatedFiguresOfAxis(p.context.observations, p.assessment.primaryAxis),
    };
    const credential: ByokCredential = {
      provider: 'gemini',
      modelName: c.req.header(SUMMARY_MODEL_HEADER) ?? '',
      apiKey: c.req.header(SUMMARY_KEY_HEADER) ?? '',
    };
    const withFixedElements: MessageDrafter = {
      async draft(attempt, byok) {
        const result = await options.drafter.draft(attempt, byok);
        if (!result.ok) return result;
        return {
          ok: true,
          value: { ...result.value, body: ensureFixedElements(result.value.body, channel, sender, optOutUrl) },
        };
      },
    };
    const outcome = await draftWithVerification(withFixedElements, request, credential, {
      context: {
        observations: p.context.observations,
        primaryAxis: p.assessment.primaryAxis,
        channel,
        sender,
        tradeName: p.access.store.tradeName,
        optOutUrl,
      },
      rules: RULES,
      bannedPhrases: p.bannedPhrases,
    });
    if (outcome.status === 'failed') {
      const reason: AiFailureKind = outcome.failure;
      c.get('log').info('draft.generation_failed', { reason });
      return c.json({ status: 'failed', reason });
    }

    const validation: ValidationResult =
      outcome.status === 'usable' ? { sendable: true } : failedValidation(outcome.violations);
    const draftId = crypto.randomUUID();
    await p.repo.createDraftWithOptOutHash(p.access.workspace.id, p.access.lead.id, {
      id: draftId,
      channel,
      result: outcome.draft,
      validation,
      aiBody: outcome.draft.body,
      optOutTokenHash: stop.newHash,
      keepEarlierDrafts: stop.keepEarlier,
    });
    await recordViolations(p.db, p.access.workspace.id, p.access.lead.id, p.now, validation);
    if (outcome.status === 'usable') await markReady(p, draftId);
    else await markNotReady(p, validation);
    c.get('log').info('draft.generated', { outcome: outcome.status });
    return c.json({ status: 'drafted', outcome: outcome.status });
  });

  // Hand-written draft: the addressee line and the fixed elements, no prose. The raw token goes into the text only.
  router.post('/workspaces/:id/leads/:leadId/draft/manual', session, async (c) => {
    const step = await prepare(c, false);
    if ('refusal' in step) return step.refusal;
    const p = step.prepared;
    const form = await c.req.parseBody();
    const channel = DRAFT_CHANNELS.find((name) => name === form.channel);
    if (channel === undefined) return errorResponse(c, shellOf(c, currentUser(c)), 'badRequest');
    if (!p.assessment.ok || !p.assessment.availableChannels.includes(channel)) {
      return blocked(c, false, p.assessment.ok ? 'channel_unavailable' : p.assessment.reason);
    }

    const stop = await stopToken(p);
    if (stop === null) return blocked(c, false, 'token_unrecoverable');
    const tokenHash = stop.newHash ?? (await p.repo.getOptOutTokenHash(p.access.workspace.id, p.access.lead.id)) ?? '';
    const body = manualSkeleton(
      p.addressee,
      channel,
      p.assessment.sender,
      optOutUrlFor(p.baseUrl, DRAFTS_CONFIG.optOutPath, stop.token),
    );
    const validation = await validateStoredText({
      body,
      claims: [],
      channel,
      observations: p.context.observations,
      primaryAxis: p.assessment.primaryAxis,
      sender: p.assessment.sender,
      tradeName: p.access.store.tradeName,
      baseUrl: p.baseUrl,
      tokenHash,
      rules: RULES,
      bannedPhrases: p.bannedPhrases,
    });
    await p.repo.createDraftWithOptOutHash(p.access.workspace.id, p.access.lead.id, {
      id: crypto.randomUUID(),
      channel,
      result: { body, claims: [] },
      validation,
      aiBody: null,
      optOutTokenHash: stop.newHash,
      keepEarlierDrafts: stop.keepEarlier,
    });
    await recordViolations(p.db, p.access.workspace.id, p.access.lead.id, p.now, validation);
    await markNotReady(p, validation);
    return c.redirect(`/workspaces/${p.access.workspace.id}/leads/${p.access.lead.id}?draft=manual#draft`, 303);
  });

  // Save an edit: the addressee line is forced back, F5 runs on the server, and a passing text makes the lead Ready.
  // A failing text on a Ready lead is still saved, and the lead goes back to Candidate (issue 99).
  router.post('/workspaces/:id/leads/:leadId/draft/:draftId/save', session, async (c) => {
    const step = await prepare(c, false);
    if ('refusal' in step) return step.refusal;
    const p = step.prepared;
    const shell = shellOf(c, currentUser(c));
    const opened = await openDraft(c, p);
    if ('refusal' in opened) return opened.refusal;
    if (!p.assessment.ok) return blocked(c, false, p.assessment.reason);
    const form = await c.req.parseBody({ all: true });
    const body = submittedBody(form, p.addressee);
    if (body === null) return errorResponse(c, shell, 'badRequest');
    // The claims the Rep re-entered for this text; without them the stored claims stay in force.
    const claims = claimsFromForm(form, opened.draft.result.claims);
    if (claims === null) return errorResponse(c, shell, 'badRequest');

    const validation = await check(p, opened.draft, body, claims);
    if (!(await p.repo.updateUnsentDraft(p.access.workspace.id, opened.draft.id, { body, claims, validation }))) {
      return errorResponse(c, shell, 'conflict');
    }
    await recordViolations(p.db, p.access.workspace.id, p.access.lead.id, p.now, validation);
    if (validation.sendable) await markReady(p, opened.draft.id);
    else await markNotReady(p, validation);
    return c.redirect(`/workspaces/${p.access.workspace.id}/leads/${p.access.lead.id}?draft=saved#draft`, 303);
  });

  // Mark as sent: the rep sent it from their own account. The text is checked again here and a failing text is
  // refused (422); a passing text is stored as sent with its edit ratio, and the lead becomes Contacted (5.4, 6.2).
  router.post('/workspaces/:id/leads/:leadId/draft/:draftId/sent', session, async (c) => {
    const step = await prepare(c, false);
    if ('refusal' in step) return step.refusal;
    const p = step.prepared;
    const user = currentUser(c);
    const shell = shellOf(c, user);
    const opened = await openDraft(c, p);
    if ('refusal' in opened) return opened.refusal;
    const { draft } = opened;
    if (!p.assessment.ok) return blocked(c, false, p.assessment.reason);
    if (!p.assessment.availableChannels.includes(draft.channel as DraftChannel)) {
      return errorResponse(c, shell, 'conflict');
    }

    const form = await c.req.parseBody({ all: true });
    const provided = typeof form.body === 'string' ? submittedBody(form, p.addressee) : null;
    if (typeof form.body === 'string' && provided === null) return errorResponse(c, shell, 'badRequest');
    const body = provided ?? draft.result.body;
    const claims = claimsFromForm(form, draft.result.claims);
    if (claims === null) return errorResponse(c, shell, 'badRequest');
    const validation = await check(p, draft, body, claims);

    if (!validation.sendable) {
      // The failing text is kept for editing; a Ready lead then has no sendable draft and goes back to Candidate.
      const stored = await p.repo.updateUnsentDraft(p.access.workspace.id, draft.id, { body, claims, validation });
      await recordViolations(p.db, p.access.workspace.id, p.access.lead.id, p.now, validation);
      const access = stored ? await markNotReady(p, validation) : p.access;
      return renderPage(c, shell, {
        access,
        context: p.context,
        now: p.now,
        saved: false,
        values: observationSetToInput(p.context.observations),
        errors: [],
        openedAt: nowSeconds(deps),
        lower: await renderLowerHalf({
          db: p.db,
          shell,
          access,
          observations: p.context.observations,
          catalog: p.context.catalog,
          today: toJstCalendarDate(p.now),
          phoneVisitUsable: phoneVisitUsable(access, p.context, p.now),
          notice: undefined,
        }),
        draftNotice: 'notSendable',
        status: 422,
      });
    }

    const channel = draft.channel as DraftChannel;
    let result: ReturnType<typeof transitionLead>;
    try {
      const transition = {
        now: p.now,
        rules: RULES,
        draft: { diagnosisValidUntil: p.assessment.diagnosis.validUntil, invalidated: false },
      };
      if (p.assessment.kind === 'initial') {
        // A text that passes its first check on a Candidate (written and sent in one step) becomes Ready, then Contacted.
        const ready =
          p.access.lead.state === READY_STATE
            ? p.access.lead
            : transitionLead(p.access.lead, { type: 'draft_validated' }, transition).lead;
        result = transitionLead(ready, { type: 'initial_sent', channel, sentOn: p.today }, transition);
      } else {
        // Follow-ups: the day gaps (7 and 14) and the maximum of two are enforced by the lead state rules (6.2).
        const history = historyOf(await p.repo.listContactEvents(p.access.workspace.id, p.access.lead.id));
        result = transitionLead(
          p.access.lead,
          { type: 'follow_up_sent', ordinal: p.assessment.kind === 'follow_up_1' ? 1 : 2, channel, sentOn: p.today },
          { ...transition, history },
        );
      }
    } catch (error) {
      if (error instanceof LeadTransitionError) return errorResponse(c, shell, 'conflict');
      throw error;
    }

    const changed = body !== draft.result.body || JSON.stringify(claims) !== JSON.stringify(draft.result.claims);
    if (changed && !(await p.repo.updateUnsentDraft(p.access.workspace.id, draft.id, { body, claims, validation }))) {
      return errorResponse(c, shell, 'conflict');
    }
    const ratio = draft.aiBody === null ? null : editRatio(draft.aiBody, body);
    // One batch: the draft claim, the contact event and the lead move are all written or none is. The conditional
    // draft update is the claim (only one request can mark this draft sent); a failed claim writes nothing.
    const recorded = await p.repo.recordDraftSent(p.access.workspace.id, p.access.lead.id, draft.id, {
      expectedState: p.access.lead.state,
      sentAt: p.now,
      editRatio: ratio,
      event: {
        id: crypto.randomUUID(),
        kind: p.assessment.kind === 'initial' ? 'sent_initial' : 'sent_follow_up',
        channel,
        occurredOn: p.today,
      },
      status: {
        state: result.lead.state,
        lockUntil: result.lead.lockUntil,
        nextDueOn: result.lead.nextDueOn,
        dormantCount: result.lead.dormantCount,
      },
    });
    if (!recorded) return errorResponse(c, shell, 'conflict');
    // The funnel counts a lead once: follow-ups and re-engagement are not new "sent" events.
    if (p.assessment.kind === 'initial' && p.lastSent === null) {
      await recordMetricEvent(p.db, {
        id: crypto.randomUUID(),
        workspaceId: p.access.workspace.id,
        leadId: p.access.lead.id,
        event: { name: 'sent', payload: { channel, primaryAxis: p.assessment.primaryAxis } },
        occurredAt: p.now,
      });
    }
    if (ratio !== null) {
      await recordMetricEvent(p.db, {
        id: crypto.randomUUID(),
        workspaceId: p.access.workspace.id,
        leadId: p.access.lead.id,
        event: { name: 'draft_edit_ratio', payload: { ratio } },
        occurredAt: p.now,
      });
    }
    return c.redirect(`/workspaces/${p.access.workspace.id}/leads/${p.access.lead.id}?draft=sent#draft`, 303);
  });

  // Re-engagement of a Dormant lead: once, after its due day, back to Candidate. Fresh observation and diagnosis follow
  // because the old diagnosis has expired by then (6.2). The state rules refuse every other case.
  router.post('/workspaces/:id/leads/:leadId/reengage', session, async (c) => {
    const user = currentUser(c);
    const shell = shellOf(c, user);
    if (!isSameOriginRequest(c.req.raw)) return errorResponse(c, shell, 'forbidden');
    const access = await resolveAccess(c, c.req.param('id') ?? '', c.req.param('leadId') ?? '', user.sub);
    if (access === null) return errorResponse(c, shell, 'notFound');
    if (access.role !== 'Rep') return errorResponse(c, shell, 'forbidden');
    let result: ReturnType<typeof transitionLead>;
    try {
      result = transitionLead(access.lead, { type: 'reengage_started' }, { now: nowJst(deps), rules: RULES });
    } catch (error) {
      if (error instanceof LeadTransitionError) return errorResponse(c, shell, 'conflict');
      throw error;
    }
    await new D1LeadRepository(c.env.DB as unknown as D1Like).updateLeadStatus(access.workspace.id, access.lead.id, {
      state: result.lead.state,
      lockUntil: result.lead.lockUntil,
      nextDueOn: result.lead.nextDueOn,
      dormantCount: result.lead.dormantCount,
    });
    return c.redirect(`/workspaces/${access.workspace.id}/leads/${access.lead.id}?draft=reengaged#draft`, 303);
  });

  // First contact by phone or visit (4.6, issue 55). No message is written: the Rep records the day only, and the lead
  // moves to Contacted. The store must be usable by phone or visit (eligible) and its diagnosis must be valid, a fit and have a buildable brief.
  router.post('/workspaces/:id/leads/:leadId/contact/phone-visit', session, async (c) => {
    const guarded = await guardRepAction(c, (shell) => pageFailure(c, shell));
    if (guarded instanceof Response) return guarded;
    const { access, workspaceId } = guarded;
    const failure = pageFailure(c, guarded.shell);
    const contactedOn = parseCalendarDay((await c.req.parseBody()).date);
    if (contactedOn === null) return failure('badRequest');

    const now = nowJst(deps);
    const db = c.env.DB as unknown as D1Like;
    const context = await loadContext(db, workspaceId, access.lead);
    const { evaluation } = evaluateStored(access, context, now);
    if (!phoneVisitUsable(access, context, now) || evaluation.diagnosis?.status !== 'valid') return failure('conflict');
    const { fit } = evaluation.diagnosis.diagnosis;
    if (fit.status !== 'fit') return failure('conflict');

    let result: ReturnType<typeof transitionLead>;
    try {
      result = transitionLead(
        access.lead,
        { type: 'phone_visit_contacted', contactedOn },
        {
          now,
          rules: RULES,
          draft: { diagnosisValidUntil: evaluation.diagnosis.diagnosis.validUntil, invalidated: false },
        },
      );
    } catch (error) {
      return transitionFailure(error, failure);
    }
    // One batch: the lead move and the contact event are written together, or neither is (a stale state is refused).
    const recorded = await new D1LeadRepository(db).recordPhoneVisitContact(workspaceId, access.lead.id, {
      expectedState: access.lead.state,
      eventId: crypto.randomUUID(),
      occurredOn: contactedOn,
      status: {
        state: result.lead.state,
        lockUntil: result.lead.lockUntil,
        nextDueOn: result.lead.nextDueOn,
        dormantCount: result.lead.dormantCount,
      },
    });
    if (!recorded) return failure('conflict');
    // 11.6: the phone or visit contact is the lead's first contact, so it enters the funnel as one 'sent' event under
    // the primary axis of the diagnosis it was made with (only Candidate and Ready, never contacted before, get here).
    await recordMetricEvent(db, {
      id: crypto.randomUUID(),
      workspaceId,
      leadId: access.lead.id,
      event: { name: 'sent', payload: { channel: 'phone_visit', primaryAxis: fit.primaryAxis } },
      occurredAt: now,
    });
    return c.redirect(`/workspaces/${workspaceId}/leads/${access.lead.id}#meeting-heading`, 303);
  });

  return router;
}

const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A real YYYY-MM-DD calendar day from the form, or null. */
function parseCalendarDay(value: unknown): CalendarDate | null {
  if (typeof value !== 'string' || !CALENDAR_DAY.test(value)) return null;
  try {
    return addCalendarDays(value, 0) === value ? value : null;
  } catch {
    return null;
  }
}

/** The calculated values (5.3) of the primary-axis observations that have one, for the draft request (5.2). */
function calculatedFiguresOfAxis(
  observations: ObservationSet,
  primaryAxis: Axis,
): Partial<Record<ObservationItemId, readonly number[]>> {
  const out: Partial<Record<ObservationItemId, readonly number[]>> = {};
  for (const itemId of OBSERVATION_ITEM_IDS) {
    if (OBSERVATION_ITEM_CATEGORY[itemId] !== primaryAxis) continue;
    const figures = calculatedFiguresOf(itemId, observations, RULES);
    if (figures.length > 0) out[itemId] = figures;
  }
  return out;
}
