// Lead detail, upper half (requirements 4.1 to 4.6, 6.1, 6.2, 11.5, 11.6): observation input, eligibility,
// diagnosis and usable contact channels. Every route checks membership first (non-member: 404). A Rep acts
// only on own leads; an Owner reads them (any other Rep's lead: 404). Every POST checks the same-origin header.
import type { Context } from 'hono';
import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import rawRules from '../../../config/rules.json';
import { evaluateChannels } from '../../core/channels';
import { loadRules, type Rules } from '../../core/config';
import { ownHostOf, type EvidencePolicy, type HostRule } from '../../core/evidence-url';
import { diagnose, type DiagnoseOutcome } from '../../core/diagnose';
import { evaluateLead, type LeadEvaluation } from '../../core/lead-evaluation';
import { toJstCalendarDate } from '../../core/lead-state';
import { buildMeetingBrief, MeetingBriefError } from '../../core/meeting-brief';
import {
  observationSetToInput,
  parseObservationInput,
  rawObservationsFromForm,
  type ObservationInputError,
  type RawObservationInput,
} from '../../core/observation-input';
import type {
  Industry,
  Lead,
  LeadState,
  ObservationSet,
  ServiceCatalog,
  SenderProfile,
  StoreIdentity,
} from '../../core/types';
import { isSameOriginRequest } from '../auth/csrf';
import type { AuthEnvironment } from '../auth/bindings';
import type { D1Like } from '../adapters/d1/database';
import { recordMetricEvent, type MetricEvent } from '../adapters/d1/metrics';
import { D1LeadRegistry } from '../adapters/d1/lead-registry';
import { D1LeadRepository, D1StoreRepository } from '../adapters/d1/leads';
import { D1WorkspaceRepository } from '../adapters/d1/workspaces';
import { htmlDocument } from '../views/render';
import { LeadDetailPage } from '../views/lead-detail/page';
import { renderLowerHalf } from './lead-lower-half';
import { DRAFT_NOTICES, type DraftNotice } from '../views/lead-detail/draft';
import { buildDraftPanel } from './lead-draft-panel';
import { errorResponse, LEADS_CONFIG } from './leads';
import { type AuthDeps, currentUser, nowJst, nowSeconds, repositoryFor, shellOf, sessionWithSidebar } from './shared';

const RULES: Rules = loadRules(rawRules);
/** Only pre-contact leads accept observation changes (6.1: Candidate, OnHold and NotFit). */
const EDITABLE_STATES: readonly LeadState[] = ['Candidate', 'OnHold', 'NotFit'];
const WHOLE_NUMBER = /^\d+$/;

export interface LeadContext {
  readonly observations: ObservationSet;
  readonly storeLeads: readonly Lead[];
  readonly stopped: boolean;
  readonly catalog: ServiceCatalog;
  readonly sender: SenderProfile | null;
  readonly contactedBefore: boolean;
  /** Day of the newest first message (the current contact round), or null before the first contact. */
  readonly initialSentOn: string | null;
  /** Registration instant (UTC ISO 8601, recorded_at). Shown on the header as a JST date. */
  readonly registeredAt: string;
}

/** Evidence policy of one store. A store whose identity is a map URL has no own site to match. */
function evidencePolicyOf(storeUrl: string): EvidencePolicy {
  const { evidence } = LEADS_CONFIG;
  const host = ownHostOf(storeUrl);
  const isMapsIdentity = evidence.maps.some((rule: HostRule) => host === rule.host || host.endsWith(`.${rule.host}`));
  return {
    ownHost: isMapsIdentity ? null : host,
    maxLength: evidence.maxLength,
    mapsRules: evidence.maps,
    bookingRules: evidence.booking,
    snsRules: evidence.sns,
  };
}

