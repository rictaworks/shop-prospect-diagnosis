import type { FC } from 'hono/jsx';
import {
  LOST_REASONS,
  MEETING_RESULTS,
  type LeadState,
  type LostReason,
  type MeetingBrief,
} from '../../../core/types';
import type { MeetingRecord } from '../../adapters/d1/leads';
import { splitSecondaryAxes, type SplitSecondaryAxes } from '../../../core/meeting-brief';
import { classes, EXTERNAL_LINK_REL, type Shell } from '../render';
import { isHttpUrl } from './diagnosis';

// Lead detail, lower half, meeting brief and meeting record (requirements 8, 11.5). The brief is built by code from
// the stored diagnosis. Every record field is a selection (a date input, radios, a list): no free text (8, 11.4).

export const MEETING_STYLES = `
.brief-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px 32px; font-size: 13px; line-height: 1.7; }
.brief-grid h3 { margin: 0 0 4px; font-size: 13px; font-weight: 700; }
.brief-grid ul { margin: 0; padding-left: 18px; }
.meeting-forms { display: grid; gap: 20px; margin-top: 20px; }
.meeting-form { display: grid; gap: 10px; max-width: 520px; }
.meeting-table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 12px; }
.meeting-table th, .meeting-table td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #eef1f6; }
`;

/**
 * States in which the brief is shown: from "candidate" on (a phone or visit contact is made from Candidate or Ready, 4.6),
 * until the store is stopped, declined or unusable.
 */
export const BRIEF_STATES: readonly LeadState[] = [
  'Candidate',
  'Ready',
  'Contacted',
  'FollowedUp1',
  'FollowedUp2',
  'Dormant',
  'Replied',
  'Engaged',
  'MeetingSet',
  'MeetingDone',
  'Won',
  'Lost',
];

export interface MeetingPanelProps {
  readonly shell: Shell;
  readonly canAct: boolean;
  readonly state: LeadState;
  readonly today: string;
  /** Null when the brief cannot be built; `unavailable` then says so. */
  readonly brief: MeetingBrief | null;
  readonly showBrief: boolean;
  /** The phone or visit channel is usable and a valid diagnosis is stored (4.6). The contact form needs both. */
  readonly phoneVisitUsable: boolean;
  readonly meetings: readonly MeetingRecord[];
  /** The reason of a no-progress loss (Engaged closed as lost without a meeting), or null when there is none. */
  readonly noProgressReason: LostReason | null;
  readonly paths: { readonly schedule: string; readonly held: string; readonly outcome: string; readonly contact: string };
}

/** The no-progress route sits beside the schedule route (meeting/no-progress). Derived here so the panel props stay as they are. */
function noProgressPath(schedulePath: string): string {
  return schedulePath.replace(/\/meeting\/schedule$/, '/meeting/no-progress');
}

/** States in which a phone or visit contact can be recorded (4.6). Other states never show the contact form. */
const PHONE_VISIT_STATES: readonly LeadState[] = ['Candidate', 'Ready'];

const ANSWER_VALUES: readonly string[] = ['yes', 'no'];
const MAIL_SOURCE_VALUES: readonly string[] = ['store_site', 'third_party_only', 'none'];

/** Shows an observation value as the screen text of its answer; a number or date stays as it is. */
function valueLabel(t: Shell['t'], value: string): string {
  if (ANSWER_VALUES.includes(value)) return t(`leads.detail.answer.${value}`);
  if (MAIL_SOURCE_VALUES.includes(value)) return t(`leads.detail.mailSource.${value}`);
  return value;
}

/** The other medium-or-higher axes in two groups: the ones the service covers, and the ones it does not (8). */
const OtherAxes: FC<{ shell: Shell; groups: SplitSecondaryAxes }> = ({ shell, groups }) => {
  const t = shell.t;
  const group = (
    heading: string,
    axes: SplitSecondaryAxes['serviceable'],
  ) => (
    <>
      <p class="hint">{t(heading)}</p>
      {axes.length === 0 ? (
        <p class="muted">{t('meeting.brief.noOthers')}</p>
      ) : (
        <ul>
          {axes.map((axis) => (
            <li>
              {t(`leads.detail.axis.${axis.axis}`)} · {t(`leads.detail.severity.${axis.severity}`)}
            </li>
          ))}
        </ul>
      )}
    </>
  );
  return (
    <>
      {group('meeting.brief.othersServiceable', groups.serviceable)}
      {group('meeting.brief.othersNotServiceable', groups.notServiceable)}
    </>
  );
};

