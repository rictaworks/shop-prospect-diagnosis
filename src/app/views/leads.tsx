import type { FC } from 'hono/jsx';
import { AXES, LEAD_STATES, type Axis, type Industry, type LeadState } from '../../core/types';
import { AppPage, classes } from './render';
import type { Shell } from './render';

// Leads screen (requirements 11.5, app-ui/Leads.dc.html). Styles are a nonce'd block, never inline
// style attributes (the Content-Security-Policy blocks them). Values follow the app-ui/README.md tokens.
export const LEADS_STYLES = `
.lead-header { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 16px; }
.lead-header p { margin: 0; color: #4a5b78; font-size: 14px; }
.lead-stack { max-width: 1040px; margin: 0 auto; display: grid; grid-template-columns: minmax(0, 1fr); gap: 24px; }
.filter-form { background: #ffffff; border: 1px solid #dde3ec; border-radius: 12px; padding: 20px; display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-end; }
.filter-field { flex: 1 1 180px; display: grid; gap: 6px; }
.filter-field.wide { flex: 2 1 240px; }
.filter-field label { font-size: 13px; font-weight: 500; }
.filter-field select, .filter-field input { box-sizing: border-box; width: 100%; min-height: 44px; padding: 8px 12px; border: 1px solid #b8c4d6; border-radius: 6px; font: inherit; font-size: 14px; color: #0a1628; background: #ffffff; }
.lead-list-card { background: #ffffff; border: 1px solid #dde3ec; border-radius: 12px; padding: 20px; }
.lead-list-card h2 { margin: 0 0 12px; font-size: 16px; font-weight: 700; }
.lead-table { width: 100%; min-width: 760px; border-collapse: separate; border-spacing: 0; font-size: 14px; }
.lead-table th { text-align: left; font-weight: 500; color: #4a5b78; font-size: 12px; letter-spacing: .04em; text-transform: uppercase; padding: 10px 12px; border-bottom: 1px solid #dde3ec; }
.lead-table td { padding: 12px; border-bottom: 1px solid #eef1f6; color: #0a1628; vertical-align: middle; }
.lead-table tbody tr:last-child td { border-bottom: 0; }
.lead-table th.store-cell { font-weight: 500; text-transform: none; letter-spacing: normal; color: #0a1628; font-size: 14px; }
.lead-table .store-link { color: #0a1628; text-decoration: underline; text-underline-offset: 2px; }
.lead-meta { display: flex; flex-wrap: wrap; gap: 8px; font-size: 12px; color: #4a5b78; font-weight: 400; }
.state-pill { display: inline-block; padding: 3px 10px; border-radius: 999px; background: #e6ecf5; font-size: 12px; font-weight: 500; }
.issue-severity { color: #4a5b78; font-size: 12px; margin-left: 8px; }
.empty-state { text-align: center; padding: 40px 16px; color: #4a5b78; }
.empty-state .icon { font-size: 36px; color: #f47c20; margin-bottom: 12px; }
.empty-state h3 { margin: 0 0 8px; color: #0a1628; font-size: 18px; }
.notice { margin: 0; padding: 12px 16px; border-radius: 8px; background: #e6f4ea; color: #0a1628; font-weight: 500; }
.register-link i { margin-right: 4px; }
.lead-count { margin: 0 0 12px; color: #4a5b78; font-size: 13px; }
.lead-note { margin: 12px 0 0; color: #4a5b78; font-size: 13px; }
`;

export interface LeadFilterValues {
  readonly state: string;
  readonly axis: string;
  readonly due: string;
  readonly q: string;
}

export interface LeadListItem {
  readonly id: string;
  readonly state: LeadState;
  readonly storeName: string;
  readonly industry: Industry;
  readonly municipality: string;
  readonly primaryAxis: Axis | null;
  readonly primarySeverity: string | null;
  readonly nextDueOn: string | null;
  readonly repName: string;
}

const DUE_OPTIONS = ['all', 'overdue', 'today', 'next7'] as const;

const DUE_LABEL_KEYS: Readonly<Record<(typeof DUE_OPTIONS)[number], string>> = {
  all: 'leads.option.anyTime',
  overdue: 'leads.option.overdue',
  today: 'leads.option.today',
  next7: 'leads.option.next7',
};