/** Reads everything the evaluation needs. All reads are scoped to the workspace. */
export async function loadContext(db: D1Like, workspaceId: string, lead: Lead): Promise<LeadContext> {
  const repo = new D1LeadRepository(db);
  const observations = await repo.getObservations(workspaceId, lead.id);
  if (observations === null) throw new Error('LEAD_NOT_IN_WORKSPACE');
  const workspaces = new D1WorkspaceRepository(db);
  const events = await repo.listContactEvents(workspaceId, lead.id);
  // The registration instant (UTC, recorded_at) is read here: the Lead model does not carry it.
  const registration = await db
    .prepare('SELECT recorded_at FROM leads WHERE id = ? AND workspace_id = ?')
    .bind(lead.id, workspaceId)
    .first<{ recorded_at: string }>();
  if (registration === null) throw new Error('LEAD_NOT_IN_WORKSPACE');
  return {
    observations,
    storeLeads: await new D1LeadRegistry(db).leadsForStore(workspaceId, lead.storeUrl),
    stopped: (await repo.getOptOut(workspaceId, lead.storeUrl)) !== null,
    catalog: await workspaces.listServiceOfferings(workspaceId),
    sender: await workspaces.getSenderProfile(workspaceId),
    contactedBefore: events.length > 0,
    initialSentOn: events.filter((event) => event.kind === 'sent_initial').at(-1)?.occurredOn ?? null,
    registeredAt: registration.recorded_at,
  };
}

export interface Access {
  readonly role: 'Owner' | 'Rep';
  readonly workspace: { readonly id: string; readonly name: string };
  readonly lead: Lead;
  readonly store: StoreIdentity;
}

/** Membership, then the lead's workspace, then the Rep rule. Anything missing is 404 (no existence leak). */
export async function resolveAccess(
  c: Context<AuthEnvironment>,
  workspaceId: string,
  leadId: string,
  userSub: string,
): Promise<Access | null> {
  const repo = repositoryFor(c);
  const db = c.env.DB as unknown as D1Like;
  const membership = await repo.getActiveMembership(workspaceId, userSub);
  if (membership === null) return null;
  const workspace = await repo.getWorkspace(workspaceId);
  if (workspace === null) return null;
  const lead = await new D1LeadRepository(db).getLead(workspaceId, leadId);
  if (lead === null) return null;
  if (membership.role === 'Rep' && lead.repId !== userSub) return null;
  // The store details are this workspace's own (issue #53), never another workspace's entry for the same URL.
  const store = await new D1StoreRepository(db).getStore(workspaceId, lead.storeUrl);
  if (store === null) return null;
  return { role: membership.role, workspace: { id: workspace.id, name: workspace.name }, lead, store };
}

interface PageArgs {
  readonly access: Access;
  readonly context: LeadContext;
  readonly now: string;
  readonly saved: boolean;
  readonly values: RawObservationInput;
  readonly errors: readonly ObservationInputError[];
  readonly openedAt: number;
  /** Lower half (reply, meeting brief and record), rendered by lead-lower-half. */
  readonly lower: Child;
  /** Result of the last draft action, shown above the draft area. */
  readonly draftNotice?: DraftNotice | null;
  /** Overrides the status (a refused draft action renders the page with 422). */
  readonly status?: 200 | 400 | 422;
}

/**
 * Re-observation is possible only before contact (6.1), and the 30-day validity (4.5) gates the first message.
 * Follow-ups (6.2) fall due 7 and 21 days after it and may legitimately come later than the validity, so a
 * contacted lead keeps the diagnosis as it stood on the day its first message was sent. A re-engaged lead
 * has been re-observed before its new first message, so the newest first message is the reference.
 */
function diagnosisForContactRound(
  access: Access,
  context: LeadContext,
  current: DiagnoseOutcome | null,
): DiagnoseOutcome | null {
  const followUpState = access.lead.state === 'Contacted' || access.lead.state === 'FollowedUp1';
  if (!followUpState || current?.status !== 'expired' || context.initialSentOn === null) return current;
  return diagnose({
    observations: context.observations,
    industry: access.store.industry as Industry,
    catalog: context.catalog,
    diagnosedOn: context.initialSentOn,
    rules: RULES,
  });
}

