import type { FC } from 'hono/jsx';
import { REPLY_INTENTS, type LeadState, type ReplyAction, type ReplyClassification, type ReplyIntent } from '../../../core/types';
import { classes, type Shell } from '../render';

// Lead detail, lower half, reply section (requirements 6.3, 7, 11.5). Follows app-ui/LeadDetail.dc.html: a paste
// box with the Jev button, the classification result, the confirmation choices and the stop button.
// The paste box has no name and sits outside every form, so the reply text can never be submitted with a form;
// the browser script sends it once, with the Jev key, to the classify endpoint. Nothing here shows a price.

export const REPLY_STYLES = `
.reply-card { display: flex; flex-direction: column; gap: 16px; }
.reply-paste { display: grid; gap: 6px; }
.reply-label { font-size: 13px; font-weight: 500; }
.reply-box { box-sizing: border-box; width: 100%; min-height: 44px; padding: 8px 12px; border: 1px solid #b8c4d6; border-radius: 6px; font: inherit; font-size: 14px; color: #0a1628; background: #ffffff; resize: vertical; }
.reply-actions { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
.reply-status { margin: 0; font-size: 13px; color: #b42318; font-weight: 700; }
.reply-result { border: 1px solid #dde3ec; border-radius: 10px; padding: 14px; display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; font-size: 13px; }
.reply-result dt { color: #4a5b78; font-size: 12px; }
.reply-result dd { margin: 0; font-weight: 700; }
.reply-pending { margin: 0; padding: 12px 16px; border-radius: 8px; background: #fde6d3; color: #0a1628; font-size: 14px; font-weight: 700; }
.reply-fieldset { border: 1px solid #dde3ec; border-radius: 10px; padding: 12px 14px; margin: 0; display: grid; gap: 8px; min-width: 0; }
.reply-fieldset legend { padding: 0 6px; font-size: 13px; font-weight: 700; }
.reply-choice { display: flex; align-items: flex-start; gap: 8px; font-size: 14px; min-height: 32px; }
.reply-choice input { accent-color: #0a1628; margin-top: 3px; }
.reply-form { display: grid; gap: 10px; }
.reply-subtitle { margin: 0; font-size: 14px; font-weight: 700; }
.button-danger { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 18px; border-radius: 6px; border: 1px solid #b42318; background: #ffffff; color: #b42318; font: inherit; font-weight: 700; font-size: 14px; cursor: pointer; }
.button-plain { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 0 18px; border-radius: 6px; background: #ffffff; color: #0a1628; font: inherit; font-weight: 700; font-size: 14px; border: 1px solid #0a1628; cursor: pointer; }
.button-primary { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 0 20px; border-radius: 6px; background: #f47c20; color: #0a1628; font: inherit; font-weight: 700; font-size: 14px; border: 0; cursor: pointer; }
.lower-row { display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start; }
.lower-row > .reply-card { flex: 3 1 480px; min-width: 0; }
.lower-row > .history-card { flex: 2 1 300px; min-width: 0; }
.lower-row > .meeting-card { flex: 1 1 100%; min-width: 0; }
`;

/** States in which a store reply can be recorded (a follow-up is pending, or the reply waits for the rep). */
export const REPLY_STATES: readonly LeadState[] = ['Contacted', 'FollowedUp1', 'FollowedUp2', 'Replied'];
const STOP_NOT_OFFERED: readonly LeadState[] = ['Stopped', 'Declined'];
const CHOICES = ['interested', 'question', 'considering', 'decline', 'stop', 'auto_reply', 'handle_myself'] as const;

export interface ReplyPanelProps {
  readonly shell: Shell;
  readonly canAct: boolean;
  readonly state: LeadState;
  readonly classification: ReplyClassification | null;
  /** The branch of the stored classification (7). Null when there is none. */
  readonly action: ReplyAction | null;
  readonly paths: { readonly classify: string; readonly resolve: string; readonly stop: string; readonly done: string };
  readonly maxLength: number;
}

function intentLabel(t: Shell['t'], intent: ReplyIntent): string {
  return REPLY_INTENTS.includes(intent) ? t(`reply.intent.${intent}`) : intent;
}

const PendingMessage: FC<{ shell: Shell; state: LeadState; action: ReplyAction | null }> = ({ shell, state, action }) => {
  const t = shell.t;
  if (state === 'Replied') {
    const key =
      action === 'halt_followups_confirm_stop'
        ? 'reply.pending.halt'
        : action === 'confirm_decline'
          ? 'reply.pending.decline'
          : 'reply.pending.manual';
    return (
      <p class="reply-pending" role="status">
        {t(key)}
      </p>
    );
  }
  if (state === 'Engaged' && action === 'mark_engaged') return <p class="notice">{t('reply.engaged')}</p>;
  if (action === 'keep_followups' && REPLY_STATES.includes(state)) return <p class="notice">{t('reply.kept')}</p>;
  return null;
};

