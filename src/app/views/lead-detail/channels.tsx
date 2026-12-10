import type { FC } from 'hono/jsx';
import { availableNoteOf, type ChannelEvaluation } from '../../../core/channels';
import { classes, type Shell } from '../render';

// Usable contact channels (F3, requirements 4.6). Each channel shows whether it can be used and, when it
// cannot, the reason. Phone and visit use the meeting brief, not a message (4.6).
export const ChannelsPanel: FC<{ shell: Shell; evaluation: ChannelEvaluation | null }> = ({ shell, evaluation }) => {
  const t = shell.t;
  return (
    <section class={classes('card', 'panel')} aria-labelledby="channels-heading">
      <h2 id="channels-heading" class="panel-title">
        {t('leads.detail.channels.heading')}
      </h2>
      {evaluation === null || evaluation.channels.length === 0 ? (
        <p class="muted">{t('leads.detail.channels.notEligible')}</p>
      ) : (
        <ul class="channel-list">
          {evaluation.channels.map((channel) => (
            <li class={classes('channel-item', channel.available ? 'channel-available' : 'channel-blocked')}>
              <i
                class={
                  channel.available ? classes('fa-solid', 'fa-circle-check') : classes('fa-solid', 'fa-circle-xmark')
                }
                aria-hidden="true"
              ></i>
              <div>
                <div class="channel-name">{t(`leads.detail.channel.${channel.channel}`)}</div>
                <div class="muted">
                  {channel.available
                    ? t('leads.detail.channel.available')
                    : t(`leads.detail.channel.reason.${channel.reason}`)}
                </div>
                {channel.available ? (
                  <div class="muted">{t(`leads.detail.channel.note.${availableNoteOf(channel.channel)}`)}</div>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
