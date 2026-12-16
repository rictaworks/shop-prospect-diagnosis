import type { FC } from 'hono/jsx';
import rawRules from '../../../config/rules.json';
import { loadRules, type Rules } from '../../core/config';
import type { LeadState } from '../../core/types';
import type { Counted, DashboardLeadRow, DashboardNotificationRow, DashboardReplyClassification } from '../adapters/d1/dashboard';
import { AppPage, classes } from './render';
import type { Shell } from './render';

const RULES: Rules = loadRules(rawRules);

export type ReplyReason = 'possible_stop_request' | 'low_confidence' | 'unclassified' | 'decline' | 'other';

/**
 * Why a reply waits for a person (requirements 7). The stop check comes first, as in decideReplyAction, so a
 * possible stop request is never shown as merely low confidence. A reply classified as other (by Jev or by hand) fits no
 * category and is classified by hand; a reply with no usable classification is unclassified.
 */
export function replyReasonOf(reply: DashboardReplyClassification | null, thresholds: Rules['reply'] = RULES.reply): ReplyReason {
  if (reply === null) return 'unclassified';
  if ((reply.stopProbability !== null && reply.stopProbability >= thresholds.stopProbabilityThreshold) || reply.intent === 'stop') {
    return 'possible_stop_request';
  }
  // A manual classification has no confidence: its intent alone decides, so a manual decline is still a decline.
  if (reply.confidence !== null && reply.confidence < thresholds.confidenceThreshold) return 'low_confidence';
  if (reply.intent === 'decline') return 'decline';
  if (reply.intent === 'other') return 'other';
  return 'unclassified';
}

// Dashboard (requirements 11.5, app-ui/Main.dc.html). Styles are a nonce'd block, never inline style
// attributes (the Content-Security-Policy blocks them). Values follow the app-ui/README.md tokens.
export const DASHBOARD_STYLES = `
.dash-stack { max-width: 1040px; margin: 0 auto; display: grid; gap: 24px; }
.dash-header { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 16px; }
.dash-header p { margin: 0; color: #4a5b78; font-size: 14px; }
.dash-figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 16px; }
.stat-card { background: #ffffff; border: 1px solid #dde3ec; border-radius: 12px; padding: 20px; }
.stat-card-accent { background: #0a1628; border-color: #0a1628; }
.stat-card-accent .stat-label { color: #c8d4e8; }
.stat-card-accent .stat-value { color: #f47c20; }
.stat-label { font-size: 13px; color: #4a5b78; }
.stat-value { font-family: Barlow, sans-serif; font-weight: 800; font-size: 32px; line-height: 1.2; margin-top: 4px; }
.dash-columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 24px; align-items: start; }
.dash-card { background: #ffffff; border: 1px solid #dde3ec; border-radius: 12px; padding: 20px; min-width: 0; }
.dash-card h2 { margin: 0 0 12px; font-size: 16px; font-weight: 700; }
.dash-table-scroll { overflow-x: auto; }
.dash-table { width: 100%; min-width: 480px; border-collapse: separate; border-spacing: 0; font-size: 14px; }
.dash-table th { text-align: left; font-weight: 500; color: #4a5b78; font-size: 12px; letter-spacing: .04em; text-transform: uppercase; padding: 10px 12px; border-bottom: 1px solid #dde3ec; }
.dash-table td { padding: 12px; border-bottom: 1px solid #eef1f6; color: #0a1628; vertical-align: middle; }
.dash-table tbody tr:last-child td, .dash-table tbody tr:last-child th { border-bottom: 0; }
.dash-table th.store-cell { font-weight: 500; text-transform: none; letter-spacing: normal; color: #0a1628; font-size: 14px; padding: 12px; }
.store-meta { font-size: 12px; color: #4a5b78; font-weight: 400; }
.state-pill { display: inline-block; padding: 3px 10px; border-radius: 999px; background: #e6ecf5; font-size: 12px; font-weight: 500; }
.reply-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.reply-list a { display: block; padding: 12px 14px; border: 1px solid #dde3ec; border-radius: 10px; text-decoration: none; }
.reply-list a:hover { background: #f5f7fa; }
.reply-list .reply-title { font-weight: 700; font-size: 14px; }
.reply-list .reply-meta { font-size: 13px; color: #4a5b78; }
.state-bars { display: grid; gap: 10px; }
.state-row { display: flex; align-items: center; gap: 12px; font-size: 14px; }
/* Wide enough for the longest Japanese state label (about 12 full-width characters at 14px). */
.state-row .state-name { width: 176px; }
.state-row .state-bar { flex: 1; }
.state-row progress { display: block; width: 100%; height: 8px; border: 0; border-radius: 4px; background: #eef1f6; appearance: none; -webkit-appearance: none; }
.state-row progress::-webkit-progress-bar { background: #eef1f6; border-radius: 4px; }
.state-row progress::-webkit-progress-value { background: #0a1628; border-radius: 4px; }
.state-row progress::-moz-progress-bar { background: #0a1628; border-radius: 4px; }
.state-row b { width: 36px; text-align: right; }
.dash-note { margin: 12px 0 0; font-size: 13px; color: #4a5b78; }
.empty-state { text-align: center; padding: 32px 16px; color: #4a5b78; }
.empty-state .icon { font-size: 32px; color: #f47c20; margin-bottom: 10px; }
.empty-state h3 { margin: 0 0 6px; color: #0a1628; font-size: 18px; }
.register-link i { margin-right: 4px; }
`;

