// Weekly report routes (requirements 2, 9). Every route checks workspace membership first (non-member: 404).
// A Rep sees and confirms only their own report. An Owner sees only a rep's confirmed report, never a draft.
// Confirmation stores the aggregates; a confirmed report is never recounted, so later events cannot change it.
// The week is the JST Monday-to-Sunday week that contains the given day (default: the current JST week).
import type { Context } from 'hono';
import { Hono } from 'hono';
import { D1LeadRepository, type WeeklyReportRecord } from '../adapters/d1/leads';
import type { D1Like } from '../adapters/d1/database';
import type { AuthEnvironment } from '../auth/bindings';
import { isSameOriginRequest } from '../auth/csrf';
import type { WeeklyNarrativeWriter } from '../../core/ports';
import { type SummaryLimits, isWeekEnded, jstWeekStart, verifyWeeklySummary } from '../../core/weekly-report';
import type { CalendarDate, WeeklyAggregates } from '../../core/types';
import type { WeeklyCounts } from '../adapters/d1/weekly-source';
import { summarizeWithVerification } from './ai-summary';
import { t } from '../i18n';
import { htmlDocument, type Shell } from '../views/render';
import { StatusPage } from '../views/status';
import { OwnerWeeklyLandingPage, WeeklyReportPage, type WeeklyReportView, isEmptyWeek } from '../views/weekly-report';
import { SUMMARY_KEY_HEADER, SUMMARY_MODEL_HEADER } from '../static/byok-client';
import { type AuthDeps, currentUser, nowJst, repositoryFor, shellOf, sessionWithSidebar } from './shared';

/**
 * Counts one rep's week (production: D1WeeklyAggregateSource). A failure must be thrown, never replaced by zeros.
 */
export interface WeeklyAggregateSource {
  aggregate(workspaceId: string, repSub: string, weekStart: CalendarDate): Promise<WeeklyCounts>;
}

/** Summary generation (Gemini adapter) and the limits of config/rules.json (weeklyReport). */
export interface WeeklyReportOptions {
  readonly writer: WeeklyNarrativeWriter;
  readonly limits: SummaryLimits;
  /** Longest summary text accepted at confirmation. */
  readonly narrativeMaxChars: number;
}

const DAY_MS = 86_400_000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Monday of the JST week that holds the given YYYY-MM-DD day, or null when the text is not a real date. */
function weekStartOfDay(value: string): CalendarDate | null {
  if (!DATE_PATTERN.test(value)) return null;
  if (new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) return null;
  return jstWeekStart(`${value}T00:00:00+09:00`);
}