export const LeadsPage: FC<{
  shell: Shell;
  workspace: { id: string; name: string };
  leads: LeadListItem[];
  /** Leads in scope (the whole workspace for an Owner, the Rep's own leads for a Rep), before filters. */
  scopeTotal: number;
  /** Leads matching the filters, before the row limit cuts the list. */
  matchingTotal: number;
  filters: LeadFilterValues;
  filtered: boolean;
  canRegister: boolean;
  registered: boolean;
  isOwnerView: boolean;
}> = ({ shell, workspace, leads, scopeTotal, matchingTotal, filters, filtered, canRegister, registered, isOwnerView }) => {
  const t = shell.t;
  const listPath = `/workspaces/${workspace.id}/leads`;
  return (
    <AppPage title={t('leads.title')} shell={shell} activePath="/leads" workspaceId={workspace.id}>
      <style nonce={shell.nonce} dangerouslySetInnerHTML={{ __html: LEADS_STYLES }} />
      <div class="lead-stack">
        <header class="lead-header">
          <div>
            <h1>{t('leads.heading')}</h1>
            <div class="underline"></div>
            <p>{isOwnerView ? t('leads.scope.owner') : t('leads.scope.rep')}</p>
            <p class="lead-count">
              {scopeTotal} {t(isOwnerView ? 'leads.count.scopeOwner' : 'leads.count.scopeRep')}
            </p>
          </div>
          {canRegister ? (
            <div>
              <a class={classes('button', 'register-link')} href={`${listPath}/new`}>
                <i class={classes('fa-solid', 'fa-plus')} aria-hidden="true"></i>
                {t('leads.register')}
              </a>
            </div>
          ) : null}
        </header>
        {registered ? (
          <p class="notice" role="status">
            {t('leads.registered')}
          </p>
        ) : null}
        <form method="get" action={listPath} aria-label={t('leads.filter.label')} class="filter-form">
          <div class="filter-field">
            <label for="f-state">{t('leads.filter.state')}</label>
            <select id="f-state" name="state">
              <option value="all" selected={filters.state === 'all'}>
                {t('leads.option.allStates')}
              </option>
              {LEAD_STATES.map((state) => (
                <option value={state} selected={filters.state === state}>
                  {t(`leads.state.${state}`)}
                </option>
              ))}
            </select>
          </div>
          <div class="filter-field">
            <label for="f-axis">{t('leads.filter.axis')}</label>
            <select id="f-axis" name="axis">
              <option value="all" selected={filters.axis === 'all'}>
                {t('leads.option.allAxes')}
              </option>
              {AXES.map((axis) => (
                <option value={axis} selected={filters.axis === axis}>
                  {t(`leads.axis.${axis}`)}
                </option>
              ))}
            </select>
          </div>
          <div class="filter-field">
            <label for="f-due">{t('leads.filter.due')}</label>
            <select id="f-due" name="due">
              {DUE_OPTIONS.map((due) => (
                <option value={due} selected={filters.due === due}>
                  {t(DUE_LABEL_KEYS[due])}
                </option>
              ))}
            </select>
          </div>
          <div class={classes('filter-field', 'wide')}>
            <label for="f-q">{t('leads.filter.search')}</label>
            <input id="f-q" name="q" type="search" value={filters.q} placeholder={t('leads.filter.searchPlaceholder')} />
          </div>
          <div class="filter-field">
            <button type="submit" class="button">
              {t('leads.filter.apply')}
            </button>
          </div>
        </form>
        <section class="lead-list-card">
          <h2>{t('leads.listHeading')}</h2>
          <p class="lead-count">
            {matchingTotal} {t('leads.count.matching')}
          </p>
          {leads.length === 0 ? (
            <div class="empty-state">
              <div class="icon">
                <i class={classes('fa-solid', 'fa-list-check')} aria-hidden="true"></i>
              </div>
              <h3>{t('leads.empty.title')}</h3>
              <p>{filtered ? t('leads.empty.filtered') : t('leads.empty.body')}</p>
            </div>
          ) : (
            <div class="table-scroll">
              <table class="lead-table">
                <thead>
                  <tr>
                    <th scope="col">{t('leads.table.store')}</th>
                    <th scope="col">{t('leads.table.state')}</th>
                    <th scope="col">{t('leads.table.primaryIssue')}</th>
                    <th scope="col">{t('leads.table.nextDue')}</th>
                    <th scope="col">{t('leads.table.rep')}</th>
                  </tr>
                </thead>
                <tbody>
                  {leads.map((lead) => (
                    <tr>
                      <th scope="row" class="store-cell">
                        <a class="store-link" href={`${listPath}/${lead.id}`}>
                          {lead.storeName}
                        </a>
                        <div class="lead-meta">
                          <span>{t(`leads.industry.${lead.industry}`)}</span>
                          <span>{lead.municipality}</span>
                        </div>
                      </th>
                      <td>
                        <span class="state-pill">{t(`leads.state.${lead.state}`)}</span>
                      </td>
                      <td>
                        {lead.primaryAxis === null ? (
                          '-'
                        ) : (
                          <>
                            {t(`leads.axis.${lead.primaryAxis}`)}
                            {lead.primarySeverity === null ? null : (
                              <span class="issue-severity">{t(`leads.severity.${lead.primarySeverity}`)}</span>
                            )}
                          </>
                        )}
                      </td>
                      <td>{lead.nextDueOn ?? '-'}</td>
                      <td>{lead.repName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {matchingTotal > leads.length ? (
            <p class="lead-note" role="status">
              {t('leads.truncated.prefix')} {leads.length} {t('leads.truncated.middle')} {matchingTotal}{' '}
              {t('leads.truncated.suffix')}
            </p>
          ) : null}
        </section>
      </div>
    </AppPage>
  );
};

