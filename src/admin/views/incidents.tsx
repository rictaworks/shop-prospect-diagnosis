import type { FC } from 'hono/jsx';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { LogSummary } from '../routes/incidents';
import { t } from './i18n';
import { Layout } from './layout';

export const IncidentsView: FC<{
  requestId: string | undefined;
  timeline: LogSummary | undefined;
  recent: LogSummary;
}> = ({ requestId, timeline, recent }) => (
  <section>
    <h2>{t('incidents.title')}</h2>
    <form method="get" action="/incidents">
      <label>
        {t('incidents.form.label')} <input type="text" name="requestId" value={requestId ?? ''} maxlength={64} />
      </label>{' '}
      <button type="submit">{t('incidents.form.submit')}</button>
    </form>

    {timeline !== undefined && (
      <section>
        <h3>{t('incidents.summary.heading')}</h3>
        <p>
          {t('incidents.summary.count')}: {timeline.count}
        </p>
        {timeline.count === 0 ? (
          <p>{t('incidents.timeline.empty')}</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>{t('table.time')}</th>
                <th>{t('table.level')}</th>
                <th>{t('table.event')}</th>
                <th>{t('table.method')}</th>
                <th>{t('table.path')}</th>
                <th>{t('table.code')}</th>
                <th>{t('table.status')}</th>
                <th>{t('table.durationMs')}</th>
              </tr>
            </thead>
            <tbody>
              {timeline.timeline.map((item) => (
                <tr>
                  <td>{item.ts}</td>
                  <td>{item.level}</td>
                  <td>{item.event}</td>
                  <td>{item.method ?? ''}</td>
                  <td>{item.path ?? ''}</td>
                  <td>{item.code ?? ''}</td>
                  <td>{item.status ?? ''}</td>
                  <td>{item.durationMs ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    )}

    <section>
      <h3>{t('incidents.recent.heading')}</h3>
      {recent.count === 0 ? (
        <p>{t('incidents.recent.empty')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>{t('table.code')}</th>
              <th>{t('table.count')}</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(recent.codes).map(([code, count]) => (
              <tr>
                <td>{code}</td>
                <td>{count}</td>
              </tr>
            ))}
            {recent.uncoded > 0 && (
              <tr>
                <td>{t('incidents.recent.uncoded')}</td>
                <td>{recent.uncoded}</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </section>
  </section>
);

export function incidentsPage(props: {
  requestId: string | undefined;
  timeline: LogSummary | undefined;
  recent: LogSummary;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  return (
    <Layout title={t('incidents.title')}>
      <IncidentsView requestId={props.requestId} timeline={props.timeline} recent={props.recent} />
    </Layout>
  );
}