function addDays(date: CalendarDate, days: number): CalendarDate {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function errorResponse(
  c: Context<AuthEnvironment>,
  shell: Shell,
  kind: 'notFound' | 'forbidden' | 'conflict' | 'badRequest' | 'weekNotEnded',
) {
  const messages = {
    weekNotEnded: {
      status: 409,
      title: t('weekly.error.notEnded.title'),
      body: t('weekly.error.notEnded.body'),
    },
    notFound: {
      status: 404,
      title: t('error.notFound.title'),
      body: t('error.notFound.body'),
    },
    forbidden: {
      status: 403,
      title: t('status.forbidden.title'),
      body: t('status.forbidden.body'),
    },
    conflict: {
      status: 409,
      title: t('status.conflict.title'),
      body: t('status.conflict.body'),
    },
    badRequest: {
      status: 400,
      title: t('status.badRequest.title'),
      body: t('status.badRequest.body'),
    },
  } as const;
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

function leadRepository(c: Context<AuthEnvironment>): D1LeadRepository {
  return new D1LeadRepository(c.env.DB as unknown as D1Like);
}

function reportBase(workspaceId: string): string {
  return `/workspaces/${workspaceId}/weekly-report`;
}

function lastDayOf(weekStart: CalendarDate): CalendarDate {
  return addDays(weekStart, 6);
}

export function createWeeklyReportRoutes(
  deps: AuthDeps,
  sourceFor: (db: D1Like) => WeeklyAggregateSource,
  options: WeeklyReportOptions,
): Hono<AuthEnvironment> {
  const router = new Hono<AuthEnvironment>();
  const session = sessionWithSidebar(deps);

  router.get('/workspaces/:id/weekly-report', session, async (c) => {
    const user = currentUser(c);
    const workspaceId = c.req.param('id');
    const shell = shellOf(c, user);
    const repository = repositoryFor(c);
    const membership = await repository.getActiveMembership(workspaceId, user.sub);
    const workspace = membership === null ? null : await repository.getWorkspace(workspaceId);
    if (membership === null || workspace === null) return errorResponse(c, shell, 'notFound');

    const weekParam = c.req.query('week');
    const isOwner = membership.role === 'Owner';
    const repParam = c.req.query('rep');

    // Owner without a chosen Rep: the landing lists Reps and their confirmed weeks (never drafts).
    if (isOwner && (repParam === undefined || repParam.length === 0)) {
      const selected = weekParam === undefined || weekParam === '' ? null : weekStartOfDay(weekParam);
      if (weekParam !== undefined && weekParam !== '' && selected === null)
        return errorResponse(c, shell, 'badRequest');
      const overview = await leadRepository(c).listConfirmedWeeklyReports(workspaceId);
      const reps = overview.reps.map((rep) => ({
        ...rep,
        confirmedWeeks: selected === null ? rep.confirmedWeeks : rep.confirmedWeeks.filter((week) => week === selected),
      }));
      return htmlDocument(
        c,
        200,
        OwnerWeeklyLandingPage({
          shell,
          landing: {
            workspace: { id: workspace.id, name: workspace.name },
            weekStart: selected,
            reps,
          },
        }),
      );
    }

    const weekStart = weekParam === undefined ? jstWeekStart(nowJst(deps)) : weekStartOfDay(weekParam);
    if (weekStart === null) return errorResponse(c, shell, 'badRequest');

    let repSub = user.sub;
    if (isOwner) {
      repSub = repParam ?? '';
    } else if (repParam !== undefined && repParam !== user.sub) {
      return errorResponse(c, shell, 'forbidden');
    }

    const stored = await leadRepository(c).getWeeklyReport(workspaceId, repSub, weekStart);
    const confirmed = stored?.status === 'confirmed' ? stored : null;
    const weekEnded = isWeekEnded(weekStart, nowJst(deps));

    // A confirmed report shows its stored values as they were. A Rep's draft is counted now. An Owner
    // never sees a draft: without a confirmed report the screen says so and counts nothing.
    let aggregates: WeeklyAggregates | null = null;
    let retroactiveRecorded = 0;
    if (confirmed !== null) {
      aggregates = confirmed.aggregates;
      retroactiveRecorded = confirmed.retroactiveRecorded;
    } else if (!isOwner) {
      const counts = await sourceFor(c.env.DB as unknown as D1Like).aggregate(workspaceId, repSub, weekStart);
      aggregates = counts.aggregates;
      retroactiveRecorded = counts.retroactiveRecorded;
    }

    const view: WeeklyReportView = {
      workspace: { id: workspace.id, name: workspace.name },
      viewerRole: membership.role,
      repSub,
      weekStart,
      weekLastDay: lastDayOf(weekStart),
      aggregates,
      status: confirmed !== null ? 'confirmed' : aggregates !== null ? 'draft' : null,
      narrative: confirmed?.narrative ?? null,
      retroactiveRecorded,
      canConfirm: !isOwner && confirmed === null && weekEnded,
      weekEnded,
      confirmed: c.req.query('confirmed') === '1',
      summaryDropped: c.req.query('summary') === 'dropped',
    };
    return htmlDocument(c, 200, WeeklyReportPage({ shell, report: view }));
  });

  // Rep only: confirms the Rep's own report for one week. The counted aggregates are stored once, by a
  // conditional write, so a concurrent second confirmation gets 409 and the first values stay.
  router.post('/workspaces/:id/weekly-report/confirm', session, async (c) => {
    const user = currentUser(c);
    const workspaceId = c.req.param('id');
    const shell = shellOf(c, user);
    if (!isSameOriginRequest(c.req.raw)) return errorResponse(c, shell, 'forbidden');
    const membership = await repositoryFor(c).getActiveMembership(workspaceId, user.sub);
    if (membership === null) return errorResponse(c, shell, 'notFound');
    if (membership.role !== 'Rep') return errorResponse(c, shell, 'forbidden');

    const form = await c.req.parseBody();
    const weekStart = typeof form.week === 'string' ? weekStartOfDay(form.week) : null;
    if (weekStart === null) return errorResponse(c, shell, 'badRequest');

    // Only a week that has ended (Sunday 24:00 JST passed) can be confirmed: its totals are then final (requirements 9).
    if (!isWeekEnded(weekStart, nowJst(deps))) return errorResponse(c, shell, 'weekNotEnded');

    const repository = leadRepository(c);
    const existing = await repository.getWeeklyReport(workspaceId, user.sub, weekStart);
    if (existing?.status === 'confirmed') return errorResponse(c, shell, 'conflict');

    const counts = await sourceFor(c.env.DB as unknown as D1Like).aggregate(workspaceId, user.sub, weekStart);
    // The summary text comes from the browser: it is kept only if it still passes the numeric check
    // against these totals and the length cap. Otherwise the report is saved as totals only, and says so.
    const submitted = typeof form.narrative === 'string' ? form.narrative.trim() : '';
    const narrative =
      submitted !== '' &&
      submitted.length <= options.narrativeMaxChars &&
      !isEmptyWeek(counts.aggregates) &&
      verifyWeeklySummary(submitted, counts.aggregates, options.limits)
        ? submitted
        : null;
    const record: WeeklyReportRecord = {
      id: crypto.randomUUID(),
      repSub: user.sub,
      weekStart,
      aggregates: counts.aggregates,
      narrative,
      status: 'confirmed',
      retroactiveRecorded: counts.retroactiveRecorded,
    };
    if (!(await repository.confirmWeeklyReport(workspaceId, record))) return errorResponse(c, shell, 'conflict');
    const dropped = submitted !== '' && narrative === null ? '&summary=dropped' : '';
    return c.redirect(`${reportBase(workspaceId)}?week=${weekStart}&confirmed=1${dropped}`, 303);
  });

  // Rep only: writes the summary for the Rep's own draft. The Gemini key and model arrive in request
  // headers from the browser, are used for this one request and are never stored, logged or echoed.
  // One generation, one regeneration at most; any failure returns "table only" with its reason.
  router.post('/workspaces/:id/weekly-report/summary', session, async (c) => {
    const user = currentUser(c);
    const workspaceId = c.req.param('id');
    if (!isSameOriginRequest(c.req.raw)) return c.json({ status: 'forbidden' }, 403);
    const membership = await repositoryFor(c).getActiveMembership(workspaceId, user.sub);
    if (membership === null) return c.json({ status: 'not_found' }, 404);
    if (membership.role !== 'Rep') return c.json({ status: 'forbidden' }, 403);

    const form = await c.req.parseBody();
    const weekStart = typeof form.week === 'string' ? weekStartOfDay(form.week) : null;
    if (weekStart === null) return c.json({ status: 'bad_request' }, 400);
    const existing = await leadRepository(c).getWeeklyReport(workspaceId, user.sub, weekStart);
    if (existing?.status === 'confirmed') return c.json({ status: 'conflict' }, 409);

    const { aggregates } = await sourceFor(c.env.DB as unknown as D1Like).aggregate(workspaceId, user.sub, weekStart);
    if (isEmptyWeek(aggregates)) return c.json({ status: 'no_activity' });

    const outcome = await summarizeWithVerification(
      options.writer,
      aggregates,
      {
        provider: 'gemini',
        modelName: c.req.header(SUMMARY_MODEL_HEADER) ?? '',
        apiKey: c.req.header(SUMMARY_KEY_HEADER) ?? '',
      },
      options.limits,
    );
    return outcome.status === 'summary'
      ? c.json({ status: 'summary', text: outcome.text })
      : c.json({ status: 'table_only', reason: outcome.reason });
  });

  return router;
}
