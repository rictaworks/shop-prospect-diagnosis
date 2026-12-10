// Dashboard (requirements 2, 6.1, 6.2, 6.3, 7, 10, 11.5). Every workspace route checks membership first
// (non-member: 404). A Rep sees counts and lists for their own leads; an Owner sees the whole workspace.
// Notifications are always the signed-in user's own. Dates are JST calendar days.
import { Hono } from 'hono';
import type { AuthEnvironment } from '../auth/bindings';
import { requireSession } from '../auth/session';
import { isSameOriginRequest } from '../auth/csrf';
import { D1NotificationRepository } from '../adapters/d1/notifications';
import dashboardConfigRaw from '../../../config/dashboard.json';
import type { D1Like } from '../adapters/d1/database';
import { D1DashboardRepository } from '../adapters/d1/dashboard';
import { toJstCalendarDate } from '../../core/lead-state';
import { addDays, jstWeekStart } from '../../core/weekly-report';
import { LEAD_STATES, type LeadState } from '../../core/types';
import { htmlDocument } from '../views/render';
import { DashboardPage, type DashboardViewModel } from '../views/dashboard';
import { StatusPage } from '../views/status';
import { t } from '../i18n';
import { type AuthDeps, currentUser, nowJst, repositoryFor, shellOf } from './shared';

// config/dashboard.json: list limits. Counts are never capped; only the rows shown are. Every value must be a positive integer.
export interface DashboardConfig {
  readonly list: { readonly maxRows: number };
  readonly notifications: { readonly maxRows: number };
}

function positiveInteger(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new TypeError(`dashboard_config_invalid:${path}`);
  }
  return value;
}

export function loadDashboardConfig(raw: unknown): DashboardConfig {
  const root = raw as Record<string, Record<string, unknown> | undefined>;
  const list = root?.list ?? {};
  const notifications = root?.notifications ?? {};
  return {
    list: { maxRows: positiveInteger(list.maxRows, 'list.maxRows') },
    notifications: { maxRows: positiveInteger(notifications.maxRows, 'notifications.maxRows') },
  };
}

const DASHBOARD_CONFIG = loadDashboardConfig(dashboardConfigRaw);

export function createDashboardRoutes(deps: AuthDeps): Hono<AuthEnvironment> {
  const router = new Hono<AuthEnvironment>();
  const session = requireSession(deps);

  // The bare address has no workspace of its own, so it leads to the workspace chooser.
  router.get('/dashboard', session, (c) => c.redirect('/workspaces', 303));

  router.get('/workspaces/:id/dashboard', session, async (c) => {
    const user = currentUser(c);
    const shell = shellOf(c, user);
    const repo = repositoryFor(c);
    const workspaceId = c.req.param('id');
    const membership = await repo.getActiveMembership(workspaceId, user.sub);
    const workspace = membership === null ? null : await repo.getWorkspace(workspaceId);
    if (membership === null || workspace === null) {
      return htmlDocument(
        c,
        404,
        StatusPage({ shell, title: t('error.notFound.title'), body: t('error.notFound.body'), actionHref: '/workspaces', actionLabel: t('workspaces.title') }),
      );
    }

    const now = nowJst(deps);
    const today = toJstCalendarDate(now);
    const repSub = membership.role === 'Rep' ? user.sub : null;
    const dashboard = new D1DashboardRepository(c.env.DB as unknown as D1Like);

    const weekStart = jstWeekStart(`${today}T00:00:00+09:00`);
    const [countsByState, dueToday, replies, notifications, meetingsThisWeek] = await Promise.all([
      dashboard.countByState(workspaceId, repSub),
      dashboard.followUpsDue(workspaceId, repSub, today, DASHBOARD_CONFIG.list.maxRows),
      dashboard.repliesToConfirm(workspaceId, repSub, DASHBOARD_CONFIG.list.maxRows),
      dashboard.unreadNotifications(workspaceId, user.sub, DASHBOARD_CONFIG.notifications.maxRows),
      dashboard.meetingsScheduledBetween(workspaceId, repSub, weekStart, addDays(weekStart, 7)),
    ]);

    const stateCounts = LEAD_STATES.map((state: LeadState) => ({ state, count: countsByState.get(state) ?? 0 }));
    const model: DashboardViewModel = {
      shell,
      workspace: { id: workspace.id, name: workspace.name },
      isOwnerView: membership.role === 'Owner',
      today,
      stateCounts,
      totalLeads: stateCounts.reduce((sum, row) => sum + row.count, 0),
      dueToday,
      replies,
      notifications,
      readyToSend: countsByState.get('Ready') ?? 0,
      meetingsThisWeek,
    };
    return htmlDocument(c, 200, DashboardPage(model));
  });

  // Marks one of the signed-in user's own unread notifications as read. Same-origin first, then membership.
  router.post('/workspaces/:id/dashboard/notifications/:notificationId/read', session, async (c) => {
    const user = currentUser(c);
    const shell = shellOf(c, user);
    const status = (code: 403 | 404, titleKey: string, bodyKey: string) =>
      htmlDocument(c, code, StatusPage({ shell, title: t(titleKey), body: t(bodyKey), actionHref: '/workspaces', actionLabel: t('workspaces.title') }));
    if (!isSameOriginRequest(c.req.raw)) return status(403, 'status.forbidden.title', 'status.forbidden.body');
    const workspaceId = c.req.param('id');
    const membership = await repositoryFor(c).getActiveMembership(workspaceId, user.sub);
    if (membership === null) return status(404, 'error.notFound.title', 'error.notFound.body');
    const notifications = new D1NotificationRepository(c.env.DB as unknown as D1Like);
    const marked = await notifications.markRead(workspaceId, user.sub, c.req.param('notificationId'), nowJst(deps));
    if (!marked) return status(404, 'error.notFound.title', 'error.notFound.body');
    return c.redirect(`/workspaces/${workspaceId}/dashboard`, 303);
  });

  return router;
}
