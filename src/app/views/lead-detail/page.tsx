import type { Child, FC } from 'hono/jsx';
import type { ChannelEvaluation } from '../../../core/channels';
import type { DiagnoseOutcome } from '../../../core/diagnose';
import type { ObservationInputError, RawObservationInput } from '../../../core/observation-input';
import type { RuleCheck } from '../../../core/eligibility';
import type { EligibilityResult, Industry, LeadState } from '../../../core/types';
import { AppPage, EXTERNAL_LINK_REL, type Shell } from '../render';
import { ChannelsPanel } from './channels';
import { DiagnosisPanel, EligibilityPanel } from './diagnosis';
import { DraftPanel, type DraftPanelProps } from './draft';
import { ObservationForm } from './observations';

// Lead detail, upper half (requirements 11.5): observations, eligibility, diagnosis and channels.
// Styles follow app-ui/LeadDetail.dc.html. Every style is a class in the nonce'd block (CSP: no inline style attributes).
export const LEAD_DETAIL_STYLES = `
.detail-stack { display: grid; grid-template-columns: minmax(0, 1fr); gap: 24px; max-width: 1040px; }
.detail-head { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 16px; }
.detail-head h1 { margin-bottom: 8px; }
.detail-meta { margin: 0; color: #4a5b78; font-size: 14px; }
.detail-actions { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
.state-badge { display: inline-block; padding: 3px 10px; border-radius: 999px; background: #fde6d3; color: #0a1628; font-size: 12px; font-weight: 700; }
.button-outline { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 0 18px; border-radius: 6px; background: #ffffff; color: #0a1628; font-weight: 700; font-size: 14px; text-decoration: none; border: 1px solid #0a1628; }
.detail-board { display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start; }
.detail-board > .observation-card { flex: 1 1 100%; min-width: 0; }
.detail-row { flex: 1 1 100%; min-width: 0; display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start; }
.detail-row > section { flex: 1 1 260px; min-width: 0; }
.detail-row > section:nth-child(2) { flex: 1.4 1 340px; }
.card-head { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px; align-items: center; }
.card-title { margin: 0; font-size: 16px; font-weight: 700; }
.panel-title { margin: 0 0 12px; font-size: 14px; font-weight: 700; }
.muted { color: #4a5b78; font-size: 13px; }
.mono { font-family: Barlow, sans-serif; font-weight: 700; }
.notice { margin: 12px 0 0; padding: 12px 16px; border-radius: 8px; background: #e6ecf5; color: #0a1628; font-size: 14px; }
.obs-section { margin-top: 16px; }
.obs-heading { margin: 0 0 8px; font-size: 14px; font-weight: 700; }
.obs-table { width: 100%; min-width: 720px; border-collapse: separate; border-spacing: 0; font-size: 14px; }
.obs-table th { text-align: left; font-weight: 500; color: #4a5b78; font-size: 12px; letter-spacing: .04em; text-transform: uppercase; padding: 10px 12px; border-bottom: 1px solid #dde3ec; }
.obs-table td { padding: 10px 12px; border-bottom: 1px solid #eef1f6; vertical-align: middle; }
.obs-table tbody tr:last-child td, .obs-table tbody tr:last-child th { border-bottom: 0; }
.item-cell { text-align: left; font-weight: 400; font-size: 13px; text-transform: none; letter-spacing: 0; }
.item-id { font-family: Barlow, sans-serif; font-weight: 700; }
.radio-group { display: flex; flex-wrap: wrap; gap: 6px; border: 0; margin: 0; padding: 0; min-width: 0; }
.radio-option { display: inline-flex; align-items: center; gap: 4px; min-height: 36px; padding: 0 8px; border: 1px solid #b8c4d6; border-radius: 6px; font-size: 13px; background: #ffffff; }
.radio-option input { accent-color: #0a1628; }
.field-input { box-sizing: border-box; width: 100%; min-height: 40px; padding: 8px 12px; border: 1px solid #b8c4d6; border-radius: 6px; font: inherit; font-size: 14px; color: #0a1628; background: #ffffff; }
.hint { margin: 4px 0 0; font-size: 12px; color: #4a5b78; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.observation-form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
.form-alert { margin: 12px 0 0; padding: 12px 16px; border-radius: 8px; background: #fdecea; color: #b42318; font-weight: 700; font-size: 14px; }
.form-alert ul { margin: 6px 0 0; padding-left: 20px; font-weight: 400; }
.panel { padding: 20px; }
.status { margin: 0 0 8px; font-weight: 700; font-size: 15px; }
.status-eligible { color: #1d6b3a; }
.status-on_hold { color: #8a5a00; }
.status-excluded, .status-hq_route { color: #b42318; }
.plain-list { margin: 6px 0 0; padding-left: 18px; font-size: 14px; }
.axis-row { padding: 10px 0; border-top: 1px solid #eef1f6; }
.axis-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 14px; }
.severity { display: inline-block; padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; background: #e6ecf5; color: #0a1628; }
.severity-high { background: #fde6d3; }
.severity-medium { background: #fff4d6; }
.severity-cannot_assess { background: #ffffff; border: 1px dashed #b8c4d6; color: #4a5b78; }
.evidence-list { margin: 6px 0 0; padding-left: 18px; font-size: 13px; }
.evidence-item { margin: 2px 0; }
.main-issue { margin-top: 12px; padding: 12px; border-radius: 10px; background: #f5f7fa; font-size: 14px; }
.channel-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.channel-item { display: flex; gap: 10px; align-items: flex-start; font-size: 14px; }
.channel-item > i { margin-top: 4px; }
.channel-available > i { color: #1d6b3a; }
.channel-blocked > i { color: #b42318; }
.channel-name { font-weight: 700; }
.plain-list li { margin: 2px 0; }
`;

