import type { FC } from 'hono/jsx';
import type { HtmlEscapedString } from 'hono/utils/html';
import { STOP_SOURCES, type StopAuditSummary, type StopSource } from '../routes/stops';
import { t } from './i18n';
import { Layout } from './layout';

function sourceLabel(source: StopSource): string {
  return source === 'reply' ? t('source.reply') : t('source.opt_out_page');
}

export const StopsView: FC<{ summary: StopAuditSummary }> = ({ summary }) => (
  <section>
    <h2>{t('stops.totals.heading')}</h2>
    <table>
      <thead>
        <tr>
          <th>{t('table.source')}</th>
          <th>{t('table.count')}</th>
        </tr>
      </thead>
      <tbody>
        {STOP_SOURCES.map((source) => (
          <tr>
            <td>{sourceLabel(source)}</td>
            <td>{summary.totalsBySource[source]}</td>
          </tr>
        ))}
      </tbody>
    </table>
    <h2>{t('stops.daily.heading')}</h2>
    {summary.days.length === 0 ? (
      <p>{t('stops.empty')}</p>
    ) : (
      <table>
        <thead>
          <tr>
            <th>{t('table.day')}</th>
            <th>{t('table.source')}</th>
            <th>{t('table.count')}</th>
            <th>{t('table.firstAt')}</th>
            <th>{t('table.lastAt')}</th>
          </tr>
        </thead>
        <tbody>
          {summary.days.map((row) => (
            <tr>
              <td>{row.day}</td>
              <td>{sourceLabel(row.source)}</td>
              <td>{row.count}</td>
              <td>{row.firstAt}</td>
              <td>{row.lastAt}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )}
  </section>
);

export function stopsPage(summary: StopAuditSummary): HtmlEscapedString | Promise<HtmlEscapedString> {
  return (
    <Layout title={t('stops.title')}>
      <StopsView summary={summary} />
    </Layout>
  );
}