const Brief: FC<{ shell: Shell; brief: MeetingBrief }> = ({ shell, brief }) => {
  const t = shell.t;
  return (
    <div class="brief-grid">
      <div>
        <h3>{t('meeting.brief.store')}</h3>
        {t(`leads.industry.${brief.industry}`)} · {brief.municipality}
      </div>
      <div>
        <h3>{t('meeting.brief.primary')}</h3>
        {t(`leads.detail.axis.${brief.primaryAxis}`)} · {t(`leads.detail.severity.${brief.primarySeverity}`)}
      </div>
      <div>
        <h3>{t('meeting.brief.evidence')}</h3>
        <ul>
          {brief.primaryEvidence.map((ref) => (
            <li>
              <b class="item-id">{ref.itemId}</b> {valueLabel(t, ref.value)}{' '}
              <span class="muted">
                ({t('meeting.brief.observed')} {ref.observedOn})
              </span>{' '}
              {isHttpUrl(ref.evidenceUrl) ? (
                <a href={ref.evidenceUrl} rel={EXTERNAL_LINK_REL} target="_blank">
                  {t('meeting.brief.source')}
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h3>{t('meeting.brief.confirm')}</h3>
        <ul>
          {brief.checkItems.map((item) => (
            <li>{t(`meeting.check.${item}`)}</li>
          ))}
        </ul>
      </div>
      <div>
        <h3>{t('meeting.brief.others')}</h3>
        <OtherAxes shell={shell} groups={splitSecondaryAxes(brief.secondaryAxes)} />
      </div>
      <div>
        <h3>{t('meeting.talk.heading')}</h3>
        <p class="hint">{t('meeting.talk.lead')}</p>
        <ul>
          <li>{t('meeting.talk.opening')}</li>
          <li>{t('meeting.talk.evidence')}</li>
          <li>{t('meeting.talk.confirm')}</li>
          <li>{t('meeting.talk.close')}</li>
        </ul>
      </div>
    </div>
  );
};

const ContactForm: FC<{ shell: Shell; action: string; today: string }> = ({ shell, action, today }) => {
  const t = shell.t;
  return (
    <form class="meeting-form" method="post" action={action}>
      <h3 class="reply-subtitle">{t('meeting.contact.heading')}</h3>
      <p class="hint">{t('meeting.contact.hint')}</p>
      <label class="reply-label" for="contact-date">
        {t('meeting.contact.date')}
      </label>
      <input id="contact-date" class="field-input" type="date" name="date" max={today} required />
      <div>
        <button type="submit" class="button-primary">
          {t('meeting.contact.submit')}
        </button>
      </div>
    </form>
  );
};

const ScheduleForm: FC<{ shell: Shell; action: string; today: string }> = ({ shell, action, today }) => {
  const t = shell.t;
  return (
    <form class="meeting-form" method="post" action={action}>
      <h3 class="reply-subtitle">{t('meeting.schedule.heading')}</h3>
      <label class="reply-label" for="meeting-date">
        {t('meeting.schedule.date')}
      </label>
      <input id="meeting-date" class="field-input" type="date" name="date" min={today} required />
      <div>
        <button type="submit" class="button-primary">
          {t('meeting.schedule.submit')}
        </button>
      </div>
    </form>
  );
};

/** Engaged -> Lost without a meeting. The reason is picked from the closed list; there is no free text (8). */
const NoProgressForm: FC<{ shell: Shell; action: string }> = ({ shell, action }) => {
  const t = shell.t;
  return (
    <form class="meeting-form" method="post" action={action}>
      <h3 class="reply-subtitle">{t('meeting.noProgress.heading')}</h3>
      <p class="hint">{t('meeting.noProgress.hint')}</p>
      <label class="reply-label" for="no-progress-reason">
        {t('meeting.noProgress.reason')}
      </label>
      <select id="no-progress-reason" class="field-input" name="reason" required>
        <option value="">{t('meeting.noProgress.reasonChoose')}</option>
        {LOST_REASONS.map((reason) => (
          <option value={reason}>{t(`meeting.lostReason.${reason}`)}</option>
        ))}
      </select>
      <div>
        <button type="submit" class="button-primary">
          {t('meeting.noProgress.submit')}
        </button>
      </div>
    </form>
  );
};

const HeldForm: FC<{ shell: Shell; action: string }> = ({ shell, action }) => {
  const t = shell.t;
  return (
    <form class="meeting-form" method="post" action={action}>
      <h3 class="reply-subtitle">{t('meeting.held.heading')}</h3>
      <p class="hint">{t('meeting.held.body')}</p>
      <div>
        <button type="submit" class="button-primary">
          {t('meeting.held.submit')}
        </button>
      </div>
    </form>
  );
};

const OutcomeForm: FC<{ shell: Shell; action: string; today: string }> = ({ shell, action, today }) => {
  const t = shell.t;
  return (
    <form class="meeting-form" method="post" action={action}>
      <h3 class="reply-subtitle">{t('meeting.outcome.heading')}</h3>
      <fieldset class="reply-fieldset">
        <legend>{t('meeting.outcome.result')}</legend>
        {MEETING_RESULTS.map((result) => (
          <label class="reply-choice">
            <input type="radio" name="result" value={result} required />
            {t(`meeting.result.${result}`)}
          </label>
        ))}
      </fieldset>
      <label class="reply-label" for="meeting-reason">
        {t('meeting.outcome.reason')}
      </label>
      <select id="meeting-reason" class="field-input" name="reason">
        <option value="">{t('meeting.outcome.reasonChoose')}</option>
        {LOST_REASONS.map((reason) => (
          <option value={reason}>{t(`meeting.lostReason.${reason}`)}</option>
        ))}
      </select>
      <label class="reply-label" for="meeting-next">
        {t('meeting.outcome.nextOn')}
      </label>
      <input id="meeting-next" class="field-input" type="date" name="nextOn" min={today} />
      <p class="hint">{t('meeting.outcome.hint')}</p>
      <div>
        <button type="submit" class="button-primary">
          {t('meeting.outcome.submit')}
        </button>
      </div>
    </form>
  );
};

const MeetingList: FC<{ shell: Shell; meetings: readonly MeetingRecord[] }> = ({ shell, meetings }) => {
  const t = shell.t;
  if (meetings.length === 0) return <p class="muted">{t('meeting.record.none')}</p>;
  return (
    <div class="table-scroll">
      <table class="meeting-table">
        <thead>
          <tr>
            <th scope="col">{t('meeting.list.scheduled')}</th>
            <th scope="col">{t('meeting.list.result')}</th>
          </tr>
        </thead>
        <tbody>
          {meetings.map((meeting) => (
            <tr>
              <td>{meeting.scheduledOn ?? ''}</td>
              <td>
                {meeting.outcome === null ? (
                  t('meeting.list.waiting')
                ) : (
                  <>
                    {t(`meeting.result.${meeting.outcome.result}`)}
                    {meeting.outcome.result === 'lost' ? (
                      <span class="muted"> · {t(`meeting.lostReason.${meeting.outcome.reason}`)}</span>
                    ) : null}
                    {meeting.outcome.result === 'continued' ? (
                      <span class="muted">
                        {' '}
                        {t('meeting.list.nextOn')} {meeting.outcome.nextOn}
                      </span>
                    ) : null}
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export const MeetingPanel: FC<MeetingPanelProps> = ({
  shell,
  canAct,
  state,
  today,
  brief,
  showBrief,
  phoneVisitUsable,
  meetings,
  noProgressReason,
  paths,
}) => {
  const t = shell.t;
  return (
    <section class={classes('card', 'panel', 'meeting-card')} aria-labelledby="meeting-heading">
      <h2 id="meeting-heading" class="card-title">
        {t('meeting.brief.heading')}
      </h2>
      {showBrief ? (
        brief === null ? (
          <p class="muted">{t('meeting.brief.unavailable')}</p>
        ) : (
          <Brief shell={shell} brief={brief} />
        )
      ) : null}
      <h3 class={classes('panel-title', 'obs-section')}>{t('meeting.record.heading')}</h3>
      <MeetingList shell={shell} meetings={meetings} />
      {state === 'Lost' && noProgressReason !== null ? (
        <p>
          {t('meeting.noProgress.recorded')}
          <span class="muted"> · {t(`meeting.lostReason.${noProgressReason}`)}</span>
        </p>
      ) : null}
      {canAct ? (
        <div class="meeting-forms">
          {phoneVisitUsable && PHONE_VISIT_STATES.includes(state) ? <ContactForm shell={shell} action={paths.contact} today={today} /> : null}
          {state === 'Engaged' ? <ScheduleForm shell={shell} action={paths.schedule} today={today} /> : null}
          {state === 'Engaged' ? <NoProgressForm shell={shell} action={noProgressPath(paths.schedule)} /> : null}
          {state === 'MeetingSet' ? <HeldForm shell={shell} action={paths.held} /> : null}
          {state === 'MeetingDone' ? <OutcomeForm shell={shell} action={paths.outcome} today={today} /> : null}
        </div>
      ) : (
        <p class="muted">{t('meeting.record.readOnly')}</p>
      )}
    </section>
  );
};
