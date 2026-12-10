// Lead list and store registration (requirements 2, 4.2, 6.2, 6.3, 11.4, 11.5).
// Every workspace route checks membership first (non-member: 404). Registration is a Rep action,
// so an Owner gets 403. Every POST checks the same-origin header before reading the body.
import { Hono } from 'hono';
import rawRules from '../../../config/rules.json';
import rawLeadsConfig from '../../../config/leads.json';
import { isSameOriginRequest } from '../auth/csrf';
import { randomToken, sha256Hex } from '../auth/crypto';
import { requireSession } from '../auth/session';
import type { AuthEnvironment } from '../auth/bindings';
import { loadRules, type Rules } from '../../core/config';
import type { D1Like } from '../adapters/d1/database';
import { D1LeadRegistry, type DueFilter, type LeadListFilter } from '../adapters/d1/lead-registry';
import { D1LeadRepository } from '../adapters/d1/leads';
import { recordMetricEvent } from '../adapters/d1/metrics';
import {
  isDuplicateLockActive,
  registrationLockUntil,
  toJstCalendarDate,
  addCalendarDays,
} from '../../core/lead-state';
import { resolveStoreUrl, StoreUrlError } from '../../core/url';
import type { HostRule } from '../../core/evidence-url';
import {
  AXES,
  INDUSTRIES,
  LEAD_STATES,
  type Axis,
  type Industry,
  type LeadState,
  type StoreIdentity,
} from '../../core/types';
import { htmlDocument } from '../views/render';
import { LeadsPage, type LeadFilterValues } from '../views/leads';
import { LeadNewPage, type LeadFormValues } from '../views/lead-new';
import { StatusPage } from '../views/status';
import { t } from '../i18n';
import { type AuthDeps, currentUser, nowJst, repositoryFor, shellOf } from './shared';
import type { Shell } from '../views/render';
import type { Context } from 'hono';

// config/leads.json: list and registration limits. Every value must be a positive integer.
export interface LeadsConfig {
  readonly list: { readonly maxRows: number; readonly searchMaxLength: number; readonly dueWindowDays: number };
  readonly registration: {
    readonly storeUrlMaxLength: number;
    readonly tradeNameMaxLength: number;
    readonly municipalityMaxLength: number;
  };
  readonly observation: {
    readonly maxCount: number;
    readonly comparisonMaxCount: number;
    readonly timingMaxSeconds: number;
  };
  readonly evidence: {
    readonly maxLength: number;
    readonly maps: readonly HostRule[];
    readonly booking: readonly HostRule[];
    readonly sns: readonly HostRule[];
  };
}

function positiveInteger(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new TypeError(`leads_config_invalid:${path}`);
  }
  return value;
}

function hostRules(value: unknown, path: string): HostRule[] {
  if (!Array.isArray(value) || value.length === 0) throw new TypeError(`leads_config_invalid:${path}`);
  return value.map((entry, index) => {
    const rule = entry as Partial<Record<keyof HostRule, unknown>>;
    const host = rule?.host;
    const pathPrefix = rule?.pathPrefix;
    const hostOk = typeof host === 'string' && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host);
    const pathOk = typeof pathPrefix === 'string' && pathPrefix.startsWith('/');
    if (!hostOk || !pathOk) throw new TypeError(`leads_config_invalid:${path}[${index}]`);
    return { host: host as string, pathPrefix: pathPrefix as string };
  });
}