export interface LeadDetailPageProps {
  readonly shell: Shell;
  readonly workspace: { readonly id: string; readonly name: string };
  readonly lead: {
    readonly id: string;
    readonly state: LeadState;
    readonly storeName: string;
    readonly industry: Industry;
    readonly municipality: string;
    readonly storeUrl: string;
    /** Registration date (JST, YYYY-MM-DD). */
    readonly registeredOn: string;
    /** Duplicate lock expiry (YYYY-MM-DD), or null when no lock is set. */
    readonly lockUntil: string | null;
  };
  readonly saved: boolean;
  readonly readOnly: boolean;
  readonly observations: {
    readonly values: RawObservationInput;
    readonly errors: readonly ObservationInputError[];
    readonly openedAt: number;
  };
  readonly eligibility: EligibilityResult;
  /** Each F1 rule judged on its own (4.2). */
  readonly eligibilityChecks: readonly RuleCheck[];
  readonly diagnosis: DiagnoseOutcome | null;
  readonly channels: ChannelEvaluation | null;
  /** Lower half: reply, meeting brief and meeting record (issue 18). */
  readonly lower?: Child;
  readonly draft: DraftPanelProps;
}

export const LeadDetailPage: FC<LeadDetailPageProps> = ({
  shell,
  workspace,
  lead,
  saved,
  readOnly,
  observations,
  eligibility,
  eligibilityChecks,
  diagnosis,
  channels,
  lower,
  draft,
}) => {
  const t = shell.t;
  const listPath = `/workspaces/${workspace.id}/leads`;
  const detailPath = `${listPath}/${lead.id}`;
  return (
    <AppPage title={lead.storeName} shell={shell} activePath="/leads" workspaceId={workspace.id}>
      <style nonce={shell.nonce} dangerouslySetInnerHTML={{ __html: LEAD_DETAIL_STYLES }} />
      <div class="detail-stack">
        <header class="detail-head">
          <div>
            <h1>{lead.storeName}</h1>
            <div class="underline"></div>
            <p class="detail-meta">
              {t(`leads.industry.${lead.industry}`)} · {lead.municipality} ·{' '}
              <a href={`https://${lead.storeUrl}`} rel={EXTERNAL_LINK_REL} target="_blank">
                {lead.storeUrl}
              </a>
            </p>
            <p class="detail-meta">
              {t('leads.detail.header.registered')} <span class="mono">{lead.registeredOn}</span> ·{' '}
              {lead.lockUntil === null ? (
                t('leads.detail.header.noLock')
              ) : (
                <>
                  {t('leads.detail.header.lockUntil')} <span class="mono">{lead.lockUntil}</span>
                </>
              )}
            </p>
          </div>
          <div class="detail-actions">
            <span class="state-badge">{t(`leads.state.${lead.state}`)}</span>
            <a class="button-outline" href={listPath}>
              {t('leads.detail.backToLeads')}
            </a>
          </div>
        </header>
        {saved ? (
          <p class="notice" role="status">
            {t('leads.detail.saved')}
          </p>
        ) : null}
        <div class="detail-board">
          <ObservationForm
            shell={shell}
            action={`${detailPath}/observations`}
            values={observations.values}
            errors={observations.errors}
            readOnly={readOnly}
            openedAt={observations.openedAt}
          />
          <div class="detail-row">
            <EligibilityPanel shell={shell} eligibility={eligibility} checks={eligibilityChecks} />
            <DiagnosisPanel shell={shell} outcome={diagnosis} />
            <ChannelsPanel shell={shell} evaluation={channels} />
          </div>
        </div>
        <DraftPanel {...draft} />
        {lower}
      </div>
    </AppPage>
  );
};