/** Judges the lead against its stored observations, and lists the usable channels (F1 to F3). */
export function evaluateStored(access: Access, context: LeadContext, now: string) {
  const { lead, store } = access;
  const today = toJstCalendarDate(now);
  const evaluation = evaluateLead({
    lead,
    observations: context.observations,
    industry: store.industry as Industry,
    catalog: context.catalog,
    storeLeads: context.storeLeads,
    stopped: context.stopped,
    today,
    now,
    rules: RULES,
  });
  const diagnosis = diagnosisForContactRound(access, context, evaluation.diagnosis);
  const channels = evaluateChannels({
    eligibility: evaluation.eligibility,
    observations: context.observations,
    sender: context.sender,
    contactedBefore: context.contactedBefore,
  });
  return { evaluation: { ...evaluation, diagnosis }, channels };
}

/**
 * True when a phone or visit contact can be recorded now (4.6): the channel is usable (E1 is no, so the store is
 * eligible), the diagnosis is valid and a fit (the brief is the only material for this contact, so it must build).
 * The record route enforces the same rule.
 */
export function phoneVisitUsable(access: Access, context: LeadContext, now: string): boolean {
  const { evaluation, channels } = evaluateStored(access, context, now);
  const channelUsable = channels.channels.some((entry) => entry.channel === 'phone_visit' && entry.available);
  if (!channelUsable || evaluation.diagnosis === null || evaluation.diagnosis.status !== 'valid') return false;
  const { diagnosis } = evaluation.diagnosis;
  if (diagnosis.fit.status !== 'fit') return false;
  try {
    buildMeetingBrief({
      diagnosis,
      services: context.catalog,
      observations: context.observations,
      municipality: access.store.municipality,
    });
    return true;
  } catch (error) {
    // A diagnosis with unconfirmed evidence has no brief, so there is nothing to contact the store with.
    if (error instanceof MeetingBriefError) return false;
    throw error;
  }
}

/** Renders the detail page for the stored lead state and the given observation values. */
export async function renderPage(c: Context<AuthEnvironment>, shell: ReturnType<typeof shellOf>, args: PageArgs) {
  const { access, context, now, saved, values, errors, openedAt, lower } = args;
  const { lead, store } = access;
  const { evaluation, channels } = evaluateStored(access, context, now);
  const draft = await buildDraftPanel({
    db: c.env.DB as unknown as D1Like,
    shell,
    basePath: `/workspaces/${access.workspace.id}/leads/${lead.id}`,
    role: access.role,
    workspaceId: access.workspace.id,
    lead,
    store,
    observations: context.observations,
    sender: context.sender,
    eligibility: evaluation.eligibility,
    diagnosis: evaluation.diagnosis,
    channels,
    appBaseUrl: c.env.APP_BASE_URL,
    appEnv: c.get('appEnv'),
    requestUrl: c.req.url,
    notice: args.draftNotice ?? null,
    now,
  });
  const readOnly = access.role !== 'Rep' || !EDITABLE_STATES.includes(lead.state);
  return htmlDocument(
    c,
    args.status ?? (errors.length > 0 ? 400 : 200),
    LeadDetailPage({
      shell,
      workspace: access.workspace,
      lead: {
        id: lead.id,
        state: lead.state,
        storeName: store.tradeName,
        industry: store.industry,
        municipality: store.municipality,
        storeUrl: store.normalizedUrl,
        registeredOn: toJstCalendarDate(context.registeredAt),
        lockUntil: lead.lockUntil,
      },
      saved,
      readOnly,
      observations: { values, errors, openedAt },
      eligibility: evaluation.eligibility,
      eligibilityChecks: evaluation.checks,
      diagnosis: evaluation.diagnosis,
      channels,
      draft,
      lower,
    }),
  );
}

function draftNoticeOf(raw: string | undefined): DraftNotice | null {
  return DRAFT_NOTICES.find((notice) => notice === raw) ?? null;
}