export function loadLeadsConfig(raw: unknown): LeadsConfig {
  const root = raw as Record<string, Record<string, unknown>>;
  const list = root?.list ?? {};
  const registration = root?.registration ?? {};
  const observation = root?.observation ?? {};
  const evidence = root?.evidence ?? {};
  return {
    observation: {
      maxCount: positiveInteger(observation.maxCount, 'observation.maxCount'),
      comparisonMaxCount: positiveInteger(observation.comparisonMaxCount, 'observation.comparisonMaxCount'),
      timingMaxSeconds: positiveInteger(observation.timingMaxSeconds, 'observation.timingMaxSeconds'),
    },
    evidence: {
      maxLength: positiveInteger(evidence.maxLength, 'evidence.maxLength'),
      maps: hostRules(evidence.maps, 'evidence.maps'),
      booking: hostRules(evidence.booking, 'evidence.booking'),
      sns: hostRules(evidence.sns, 'evidence.sns'),
    },
    list: {
      maxRows: positiveInteger(list.maxRows, 'list.maxRows'),
      searchMaxLength: positiveInteger(list.searchMaxLength, 'list.searchMaxLength'),
      dueWindowDays: positiveInteger(list.dueWindowDays, 'list.dueWindowDays'),
    },
    registration: {
      storeUrlMaxLength: positiveInteger(registration.storeUrlMaxLength, 'registration.storeUrlMaxLength'),
      tradeNameMaxLength: positiveInteger(registration.tradeNameMaxLength, 'registration.tradeNameMaxLength'),
      municipalityMaxLength: positiveInteger(registration.municipalityMaxLength, 'registration.municipalityMaxLength'),
    },
  };
}

export const LEADS_CONFIG = loadLeadsConfig(rawLeadsConfig);
const RULES: Rules = loadRules(rawRules);
const DUE_FILTERS: readonly DueFilter[] = ['overdue', 'today', 'next7'];
const LEAD_STATE_SET: readonly string[] = LEAD_STATES;
const AXIS_SET: readonly string[] = AXES;
const INDUSTRY_SET: readonly string[] = INDUSTRIES;

export type ErrorKind = 'notFound' | 'forbidden' | 'badRequest' | 'conflict';

export function errorResponse(c: Context<AuthEnvironment>, shell: Shell, kind: ErrorKind) {
  const messages: Record<ErrorKind, { status: 400 | 403 | 404 | 409; title: string; body: string }> = {
    notFound: { status: 404, title: t('error.notFound.title'), body: t('error.notFound.body') },
    forbidden: { status: 403, title: t('status.forbidden.title'), body: t('status.forbidden.body') },
    badRequest: { status: 400, title: t('status.badRequest.title'), body: t('status.badRequest.body') },
    conflict: { status: 409, title: t('status.conflict.title'), body: t('status.conflict.body') },
  };
  const message = messages[kind];
  return htmlDocument(
    c,
    message.status,
    StatusPage({
      shell,
      title: message.title,
      body: message.body,
      actionHref: '/workspaces',
      actionLabel: t('workspaces.title'),
    }),
  );
}

/** Reads a query value that must be one of a closed set; absent or "all" means no filter. */
function choice<T extends string>(raw: string | undefined, allowed: readonly string[]): T | null | undefined {
  if (raw === undefined || raw === '' || raw === 'all') return null;
  return allowed.includes(raw) ? (raw as T) : undefined;
}

function formText(form: Record<string, unknown>, name: string): string {
  const value = form[name];
  return typeof value === 'string' ? value.trim() : '';
}

/** Maps a StoreUrlError code to the fixed copy key. */
function storeUrlErrorKey(error: StoreUrlError): string {
  if (error.code === 'unsupported_scheme') return 'leads.error.storeUrlScheme';
  if (error.code === 'no_store_url' || error.code === 'empty') return 'leads.error.storeUrlMissing';
  return 'leads.error.storeUrlInvalid';
}

