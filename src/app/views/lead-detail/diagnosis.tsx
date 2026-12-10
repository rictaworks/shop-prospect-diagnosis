import type { FC } from 'hono/jsx';
import type { DiagnoseOutcome } from '../../../core/diagnose';
import type { RuleCheck } from '../../../core/eligibility';
import type { EligibilityResult, EvidenceRef, Fit } from '../../../core/types';
import { AXES, type Axis } from '../../../core/types';
import { classes, EXTERNAL_LINK_REL, type Shell } from '../render';

// Eligibility (F1) and diagnosis (F2) panels of the lead detail screen (requirements 4.2 to 4.5, 11.5).
// Evidence URLs become links only when they are http or https (the stored value is text otherwise).

/** True only for an absolute http or https URL. Anything else is shown as plain text. */
export function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const EvidenceLink: FC<{ shell: Shell; reference: EvidenceRef }> = ({ shell, reference }) => {
  const t = shell.t;
  return (
    <li class="evidence-item">
      <b class="item-id">{reference.itemId}</b> {reference.value}{' '}
      {isHttpUrl(reference.evidenceUrl) ? (
        <a href={reference.evidenceUrl} rel={EXTERNAL_LINK_REL} target="_blank">
          {t('leads.detail.evidenceLink')}
        </a>
      ) : (
        <span class="muted">{t('leads.detail.evidenceUnavailable')}</span>
      )}
      <span class="muted"> {reference.observedOn}</span>
    </li>
  );
};

export const EligibilityPanel: FC<{
  shell: Shell;
  eligibility: EligibilityResult;
  checks: readonly RuleCheck[];
}> = ({ shell, eligibility, checks }) => {
  const t = shell.t;
  return (
    <section class={classes('card', 'panel')} aria-labelledby="eligibility-heading">
      <h2 id="eligibility-heading" class="panel-title">
        {t('leads.detail.eligibility.heading')}
      </h2>
      <p class={classes('status', `status-${eligibility.status}`)}>
        {t(`leads.detail.eligibility.${eligibility.status}`)}
      </p>
      {eligibility.status === 'excluded' ? (
        <p class="muted">{t(`leads.detail.exclusion.${eligibility.reason}`)}</p>
      ) : null}
      <p class="muted">{t('leads.detail.checks.heading')}</p>
      <ul class="plain-list">
        {checks.map((check) => (
          <li class={`check-${check.outcome}`}>
            <i
              class={
                check.outcome === 'pass'
                  ? classes('fa-solid', 'fa-circle-check')
                  : check.outcome === 'hit'
                    ? classes('fa-solid', 'fa-circle-xmark')
                    : classes('fa-solid', 'fa-circle-question')
              }
              aria-hidden="true"
            ></i>{' '}
            {t(`leads.detail.check.${check.rule}`)}{' '}
            <span class="muted">{t(`leads.detail.checkResult.${check.outcome}`)}</span>
          </li>
        ))}
      </ul>
      {eligibility.status === 'on_hold' ? (
        <>
          <p class="muted">{t('leads.detail.onHold.heading')}</p>
          <ul class="plain-list">
            {eligibility.unconfirmedItems.map((itemId) => (
              <li>
                <b class="item-id">{itemId}</b> {t(`leads.detail.item.${itemId}`)}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
};

function fitText(t: Shell['t'], fit: Fit): string {
  if (fit.status === 'fit') return t('leads.detail.fit.fit');
  if (fit.reason === 'minor_issue') return t('leads.detail.fit.minorIssue');
  return t('leads.detail.fit.noCandidate');
}

/** The main issue's axis name, or "None" when no candidate axis exists. */
function primaryAxisText(t: Shell['t'], fit: Fit): string {
  return 'primaryAxis' in fit ? t(`leads.detail.axis.${fit.primaryAxis}`) : t('leads.detail.fit.noAxis');
}

export const DiagnosisPanel: FC<{ shell: Shell; outcome: DiagnoseOutcome | null }> = ({ shell, outcome }) => {
  const t = shell.t;
  return (
    <section class={classes('card', 'panel')} aria-labelledby="diagnosis-heading">
      <h2 id="diagnosis-heading" class="panel-title">
        {t('leads.detail.diagnosis.heading')}
      </h2>
      {outcome === null ? <p class="muted">{t('leads.detail.diagnosis.notEligible')}</p> : null}
      {outcome?.status === 'expired' ? (
        <div class="form-alert" role="alert">
          <p>{t('leads.detail.diagnosis.expired')}</p>
          <p>
            {t('leads.detail.diagnosis.validUntil')} <span class="mono">{outcome.validUntil}</span>
          </p>
        </div>
      ) : null}
      {outcome?.status === 'valid' ? (
        <>
          <p class="muted">
            {t('leads.detail.diagnosis.validUntil')} <span class="mono">{outcome.diagnosis.validUntil}</span>
          </p>
          {AXES.map((axis: Axis) => {
            const assessment = outcome.diagnosis.axes[axis];
            return (
              <div class="axis-row">
                <div class="axis-head">
                  <b>{t(`leads.detail.axis.${axis}`)}</b>
                  <span class={classes('severity', `severity-${assessment.severity}`)}>
                    {t(`leads.detail.severity.${assessment.severity}`)}
                  </span>
                </div>
                {assessment.evidenceRefs.length > 0 ? (
                  <ul class="evidence-list">
                    {assessment.evidenceRefs.map((reference) => (
                      <EvidenceLink shell={shell} reference={reference} />
                    ))}
                  </ul>
                ) : null}
              </div>
            );
          })}
          <div class="main-issue">
            <div class="muted">{t('leads.detail.diagnosis.primaryIssue')}</div>
            <div>
              <b>{primaryAxisText(t, outcome.diagnosis.fit)}</b>{' '}
              <span class="muted">{fitText(t, outcome.diagnosis.fit)}</span>
            </div>
            {'decidedByPriority' in outcome.diagnosis.fit ? (
              <div class="muted">{t('leads.detail.fit.decidedByPriority')}</div>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  );
};