const Result: FC<{ shell: Shell; classification: ReplyClassification }> = ({ shell, classification }) => {
  const t = shell.t;
  return (
    <div>
      <h3 class="reply-subtitle">{t('reply.result.heading')}</h3>
      <dl class="reply-result">
        <div>
          <dt>{t('reply.result.intent')}</dt>
          <dd>
            {intentLabel(t, classification.intent)}
            {classification.confidence === null ? null : <> ({classification.confidence.toFixed(2)})</>}
          </dd>
        </div>
        <div>
          <dt>{t('reply.result.stopProbability')}</dt>
          <dd>{classification.stopProbability === null ? t('reply.result.manual') : classification.stopProbability.toFixed(2)}</dd>
        </div>
        <div>
          <dt>{t('reply.result.model')}</dt>
          <dd>{classification.model === 'manual' ? t('reply.result.manual') : classification.model}</dd>
        </div>
        <div>
          <dt>{t('reply.result.classifiedAt')}</dt>
          <dd>{classification.classifiedAt}</dd>
        </div>
        <div>
          <dt>{t('reply.result.status')}</dt>
          <dd>{classification.humanConfirmed ? t('reply.result.confirmed') : t('reply.result.unconfirmed')}</dd>
        </div>
      </dl>
    </div>
  );
};

const PasteBox: FC<{ shell: Shell; paths: ReplyPanelProps['paths']; maxLength: number }> = ({ shell, paths, maxLength }) => {
  const t = shell.t;
  return (
    <div class="reply-paste">
      <label class="reply-label" for="reply-text">
        {t('reply.paste.label')}
      </label>
      <textarea
        id="reply-text"
        class="reply-box"
        rows={5}
        maxlength={maxLength}
        autocomplete="off"
        spellcheck={false}
        placeholder={t('reply.paste.placeholder')}
      ></textarea>
      <p class="hint">{t('reply.hint')}</p>
      <div class="reply-actions">
        <button
          type="button"
          class="button-plain"
          id="reply-classify"
          data-url={paths.classify}
          data-done-url={paths.done}
          data-msg-working={t('reply.working')}
          data-msg-empty={t('reply.empty')}
          data-msg-key-missing={t('reply.error.keyMissing')}
          data-msg-auth={t('reply.error.auth')}
          data-msg-quota={t('reply.error.quota')}
          data-msg-provider={t('reply.error.provider')}
          data-msg-too-long={t('reply.error.tooLong')}
          data-msg-error={t('reply.error.generic')}
        >
          <i class={classes('fa-solid', 'fa-wand-magic-sparkles')} aria-hidden="true"></i>
          {t('reply.classify')}
        </button>
        <p class="reply-status" id="reply-status" role="status"></p>
      </div>
    </div>
  );
};

/** The choice form. Nothing is preselected: the rep must choose (7). An automatic reply is not offered once Replied. */
const ChoiceForm: FC<{ shell: Shell; action: string; state: LeadState }> = ({ shell, action, state }) => {
  const t = shell.t;
  const offered = CHOICES.filter((choice) => !(state === 'Replied' && choice === 'auto_reply'));
  return (
    <form class="reply-form" method="post" action={action}>
      <h3 class="reply-subtitle">{t('reply.manual.heading')}</h3>
      <p class="hint">{t('reply.manual.hint')}</p>
      <fieldset class="reply-fieldset">
        <legend>{t('reply.choice.legend')}</legend>
        {offered.map((choice) => (
          <label class="reply-choice">
            <input type="radio" name="choice" value={choice} required />
            {t(`reply.choice.${choice}`)}
          </label>
        ))}
      </fieldset>
      <div>
        <button type="submit" class="button-primary">
          {t('reply.choice.submit')}
        </button>
      </div>
    </form>
  );
};

const StopForm: FC<{ shell: Shell; action: string; state: LeadState }> = ({ shell, action, state }) => {
  const t = shell.t;
  return (
    <form class="reply-form" method="post" action={action}>
      <h3 class="reply-subtitle">{t('reply.stop.heading')}</h3>
      <p class="hint">{t('reply.stop.body')}</p>
      {state === 'MeetingSet' ? <p class="hint">{t('reply.stop.meetingNote')}</p> : null}
      <label class="reply-choice">
        <input type="checkbox" name="confirm" value="yes" required />
        {t('reply.stop.confirm')}
      </label>
      <div>
        <button type="submit" class="button-danger">
          <i class={classes('fa-solid', 'fa-ban')} aria-hidden="true"></i>
          {t('reply.stop.submit')}
        </button>
      </div>
    </form>
  );
};

export const ReplyPanel: FC<ReplyPanelProps> = ({ shell, canAct, state, classification, action, paths, maxLength }) => {
  const t = shell.t;
  const repliable = REPLY_STATES.includes(state);
  return (
    <section class={classes('card', 'panel', 'reply-card')} aria-labelledby="reply-heading">
      <h2 id="reply-heading" class="card-title">
        {t('reply.heading')}
      </h2>
      {canAct && repliable ? <PasteBox shell={shell} paths={paths} maxLength={maxLength} /> : null}
      {classification !== null ? <Result shell={shell} classification={classification} /> : null}
      <PendingMessage shell={shell} state={state} action={action} />
      {canAct && repliable ? <ChoiceForm shell={shell} action={paths.resolve} state={state} /> : null}
      {!repliable && classification === null ? <p class="muted">{t('reply.none')}</p> : null}
      {canAct && !STOP_NOT_OFFERED.includes(state) ? <StopForm shell={shell} action={paths.stop} state={state} /> : null}
      {!canAct ? <p class="muted">{t('reply.readOnly')}</p> : null}
    </section>
  );
};