export function createLeadRoutes(deps: AuthDeps): Hono<AuthEnvironment> {
  const router = new Hono<AuthEnvironment>();
  const session = requireSession(deps);
  const leadsDb = (c: Context<AuthEnvironment>) => c.env.DB as unknown as D1Like;

  router.get('/workspaces/:id/leads', session, async (c) => {
    const user = currentUser(c);
    const shell = shellOf(c, user);
    const repo = repositoryFor(c);
    const workspaceId = c.req.param('id');
    const membership = await repo.getActiveMembership(workspaceId, user.sub);
    const workspace = membership === null ? null : await repo.getWorkspace(workspaceId);
    if (membership === null || workspace === null) return errorResponse(c, shell, 'notFound');

    const query = c.req.query();
    const state = choice<LeadState>(query.state, LEAD_STATE_SET);
    const axis = choice<Axis>(query.axis, AXIS_SET);
    const due = choice<DueFilter>(query.due, DUE_FILTERS);
    const q = (query.q ?? '').trim();
    if (state === undefined || axis === undefined || due === undefined) return errorResponse(c, shell, 'badRequest');
    if (q.length > LEADS_CONFIG.list.searchMaxLength) return errorResponse(c, shell, 'badRequest');

    const today = toJstCalendarDate(nowJst(deps));
    const filter: LeadListFilter = {
      repSub: membership.role === 'Rep' ? user.sub : null,
      state,
      primaryAxis: axis,
      due,
      today,
      windowEnd: addCalendarDays(today, LEADS_CONFIG.list.dueWindowDays),
      storeNameContains: q === '' ? null : q,
      limit: LEADS_CONFIG.list.maxRows,
    };
    const registry = new D1LeadRegistry(leadsDb(c));
    const rows = await registry.listLeads(workspace.id, filter);
    const matchingTotal = await registry.countLeads(workspace.id, filter);
    // The scope is the workspace (Owner) or the Rep's own leads, before any filter is applied.
    const scopeTotal = await registry.countLeads(workspace.id, {
      ...filter,
      state: null,
      primaryAxis: null,
      due: null,
      storeNameContains: null,
    });
    const filters: LeadFilterValues = {
      state: state ?? 'all',
      axis: axis ?? 'all',
      due: due ?? 'all',
      q,
    };
    return htmlDocument(
      c,
      200,
      LeadsPage({
        shell,
        workspace: { id: workspace.id, name: workspace.name },
        leads: rows,
        scopeTotal,
        matchingTotal,
        filters,
        filtered: state !== null || axis !== null || due !== null || q !== '',
        canRegister: membership.role === 'Rep',
        registered: query.registered === '1',
        isOwnerView: membership.role === 'Owner',
      }),
    );
  });

  router.get('/workspaces/:id/leads/new', session, async (c) => {
    const user = currentUser(c);
    const shell = shellOf(c, user);
    const repo = repositoryFor(c);
    const workspaceId = c.req.param('id');
    const membership = await repo.getActiveMembership(workspaceId, user.sub);
    const workspace = membership === null ? null : await repo.getWorkspace(workspaceId);
    if (membership === null || workspace === null) return errorResponse(c, shell, 'notFound');
    if (membership.role !== 'Rep') return errorResponse(c, shell, 'forbidden');
    return htmlDocument(
      c,
      200,
      LeadNewPage({
        shell,
        workspace: { id: workspace.id, name: workspace.name },
        values: emptyFormValues(),
      }),
    );
  });

  router.post('/workspaces/:id/leads/new', session, async (c) => {
    const user = currentUser(c);
    const shell = shellOf(c, user);
    if (!isSameOriginRequest(c.req.raw)) return errorResponse(c, shell, 'forbidden');
    const repo = repositoryFor(c);
    const workspaceId = c.req.param('id');
    const membership = await repo.getActiveMembership(workspaceId, user.sub);
    const workspace = membership === null ? null : await repo.getWorkspace(workspaceId);
    if (membership === null || workspace === null) return errorResponse(c, shell, 'notFound');
    if (membership.role !== 'Rep') return errorResponse(c, shell, 'forbidden');

    const form = (await c.req.parseBody()) as Record<string, unknown>;
    const values: LeadFormValues = {
      ownSiteUrl: formText(form, 'ownSiteUrl'),
      mapsUrl: formText(form, 'mapsUrl'),
      tradeName: formText(form, 'tradeName'),
      industry: formText(form, 'industry'),
      municipality: formText(form, 'municipality'),
    };
    // 400 for invalid input; 409 for a refusal by the stop ledger or the duplicate lock (4.2).
    const rejected = (key: string, status: 400 | 409 = 400) =>
      htmlDocument(
        c,
        status,
        LeadNewPage({ shell, workspace: { id: workspace.id, name: workspace.name }, values, errorKey: key }),
      );

    const { registration } = LEADS_CONFIG;
    if (
      values.ownSiteUrl.length > registration.storeUrlMaxLength ||
      values.mapsUrl.length > registration.storeUrlMaxLength
    ) {
      return rejected('leads.error.storeUrlInvalid');
    }
    if (
      values.tradeName === '' ||
      values.tradeName.length > registration.tradeNameMaxLength ||
      values.municipality === '' ||
      values.municipality.length > registration.municipalityMaxLength ||
      !INDUSTRY_SET.includes(values.industry)
    ) {
      return rejected('leads.error.fieldsInvalid');
    }

    // The own site decides the identity when present; an invalid own site is refused, never replaced by the Maps URL.
    let storeUrl: string;
    try {
      storeUrl = resolveStoreUrl({
        ownSiteUrl: values.ownSiteUrl === '' ? null : values.ownSiteUrl,
        mapsUrl: values.mapsUrl === '' ? null : values.mapsUrl,
      });
    } catch (error) {
      if (error instanceof StoreUrlError) return rejected(storeUrlErrorKey(error));
      throw error;
    }

    const leads = new D1LeadRegistry(leadsDb(c));
    const ledger = new D1LeadRepository(leadsDb(c));
    const now = nowJst(deps);
    const today = toJstCalendarDate(now);

    // Pre-checks give the reason. The INSERT below repeats the stop-ledger and lock checks atomically.
    const refusal = await registrationRefusal(ledger, leads, workspaceId, storeUrl, now);
    if (refusal !== null) return rejected(refusal, 409);

    const store: StoreIdentity = {
      normalizedUrl: storeUrl,
      tradeName: values.tradeName,
      industry: values.industry as Industry,
      municipality: values.municipality,
    };
    const leadId = crypto.randomUUID();
    const created = await leads.registerLead({
      store,
      leadId,
      workspaceId,
      storeUrl,
      repSub: user.sub,
      lockUntil: registrationLockUntil(today, RULES),
      optOutTokenHash: await sha256Hex(randomToken(RULES.optOut.tokenMinBytes)),
      today,
      recordedAt: deps.now().toISOString(),
    });
    if (!created) {
      const reason = await registrationRefusal(ledger, leads, workspaceId, storeUrl, now);
      return rejected(reason ?? 'leads.error.duplicate', 409);
    }
    // 11.6: the funnel's first stage. Written after the lead row exists, so the lead ownership check passes.
    await recordMetricEvent(leadsDb(c), {
      id: crypto.randomUUID(),
      workspaceId,
      leadId,
      event: { name: 'registered', payload: {} },
      occurredAt: now,
    });
    return c.redirect(`/workspaces/${workspaceId}/leads?registered=1`, 303);
  });

  return router;
}

/** Stop ledger (4.2 rule 1) and duplicate lock (4.2 rule 5, 6.2). Returns the copy key of the refusal, or null. */
async function registrationRefusal(
  ledger: D1LeadRepository,
  leads: D1LeadRegistry,
  workspaceId: string,
  storeUrl: string,
  now: string,
): Promise<string | null> {
  if ((await ledger.getOptOut(workspaceId, storeUrl)) !== null) return 'leads.error.stopped';
  const existing = await leads.leadsForStore(workspaceId, storeUrl);
  if (existing.some((lead) => isDuplicateLockActive(lead, now))) return 'leads.error.duplicate';
  return null;
}

function emptyFormValues(): LeadFormValues {
  return { ownSiteUrl: '', mapsUrl: '', tradeName: '', industry: 'restaurant', municipality: '' };
}
