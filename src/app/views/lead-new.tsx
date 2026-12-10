import type { FC } from 'hono/jsx';
import { INDUSTRIES } from '../../core/types';
import { AppPage, classes } from './render';
import type { Shell } from './render';

// Store registration form (requirements 4.2, 6.2, 11.4). Only the store URL, name, industry and city are
// asked for: no phone number, email address or personal name fields. Styles are in the nonce'd block.
export const LEAD_NEW_STYLES = `
.form-stack { max-width: 640px; display: grid; gap: 20px; }
.lead-form { display: grid; gap: 18px; }
.lead-form .field-block { display: grid; gap: 6px; }
.lead-form label { font-size: 13px; font-weight: 500; }
.lead-form input, .lead-form select { box-sizing: border-box; width: 100%; min-height: 44px; padding: 8px 12px; border: 1px solid #b8c4d6; border-radius: 6px; font: inherit; font-size: 14px; color: #0a1628; background: #ffffff; }
.lead-form .hint { margin: 0; font-size: 12px; color: #4a5b78; }
.lead-form .actions { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
.form-alert { margin: 0; padding: 12px 16px; border-radius: 8px; background: #fdecea; color: #b42318; font-weight: 700; }
`;

export interface LeadFormValues {
  readonly ownSiteUrl: string;
  readonly mapsUrl: string;
  readonly tradeName: string;
  readonly industry: string;
  readonly municipality: string;
}

export const LeadNewPage: FC<{
  shell: Shell;
  workspace: { id: string; name: string };
  values: LeadFormValues;
  errorKey?: string | undefined;
}> = ({ shell, workspace, values, errorKey }) => {
  const t = shell.t;
  const listPath = `/workspaces/${workspace.id}/leads`;
  return (
    <AppPage title={t('leads.form.heading')} shell={shell} activePath="/leads" workspaceId={workspace.id}>
      <style nonce={shell.nonce} dangerouslySetInnerHTML={{ __html: LEAD_NEW_STYLES }} />
      <div class="form-stack">
        <h1>{t('leads.form.heading')}</h1>
        <div class="underline"></div>
        <section class="card">
          <p class="muted">{t('leads.form.note')}</p>
          {errorKey === undefined ? null : (
            <p class="form-alert" role="alert">
              {t(errorKey)}
            </p>
          )}
          <form method="post" action={`${listPath}/new`} class="lead-form">
            <div class="field-block">
              <label for="ownSiteUrl">{t('leads.form.ownSiteUrl')}</label>
              <input id="ownSiteUrl" name="ownSiteUrl" type="text" value={values.ownSiteUrl} autocomplete="off" />
              <p class="hint">{t('leads.form.ownSiteUrlHint')}</p>
            </div>
            <div class="field-block">
              <label for="mapsUrl">{t('leads.form.mapsUrl')}</label>
              <input id="mapsUrl" name="mapsUrl" type="text" value={values.mapsUrl} autocomplete="off" />
              <p class="hint">{t('leads.form.mapsUrlHint')}</p>
            </div>
            <div class="field-block">
              <label for="tradeName">{t('leads.form.tradeName')}</label>
              <input id="tradeName" name="tradeName" type="text" required value={values.tradeName} />
            </div>
            <div class="field-block">
              <label for="industry">{t('leads.form.industry')}</label>
              <select id="industry" name="industry">
                {INDUSTRIES.map((industry) => (
                  <option value={industry} selected={values.industry === industry}>
                    {t(`leads.industry.${industry}`)}
                  </option>
                ))}
              </select>
            </div>
            <div class="field-block">
              <label for="municipality">{t('leads.form.municipality')}</label>
              <input id="municipality" name="municipality" type="text" required value={values.municipality} />
            </div>
            <div class="actions">
              <button type="submit" class={classes('button')}>
                {t('leads.form.submit')}
              </button>
              <a href={listPath}>{t('leads.form.back')}</a>
            </div>
          </form>
        </section>
      </div>
    </AppPage>
  );
};
