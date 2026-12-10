import type { FC } from 'hono/jsx';
import type { MembershipRole } from '../adapters/d1/workspaces';
import {
  AXES,
  CHANNELS,
  ELIGIBILITY_EXCLUSION_REASONS,
  LEAD_STATES,
  LOST_REASONS,
  REPLY_INTENTS,
  type CalendarDate,
  type WeeklyAggregates,
} from '../../core/types';
import type { RepConfirmedWeeks } from '../adapters/d1/leads';
import { AppPage, classes, type Shell } from './render';

// Weekly report screen (requirements 9, 11.5; app-ui/WeeklyReport.dc.html). Layout follows the mock:
// header with week picker and action, summary card, then two-column table cards.
// Styles are classes in a nonce'd style block (no inline style attributes; CSP forbids them).

export const WEEKLY_REPORT_STYLES = `
.weekly-header { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 16px; }
.weekly-actions { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
.weekly-list { margin: 0; padding-left: 20px; line-height: 2; }
.weekly-grid { display: flex; flex-wrap: wrap; gap: 24px; }
.weekly-card { background: #ffffff; border: 1px solid #dde3ec; border-radius: 12px; padding: 20px; flex: 1 1 300px; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.weekly-card h2 { margin: 0 0 8px; font-size: 16px; font-weight: 700; }
.weekly-status { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between; }
.weekly-pill { display: inline-block; padding: 3px 10px; border-radius: 999px; background: #e6ecf5; font-size: 12px; font-weight: 500; }
.weekly-summary { margin: 0; font-size: 14px; line-height: 1.8; }
.weekly-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 14px; }
.weekly-table th { text-align: left; font-weight: 500; color: #4a5b78; font-size: 12px; letter-spacing: .04em; padding: 10px 12px; border-bottom: 1px solid #dde3ec; }
.weekly-table td { padding: 12px; border-bottom: 1px solid #eef1f6; text-align: right; }
.weekly-table tbody tr:last-child td, .weekly-table tbody tr:last-child th { border-bottom: 0; }
.weekly-table tbody th { text-align: left; font-weight: 400; color: #0a1628; padding: 12px; }
.weekly-count { font-family: Barlow, sans-serif; font-weight: 700; font-size: 16px; }
.weekly-notice { padding: 12px 16px; border-radius: 10px; background: #f5f7fa; font-size: 14px; }
.weekly-footnote { font-size: 12px; color: #4a5b78; margin: 0; }
.weekly-status-line { margin: 0; font-size: 14px; color: #4a5b78; }
.weekly-select { min-height: 44px; padding: 8px 12px; border: 1px solid #b8c4d6; border-radius: 6px; font: inherit; font-size: 14px; color: #0a1628; background: #ffffff; }
`;

/** A null count is shown as "not recorded" (a report confirmed before this figure was counted). */
export type WeeklyCount = { readonly label: string; readonly count: number | null };

// The shape the screen needs from one report: the stored or freshly counted aggregates plus its status.
export interface WeeklyReportView {
  readonly workspace: { readonly id: string; readonly name: string };
  readonly viewerRole: MembershipRole;
  /** The rep whose report this is (the viewer for a Rep, the chosen rep for an Owner). */
  readonly repSub: string;
  readonly weekStart: CalendarDate;
  /** Last day of the week (Sunday, JST). */
  readonly weekLastDay: CalendarDate;
  /** Null when an Owner has no confirmed report for the week (drafts are never shown to an Owner). */
  readonly aggregates: WeeklyAggregates | null;
  readonly status: 'draft' | 'confirmed' | null;
  readonly narrative: string | null;
  /** Retroactive records counted in this report (shown as their own row). */
  readonly retroactiveRecorded: number;
  readonly canConfirm: boolean;
  /** False while the week is in progress or in the future: its report cannot be confirmed yet (requirements 9). */
  readonly weekEnded: boolean;
  readonly confirmed: boolean;
  /** True after confirmation when the submitted summary failed the numeric check and was not saved. */
  readonly summaryDropped: boolean;
}