type JudgementEvent = Extract<MetricEvent, { name: 'excluded' | 'eligible' | 'fit' | 'not_fit' }>;

/** The newest stored event of a lead among the given names, or null. Payload is the stored JSON text. */
async function latestJudgement(
  db: D1Like,
  leadId: string,
  names: readonly string[],
): Promise<{ name: string; payload: string } | null> {
  const marks = names.map(() => '?').join(', ');
  return db
    .prepare(
      `SELECT name, payload FROM metric_events WHERE lead_id = ? AND name IN (${marks})
       ORDER BY occurred_at DESC, rowid DESC LIMIT 1`,
    )
    .bind(leadId, ...names)
    .first<{ name: string; payload: string }>();
}

function sameJudgement(stored: { name: string; payload: string } | null, event: JudgementEvent): boolean {
  if (stored === null || stored.name !== event.name) return false;
  const a = JSON.parse(stored.payload) as Record<string, unknown>;
  const b = event.payload as Record<string, unknown>;
  const keys = Object.keys(b);
  return Object.keys(a).length === keys.length && keys.every((key) => a[key] === b[key]);
}

/**
 * 11.6: one measurement event per judgement that an observation save makes. An exclusion and a not-fit diagnosis
 * carry their reason (a minor-issue one also its primary axis); a fit diagnosis carries its primary axis. Held and
 * HQ-routed results record nothing here. A judgement is recorded only when it differs from the newest one stored
 * for that lead, so saving the same observations again does not count twice in the funnel or the weekly report.
 */
async function recordJudgements(
  db: D1Like,
  workspaceId: string,
  leadId: string,
  evaluation: LeadEvaluation,
  now: string,
): Promise<void> {
  const record = async (event: JudgementEvent, group: readonly string[]) => {
    if (sameJudgement(await latestJudgement(db, leadId, group), event)) return;
    await recordMetricEvent(db, { id: crypto.randomUUID(), workspaceId, leadId, event, occurredAt: now });
  };
  const { eligibility, diagnosis } = evaluation;
  const eligibilityGroup = ['excluded', 'eligible'];
  const fitGroup = ['fit', 'not_fit'];
  if (eligibility.status === 'excluded') {
    await record({ name: 'excluded', payload: { reason: eligibility.reason } }, eligibilityGroup);
  } else if (eligibility.status === 'eligible') {
    await record({ name: 'eligible', payload: {} }, eligibilityGroup);
  }
  if (diagnosis?.status !== 'valid') return;
  const { fit } = diagnosis.diagnosis;
  if (fit.status === 'fit') {
    await record({ name: 'fit', payload: { primaryAxis: fit.primaryAxis } }, fitGroup);
  } else if (fit.reason === 'minor_issue') {
    await record({ name: 'not_fit', payload: { reason: fit.reason, primaryAxis: fit.primaryAxis } }, fitGroup);
  } else {
    await record({ name: 'not_fit', payload: { reason: fit.reason } }, fitGroup);
  }
}

