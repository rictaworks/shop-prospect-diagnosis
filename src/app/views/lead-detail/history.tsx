import type { FC } from 'hono/jsx';
import type { HistoryEvent } from '../../adapters/d1/history';
import { classes, type Shell } from '../render';

// Lead detail, lower half, History panel (requirements 11.5). One row per stored event, newest first: the day and
// a label from i18n. Only closed values are shown (kind, channel, intent, result); there is no text from the store.

export const HISTORY_STYLES = `
.history-list { list-style: none; margin: 0; padding: 0; font-size: 13px; display: flex; flex-direction: column; gap: 12px; }
.history-item { display: flex; gap: 12px; }
.history-day { width: 84px; flex: none; font-weight: 700; }
`;

function ChannelNote({ t, channel }: { t: Shell['t']; channel: string | null }) {
  return channel === null ? null : <span class="muted"> ({t(`leads.detail.channel.${channel}`)})</span>;
}

/** The label of one event: i18n text plus closed values only (channel, intent, date, result). */
const EventLabel: FC<{ t: Shell['t']; event: HistoryEvent }> = ({ t, event }) => {
  switch (event.kind) {
    case 'sent_initial':
    case 'sent_follow_up':
      return (
        <>
          {t(`history.${event.kind}`)}
          <ChannelNote t={t} channel={event.channel} />
        </>
      );
    case 'classified_jev':
    case 'classified_manual':
      return (
        <>
          {t(`history.${event.kind}`)}: {t(`reply.intent.${event.intent}`)}
        </>
      );
    case 'meeting_scheduled':
      return (
        <>
          {t('history.meeting_scheduled')} {event.scheduledOn ?? ''}
        </>
      );
    case 'meeting_outcome':
      return (
        <>
          {t('history.meeting_outcome')}: {t(`meeting.result.${event.result}`)}
        </>
      );
    case 'stop_ledger':
      return <>{t(`history.stop_ledger_${event.source}`)}</>;
    default:
      return <>{t(`history.${event.kind}`)}</>;
  }
};

export const HistoryPanel: FC<{ shell: Shell; events: readonly HistoryEvent[] }> = ({ shell, events }) => {
  const t = shell.t;
  return (
    <section class={classes('card', 'panel', 'history-card')} aria-labelledby="history-heading">
      <h2 id="history-heading" class="card-title">
        {t('history.heading')}
      </h2>
      {events.length === 0 ? (
        <p class="muted">{t('history.empty')}</p>
      ) : (
        <ol class="history-list">
          {events.map((event) => (
            <li class="history-item">
              <b class="history-day">{event.day}</b>
              <span>
                <EventLabel t={t} event={event} />
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
};