/**
 * True when no event happened in the week (no registration, send, reply, meeting, stop, ...): the report is then
 * all zero for activity and no summary is made (requirements 9). The end-of-week lead snapshot (leads by state,
 * primary axis) is not activity: leads registered earlier are still counted there in a week with no events.
 */
export function isEmptyWeek(aggregates: WeeklyAggregates): boolean {
  const total = (value: unknown): number => {
    if (typeof value === 'number') return value;
    if (typeof value === 'object' && value !== null) {
      return Object.values(value as Record<string, unknown>).reduce<number>((sum, next) => sum + total(next), 0);
    }
    return 0;
  };
  const activity = Object.entries(aggregates)
    .filter(([key]) => key !== 'leadsByState' && key !== 'primaryAxisCounts')
    .map(([, value]) => value);
  return total(activity) === 0;
}

const CountTable: FC<{
  caption: string;
  headers: readonly [string, string];
  rows: readonly WeeklyCount[];
  notRecorded: string;
}> = ({ caption, headers, rows, notRecorded }) => (
  <section class="weekly-card">
    <h2>{caption}</h2>
    <table class="weekly-table">
      <thead>
        <tr>
          <th scope="col">{headers[0]}</th>
          <th scope="col">{headers[1]}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr>
            <th scope="row">{row.label}</th>
            <td class="weekly-count">{row.count === null ? notRecorded : String(row.count)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </section>
);

/** Reports confirmed before Eligible and Fit existed have no such figure; it cannot be recounted, so it is not shown as a number. */
const countOrNull = (value: number | undefined): number | null => (typeof value === 'number' ? value : null);

const sum = (counts: Readonly<Record<string, number>>): number => Object.values(counts).reduce((a, b) => a + b, 0);

export const WeeklyReportPage: FC<{
  shell: Shell;
  report: WeeklyReportView;
}> = ({ shell, report }) => {
  const t = shell.t;
  const base = `/workspaces/${report.workspace.id}/weekly-report`;
  const isOwner = report.viewerRole === 'Owner';
  const aggregates = report.aggregates;

  return (
    <AppPage title={t('weekly.title')} shell={shell} activePath="/weekly-report" workspaceId={report.workspace.id}>
      <style nonce={shell.nonce} dangerouslySetInnerHTML={{ __html: WEEKLY_REPORT_STYLES }} />
      <header class="weekly-header">
        <div>
          <h1>{t('weekly.heading')}</h1>
          <div class="underline"></div>
          <p class="muted">
            {t('weekly.weekOf')} {report.weekStart} - {report.weekLastDay} {t('weekly.jst')}
            <br />
            {report.workspace.name}
          </p>
        </div>
        <div class="weekly-actions">
          <form method="get" action={base} class="form-row">
            {isOwner ? <input type="hidden" name="rep" value={report.repSub} /> : null}
            <label for="week">{t('weekly.weekPicker')}</label>
            <input id="week" name="week" type="date" value={report.weekStart} class="weekly-select" />
            <button type="submit" class="button-secondary">
              {t('weekly.showWeek')}
            </button>
          </form>
          {report.canConfirm ? (
            <form method="post" action={`${base}/confirm`} class="inline-form">
              <input type="hidden" name="week" value={report.weekStart} />
              <input type="hidden" name="narrative" id="summary-narrative" value="" />
              <button type="submit" class="button">
                {t('weekly.confirm')}
              </button>
            </form>
          ) : null}
        </div>
      </header>

      {report.confirmed ? <p class="weekly-notice">{t('weekly.confirmed')}</p> : null}
      {report.summaryDropped ? <p class="weekly-notice">{t('weekly.summaryDropped')}</p> : null}
      {!isOwner && !report.weekEnded ? <p class="weekly-notice">{t('weekly.notEnded')}</p> : null}

      {aggregates === null ? (
        <section class="weekly-card">
          <p class="weekly-notice">{t('weekly.ownerNoReport')}</p>
        </section>
      ) : (
        <div class="stack">
          <section class="weekly-card">
            <div class="weekly-status">
              <h2>{t('weekly.summary')}</h2>
              <span class="weekly-pill">
                {report.status === 'confirmed' ? t('weekly.statusConfirmed') : t('weekly.statusDraft')}
              </span>
            </div>
            {report.narrative !== null ? (
              <p class="weekly-summary" id="summary-text">
                {report.narrative}
              </p>
            ) : (
              <p class={classes('weekly-summary', 'muted')} id="summary-text">
                {t('weekly.summaryNone')}
              </p>
            )}
            {report.canConfirm ? (
              <div class="weekly-actions">
                <button
                  type="button"
                  class="button-secondary"
                  id="summary-generate"
                  data-url={`${base}/summary`}
                  data-week={report.weekStart}
                  data-msg-generating={t('weekly.generating')}
                  data-msg-ready={t('weekly.summaryReady')}
                  data-msg-table-only={t('weekly.summaryTableOnly')}
                  data-msg-key-missing={t('weekly.summaryKeyMissing')}
                  data-msg-no-activity={t('weekly.summaryNoActivity')}
                  data-msg-error={t('weekly.summaryError')}
                >
                  {t('weekly.generate')}
                </button>
                <p class="weekly-status-line" id="summary-status" role="status">
                  {t('weekly.summaryHint')}
                </p>
              </div>
            ) : null}
            {isEmptyWeek(aggregates) ? <p class="weekly-notice">{t('weekly.noActivity')}</p> : null}
          </section>

          <div class="weekly-grid">
            <CountTable
              caption={t('weekly.section.pipeline')}
              notRecorded={t('weekly.notRecorded')}
              headers={[t('weekly.col.step'), t('weekly.col.count')]}
              rows={[
                { label: t('weekly.row.newLeads'), count: aggregates.newLeads },
                { label: t('weekly.row.eligible'), count: countOrNull(aggregates.eligible) },
                { label: t('weekly.row.fit'), count: countOrNull(aggregates.fit) },
                { label: t('weekly.row.hqRoute'), count: aggregates.hqRoute },
                {
                  label: t('weekly.row.sent'),
                  count: sum(aggregates.sentByChannel),
                },
                {
                  label: t('weekly.row.followUps'),
                  count: aggregates.followUps,
                },
                {
                  label: t('weekly.row.replies'),
                  count: sum(aggregates.repliesByIntent),
                },
                {
                  label: t('weekly.row.meetingsSet'),
                  count: aggregates.meetingsSet,
                },
                {
                  label: t('weekly.row.meetingsHeld'),
                  count: aggregates.meetingsHeld,
                },
                { label: t('weekly.row.won'), count: aggregates.outcomes.won },
                {
                  label: t('weekly.row.lost'),
                  count: aggregates.outcomes.lost,
                },
                {
                  label: t('weekly.row.stopRequests'),
                  count: aggregates.stopRequests,
                },
                { label: t('weekly.row.declines'), count: aggregates.declines },
                {
                  label: t('weekly.row.retroactive'),
                  count: report.retroactiveRecorded,
                },
              ]}
            />
            <CountTable
              caption={t('weekly.section.exclusions')}
              notRecorded={t('weekly.notRecorded')}
              headers={[t('weekly.col.reason'), t('weekly.col.count')]}
              rows={[
                ...ELIGIBILITY_EXCLUSION_REASONS.map((reason) => ({
                  label: t(`weekly.excluded.${reason}`),
                  count: aggregates.excludedByReason[reason],
                })),
                ...NOT_FIT_KEYS.map((reason) => ({
                  label: t(`weekly.notFit.${reason}`),
                  count: aggregates.notFitByReason[reason],
                })),
              ]}
            />
          </div>

          <div class="weekly-grid">
            <CountTable
              caption={t('weekly.section.channel')}
              notRecorded={t('weekly.notRecorded')}
              headers={[t('weekly.col.channel'), t('weekly.col.count')]}
              rows={CHANNELS.map((channel) => ({
                label: t(`weekly.channel.${channel}`),
                count: countOrNull(aggregates.sentByChannel[channel]),
              }))}
            />
            <CountTable
              caption={t('weekly.section.intents')}
              notRecorded={t('weekly.notRecorded')}
              headers={[t('weekly.col.intent'), t('weekly.col.count')]}
              rows={REPLY_INTENTS.map((intent) => ({
                label: t(`weekly.intent.${intent}`),
                count: aggregates.repliesByIntent[intent],
              }))}
            />
            <CountTable
              caption={t('weekly.section.lost')}
              notRecorded={t('weekly.notRecorded')}
              headers={[t('weekly.col.reason'), t('weekly.col.count')]}
              rows={LOST_REASONS.map((reason) => ({
                label: t(`weekly.lost.${reason}`),
                count: aggregates.lostByReason[reason],
              }))}
            />
          </div>

          <div class="weekly-grid">
            <CountTable
              caption={t('weekly.section.states')}
              notRecorded={t('weekly.notRecorded')}
              headers={[t('weekly.col.state'), t('weekly.col.count')]}
              rows={LEAD_STATES.map((state) => ({
                label: t(`weekly.state.${state}`),
                count: aggregates.leadsByState[state],
              }))}
            />
            <CountTable
              caption={t('weekly.section.axes')}
              notRecorded={t('weekly.notRecorded')}
              headers={[t('weekly.col.axis'), t('weekly.col.count')]}
              rows={AXES.map((axis) => ({
                label: t(`weekly.axis.${axis}`),
                count: aggregates.primaryAxisCounts[axis],
              }))}
            />
          </div>

          <p class="weekly-footnote">{t('weekly.retroactiveNote')}</p>
        </div>
      )}
      {report.canConfirm ? <script defer src="/assets/byok-client.js"></script> : null}
    </AppPage>
  );
};

// Row order of the enum-keyed tables follows the core enum order (each label key is checked by a test).
const NOT_FIT_KEYS = ['minor_issue', 'no_candidate'] as const;

export interface OwnerLandingView {
  readonly workspace: { readonly id: string; readonly name: string };
  /** Monday of the selected week, or null when all weeks are listed. */
  readonly weekStart: CalendarDate | null;
  readonly reps: readonly RepConfirmedWeeks[];
}

// Owner landing: each Rep with the weeks that have a confirmed report, each linking to the report.
export const OwnerWeeklyLandingPage: FC<{
  shell: Shell;
  landing: OwnerLandingView;
}> = ({ shell, landing }) => {
  const t = shell.t;
  const base = `/workspaces/${landing.workspace.id}/weekly-report`;
  return (
    <AppPage title={t('weekly.title')} shell={shell} activePath="/weekly-report" workspaceId={landing.workspace.id}>
      <style nonce={shell.nonce} dangerouslySetInnerHTML={{ __html: WEEKLY_REPORT_STYLES }} />
      <header class="weekly-header">
        <div>
          <h1>{t('weekly.heading')}</h1>
          <div class="underline"></div>
          <p class="muted">
            {t('weekly.ownerLanding')}
            <br />
            {landing.workspace.name}
          </p>
        </div>
        <form method="get" action={base} class="form-row">
          <label for="week">{t('weekly.ownerWeekFilter')}</label>
          <input id="week" name="week" type="date" value={landing.weekStart ?? ''} class="weekly-select" />
          <button type="submit" class="button-secondary">
            {t('weekly.showWeek')}
          </button>
        </form>
      </header>
      <div class="stack">
        {landing.reps.map((rep) => (
          <section class="weekly-card">
            <h2>
              {t('weekly.repLabel')}: {rep.displayName}
            </h2>
            {rep.confirmedWeeks.length === 0 ? (
              <p class="muted">{t('weekly.ownerNoConfirmed')}</p>
            ) : (
              <ul class="weekly-list">
                {rep.confirmedWeeks.map((week) => (
                  <li>
                    <a href={`${base}?rep=${encodeURIComponent(rep.sub)}&week=${week}`}>
                      {t('weekly.weekOf')} {week} ({t('weekly.viewReport')})
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </AppPage>
  );
};