export function createLeadDetailRoutes(deps: AuthDeps): Hono<AuthEnvironment> {
  const router = new Hono<AuthEnvironment>();
  const session = sessionWithSidebar(deps);

  router.get('/workspaces/:id/leads/:leadId', session, async (c) => {
    const user = currentUser(c);
    const shell = shellOf(c, user);
    const workspaceId = c.req.param('id');
    const access = await resolveAccess(c, workspaceId, c.req.param('leadId'), user.sub);
    if (access === null) return errorResponse(c, shell, 'notFound');
    const db = c.env.DB as unknown as D1Like;
    const context = await loadContext(db, workspaceId, access.lead);
    return renderPage(c, shell, {
      access,
      context,
      now: nowJst(deps),
      saved: c.req.query('saved') === '1',
      values: observationSetToInput(context.observations),
      errors: [],
      openedAt: nowSeconds(deps),
      lower: await renderLowerHalf({
        db,
        shell,
        access,
        observations: context.observations,
        catalog: context.catalog,
        today: toJstCalendarDate(nowJst(deps)),
        phoneVisitUsable: phoneVisitUsable(access, context, nowJst(deps)),
        notice: c.req.query('notice'),
      }),
      draftNotice: draftNoticeOf(c.req.query('draft')),
    });
  });

  router.post('/workspaces/:id/leads/:leadId/observations', session, async (c) => {
    const user = currentUser(c);
    const shell = shellOf(c, user);
    if (!isSameOriginRequest(c.req.raw)) return errorResponse(c, shell, 'forbidden');
    const workspaceId = c.req.param('id');
    const access = await resolveAccess(c, workspaceId, c.req.param('leadId'), user.sub);
    if (access === null) return errorResponse(c, shell, 'notFound');
    if (access.role !== 'Rep') return errorResponse(c, shell, 'forbidden');
    const { lead, store } = access;
    if (!EDITABLE_STATES.includes(lead.state)) return errorResponse(c, shell, 'conflict');

    const db = c.env.DB as unknown as D1Like;
    const form = (await c.req.parseBody()) as Record<string, unknown>;
    const now = nowJst(deps);
    const today = toJstCalendarDate(now);
    const raw = rawObservationsFromForm(form);
    const parsed = parseObservationInput(raw, {
      policy: evidencePolicyOf(store.normalizedUrl),
      today,
      limits: LEADS_CONFIG.observation,
    });
    const context = await loadContext(db, workspaceId, lead);
    if (!parsed.ok) {
      return renderPage(c, shell, {
        access,
        context,
        now,
        saved: false,
        values: raw,
        errors: parsed.errors,
        openedAt: nowSeconds(deps),
        lower: await renderLowerHalf({
          db,
          shell,
          access,
          observations: context.observations,
          catalog: context.catalog,
          today,
          phoneVisitUsable: phoneVisitUsable(access, context, now),
          notice: undefined,
        }),
      });
    }

    // Judge first (pure), then write: observations, the diagnosis when valid, and the lead status.
    const evaluation = evaluateLead({
      lead,
      observations: parsed.set,
      industry: store.industry as Industry,
      catalog: context.catalog,
      storeLeads: context.storeLeads,
      stopped: context.stopped,
      today,
      now,
      rules: RULES,
    });
    const leads = new D1LeadRepository(db);
    await leads.saveObservations(workspaceId, lead.id, parsed.set);
    if (evaluation.diagnosis?.status === 'valid') {
      await leads.saveDiagnosis(workspaceId, lead.id, {
        id: crypto.randomUUID(),
        diagnosis: evaluation.diagnosis.diagnosis,
        createdAt: now,
      });
    }
    await leads.updateLeadStatus(workspaceId, lead.id, {
      state: evaluation.lead.state,
      eligibility: evaluation.eligibility.status,
      lockUntil: evaluation.lead.lockUntil,
      nextDueOn: evaluation.lead.nextDueOn,
      dormantCount: evaluation.lead.dormantCount,
    });

    await recordJudgements(db, workspaceId, lead.id, evaluation, now);
    // 11.6: seconds spent on the form. A missing or out-of-range start time is not recorded; the save still counts.
    const openedRaw = typeof form.openedAt === 'string' ? form.openedAt : '';
    if (WHOLE_NUMBER.test(openedRaw)) {
      const seconds = nowSeconds(deps) - Number(openedRaw);
      if (seconds >= 0 && seconds <= LEADS_CONFIG.observation.timingMaxSeconds) {
        await recordMetricEvent(db, {
          id: crypto.randomUUID(),
          workspaceId,
          leadId: lead.id,
          event: { name: 'observation_time', payload: { seconds } },
          occurredAt: now,
        });
      }
    }
    return c.redirect(`/workspaces/${workspaceId}/leads/${lead.id}?saved=1`, 303);
  });

  return router;
}