export interface DashboardViewModel {
  readonly shell: Shell;
  readonly workspace: { readonly id: string; readonly name: string };
  readonly isOwnerView: boolean;
  /** Today in JST (YYYY-MM-DD). */
  readonly today: string;
  readonly stateCounts: ReadonlyArray<{ readonly state: LeadState; readonly count: number }>;
  readonly totalLeads: number;
  readonly dueToday: Counted<DashboardLeadRow>;
  readonly replies: Counted<DashboardLeadRow>;
  readonly notifications: Counted<DashboardNotificationRow>;
  readonly readyToSend: number;
  readonly meetingsThisWeek: number;
}

function EmptyState(props: { icon: string; title: string; body?: string }) {
  return (
    <div class="empty-state">
      <div class="icon">
        <i class={classes('fa-solid', props.icon)} aria-hidden="true"></i>
      </div>
      <h3>{props.title}</h3>
      {props.body === undefined ? null : <p>{props.body}</p>}
    </div>
  );
}

export const DashboardPage: FC<DashboardViewModel> = (model) => {
  const { shell, workspace, isOwnerView, today, stateCounts, totalLeads, dueToday, replies, notifications, readyToSend, meetingsThisWeek } = model;
  const t = shell.t;
  const leadHref = (leadId: string) => `/workspaces/${workspace.id}/leads/${leadId}`;
  const maxCount = Math.max(1, ...stateCounts.map((row) => row.count));
  return (
    <AppPage title={t('dashboard.heading')} shell={shell} activePath="/dashboard" workspaceId={workspace.id}>
      <style nonce={shell.nonce} dangerouslySetInnerHTML={{ __html: DASHBOARD_STYLES }} />
      <div class="dash-stack">
        <header class="dash-header">
          <div>
            <h1>{t('dashboard.heading')}</h1>
            <div class="underline"></div>
            <p>
              {isOwnerView ? t('dashboard.scope.owner') : t('dashboard.scope.rep')}
              {' '}
              {t('dashboard.asOf')} {today}
            </p>
          </div>
          {isOwnerView ? null : (
            <div>
              <a class={classes('button', 'register-link')} href={`/workspaces/${workspace.id}/leads/new`}>
                <i class={classes('fa-solid', 'fa-plus')} aria-hidden="true"></i>
                {t('leads.register')}
              </a>
            </div>
          )}
        </header>

        {totalLeads === 0 ? (
          <EmptyState icon="fa-table-cells-large" title={t('dashboard.empty.title')} body={t('dashboard.empty.body')} />
        ) : null}

        <section class="dash-figures" aria-label={t('dashboard.figures.label')}>
          <div class="stat-card">
            <div class="stat-label">{t('dashboard.figures.due')}</div>
            <div class="stat-value">{dueToday.total}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">{t('dashboard.figures.replies')}</div>
            <div class="stat-value">{replies.total}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">{t('dashboard.figures.ready')}</div>
            <div class="stat-value" data-figure="ready">{readyToSend}</div>
          </div>
          <div class={classes('stat-card', 'stat-card-accent')}>
            <div class="stat-label">{t('dashboard.figures.meetings')}</div>
            <div class="stat-value" data-figure="meetings">{meetingsThisWeek}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">{t('dashboard.figures.notifications')}</div>
            <div class="stat-value">{notifications.total}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">{t('dashboard.figures.leads')}</div>
            <div class="stat-value">{totalLeads}</div>
          </div>
        </section>

        <div class="dash-columns">
          <section class="dash-card">
            <h2>{t('dashboard.due.heading')}</h2>
            {dueToday.rows.length === 0 ? (
              <EmptyState icon="fa-circle-check" title={t('dashboard.due.empty')} />
            ) : (
              <div class="dash-table-scroll">
                <table class="dash-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('leads.table.store')}</th>
                      <th scope="col">{t('leads.table.state')}</th>
                      <th scope="col">{t('dashboard.due.nextAction')}</th>
                      <th scope="col">{t('dashboard.due.channel')}</th>
                      <th scope="col">{t('leads.table.nextDue')}</th>
                      <th scope="col">{t('leads.table.rep')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dueToday.rows.map((lead) => (
                      <tr data-next-action={lead.nextAction ?? ''} data-channel={lead.lastChannel ?? ''}>
                        <th scope="row" class="store-cell">
                          <a href={leadHref(lead.id)}>{lead.storeName}</a>
                          <div class="store-meta">
                            {t(`leads.industry.${lead.industry}`)} · {lead.municipality}
                          </div>
                        </th>
                        <td>
                          <span class="state-pill">{t(`leads.state.${lead.state}`)}</span>
                        </td>
                        <td>{lead.nextAction === null ? '-' : t(`dashboard.due.nextAction.${lead.nextAction}`)}</td>
                        <td>{lead.lastChannel === null ? '-' : t(`leads.detail.channel.${lead.lastChannel}`)}</td>
                        <td>{lead.nextDueOn ?? '-'}</td>
                        <td>{lead.repName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {dueToday.total > dueToday.rows.length ? <p class="dash-note">{t('dashboard.more')}</p> : null}
          </section>

          <section class="dash-card">
            <h2>{t('dashboard.replies.heading')}</h2>
            {replies.rows.length === 0 ? (
              <EmptyState icon="fa-circle-check" title={t('dashboard.replies.empty')} />
            ) : (
              <ul class="reply-list">
                {replies.rows.map((lead) => {
                  const reason = replyReasonOf(lead.reply);
                  return (
                    <li data-reply-reason={reason}>
                      <a href={leadHref(lead.id)}>
                        <div class="reply-title">{lead.storeName}</div>
                        <div class="reply-meta">
                          {t(`leads.state.${lead.state}`)} · {lead.municipality}
                        </div>
                        <div class="reply-meta">{t(`dashboard.replies.reason.${reason}`)}</div>
                        <div class="reply-meta">{t(`dashboard.replies.next.${reason}`)}</div>
                        <div class="reply-meta">{t('dashboard.openLead')}</div>
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
            {replies.total > replies.rows.length ? <p class="dash-note">{t('dashboard.more')}</p> : null}
          </section>
        </div>

        <section class="dash-card">
          <h2>{t('dashboard.notifications.heading')}</h2>
          {notifications.rows.length === 0 ? (
            <EmptyState icon="fa-bell" title={t('dashboard.notifications.empty')} />
          ) : (
            <div class="dash-table-scroll">
              <table class="dash-table">
                <thead>
                  <tr>
                    <th scope="col">{t('dashboard.notifications.kind')}</th>
                    <th scope="col">{t('leads.table.store')}</th>
                    <th scope="col">{t('dashboard.notifications.date')}</th>
                    <th scope="col">{t('dashboard.notifications.action')}</th>
                  </tr>
                </thead>
                <tbody>
                  {notifications.rows.map((note) => (
                    <tr>
                      <td>{t(`dashboard.notification.${note.kind}`)}</td>
                      <th scope="row" class="store-cell">
                        <a href={leadHref(note.leadId)}>{note.storeName}</a>
                      </th>
                      <td>{note.dueOn}</td>
                      <td>
                        <form method="post" action={`/workspaces/${workspace.id}/dashboard/notifications/${note.id}/read`}>
                          <button type="submit" class="button">
                            {t('dashboard.notifications.markRead')}
                          </button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {notifications.total > notifications.rows.length ? <p class="dash-note">{t('dashboard.more')}</p> : null}
        </section>

        <section class="dash-card" aria-label={t('dashboard.byState.heading')}>
          <h2>{t('dashboard.byState.heading')}</h2>
          <div class="state-bars">
            {stateCounts.map((row) => (
              <div class="state-row" data-state={row.state}>
                <span class="state-name">{t(`leads.state.${row.state}`)}</span>
                <span class="state-bar">
                  <progress class="state-fill" max={maxCount} value={row.count}></progress>
                </span>
                <b>{row.count}</b>
              </div>
            ))}
          </div>
        </section>
      </div>
    </AppPage>
  );
};
