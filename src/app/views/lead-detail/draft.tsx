import type { FC } from 'hono/jsx';
import {
  type BannedPhraseCategory,
  DRAFT_CHANNELS,
  type DraftChannel,
  OBSERVATION_ITEM_IDS,
  type ObservationItemId,
  VALIDATION_RULES,
  type ValidationRule,
} from '../../../core/types';
import { classes, type Shell } from '../render';

// Message draft area of the lead detail screen (requirements 5, 11.5). Follows app-ui/LeadDetail.dc.html:
// channel and draft actions, the text with its counters, the F5 result with its violations, the claims, and the
// copy and mark-as-sent actions. The app never sends a message. Styles are classes in the nonce'd block.
export const DRAFT_STYLES = `
.draft-card { display: flex; flex-direction: column; gap: 16px; }
.draft-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 12px; }
.draft-tools { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; }
.draft-tools .field-select { width: 200px; }
.field-select { box-sizing: border-box; min-height: 44px; padding: 8px 12px; border: 1px solid #b8c4d6; border-radius: 6px; font: inherit; font-size: 14px; color: #0a1628; background: #ffffff; }
.draft-body { display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start; }
.draft-text { flex: 3 1 480px; min-width: 0; }
.draft-side { flex: 2 1 300px; min-width: 0; display: flex; flex-direction: column; gap: 16px; }
.field-label { display: block; font-size: 13px; font-weight: 500; margin-bottom: 6px; }
.draft-textarea { box-sizing: border-box; width: 100%; min-height: 44px; padding: 8px 12px; border: 1px solid #b8c4d6; border-radius: 6px; font: inherit; font-size: 14px; color: #0a1628; background: #ffffff; line-height: 1.8; resize: vertical; }
.draft-counters { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; color: #4a5b78; margin-top: 6px; }
.check-box { border: 1px solid #9cc7ab; background: #f0f8f3; border-radius: 10px; padding: 14px; }
.check-box-fail { border-color: #e3a29b; background: #fdecea; }
.check-title { display: flex; gap: 8px; align-items: center; font-weight: 700; color: #1d6b3a; }
.check-box-fail .check-title { color: #b42318; }
.check-list { list-style: none; margin: 8px 0 0; padding: 0; }
.check-item { display: flex; gap: 10px; align-items: flex-start; padding: 6px 0; font-size: 13px; }
.check-pass > i { color: #1d6b3a; }
.check-fail > i { color: #b42318; }
.check-skip > i { color: #4a5b78; }
.check-detail { margin: 2px 0 0; font-size: 12px; color: #b42318; }
.draft-actions { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
.draft-actions .hint { margin: 0; align-self: center; }
.button-primary { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 0 20px; border-radius: 6px; background: #f47c20; color: #0a1628; font-weight: 700; font-size: 14px; border: 0; font-family: inherit; cursor: pointer; }
.button-primary:disabled { opacity: .5; cursor: not-allowed; }
.draft-inline-form { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; margin: 0; }
.draft-status { margin: 0; font-size: 13px; color: #4a5b78; min-height: 1.2em; }
.claims-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.claims-table th { text-align: left; font-weight: 500; color: #4a5b78; font-size: 12px; padding: 8px; border-bottom: 1px solid #dde3ec; }
.claims-table td { padding: 8px; border-bottom: 1px solid #eef1f6; vertical-align: top; }
`;

export type DraftNotice = 'reengaged' | 'generated' | 'generatedManual' | 'manual' | 'saved' | 'sent' | 'notSendable';
export const DRAFT_NOTICES: readonly DraftNotice[] = [
  'reengaged',
  'generated',
  'generatedManual',
  'manual',
  'saved',
  'sent',
  'notSendable',
];

export interface ViolationView {
  readonly rule: ValidationRule;
  readonly bannedCategory?: BannedPhraseCategory | undefined;
  /** Index of the claim the violation concerns, shown as a number starting at 1. */
  readonly claimNumber?: number | undefined;
  readonly claimSentence?: string | undefined;
  /** Set when the claim's sentence is not in the text (an evidence violation not about the observation). */
  readonly reason?: 'sentence_missing' | undefined;
}

export interface ClaimView {
  readonly sentence: string;
  readonly itemId: ObservationItemId;
  readonly figure: number | null;
}

export interface DraftView {
  readonly id: string;
  readonly channel: DraftChannel;
  readonly body: string;
  readonly sentAt: string | null;
  readonly sendable: boolean;
  readonly violations: readonly ViolationView[];
  readonly claims: readonly ClaimView[];
  readonly length: number;
  readonly limit: number;
  /** Edit amount from the AI text in whole percent, or null for a hand-written draft. */
  readonly editPercent: number | null;
}

export interface DraftPanelProps {
  readonly shell: Shell;
  /** The detail page path; draft actions are posted under it. */
  readonly basePath: string;
  /** True for the assigned Rep while a message can still be written. */
  readonly canWrite: boolean;
  readonly readOnlyForRole: boolean;
  /** Why a message cannot be written, as an i18n key suffix; null when it can. */
  readonly blockedKey: string | null;
  readonly channels: readonly { readonly channel: DraftChannel; readonly available: boolean }[];
  readonly draft: DraftView | null;
  readonly notice: DraftNotice | null;
  /** Re-engagement of a Dormant lead: null when not applicable, else whether it can start now and from when. */
  readonly reengage: { readonly available: boolean; readonly dueOn: string } | null;
  readonly bodyRows: number;
}

const CHECK_ORDER: readonly ValidationRule[] = VALIDATION_RULES;

/** Where the problem is, in words the rep can find in the text. */
const Where: FC<{ shell: Shell; violation: ViolationView }> = ({ shell, violation }) => {
  const t = shell.t;
  if (violation.claimNumber !== undefined) {
    return (
      <>
        <p class="check-detail">
          {t('leads.draft.where.claim')} {violation.claimNumber}: {violation.claimSentence ?? ''}
        </p>
        {violation.reason === 'sentence_missing' ? <p class="check-detail">{t('leads.draft.where.sentenceMissing')}</p> : null}
      </>
    );
  }
  if (violation.bannedCategory !== undefined) {
    return (
      <p class="check-detail">
        {t('leads.draft.where.category')}: {t(`leads.draft.bannedCategory.${violation.bannedCategory}`)}
      </p>
    );
  }
  return <p class="check-detail">{t('leads.draft.where.text')}</p>;
};

const ValidationBox: FC<{ shell: Shell; draft: DraftView }> = ({ shell, draft }) => {
  const t = shell.t;
  const overLength = draft.violations.some((violation) => violation.rule === 'length');
  return (
    <div
      class={draft.sendable ? 'check-box' : classes('check-box', 'check-box-fail')}
      role="status"
      id="draft-validation"
    >
      <div class="check-title">
        <i
          class={draft.sendable ? classes('fa-solid', 'fa-circle-check') : classes('fa-solid', 'fa-circle-xmark')}
          aria-hidden="true"
        ></i>
        {draft.sendable ? t('leads.draft.ready') : t('leads.draft.notReady')}
      </div>
      <ul class="check-list">
        {CHECK_ORDER.map((rule) => {
          const found = draft.violations.filter((violation) => violation.rule === rule);
          const skipped = overLength && rule !== 'length';
          const state = skipped ? 'check-skip' : found.length > 0 ? 'check-fail' : 'check-pass';
          const icon = skipped
            ? classes('fa-regular', 'fa-circle')
            : found.length > 0
              ? classes('fa-solid', 'fa-xmark')
              : classes('fa-solid', 'fa-check');
          return (
            <li class={classes('check-item', state)} data-rule={rule}>
              <i class={icon} aria-hidden="true"></i>
              <div>
                <div>{t(`leads.draft.check.${rule}`)}</div>
                {skipped ? <p class="check-detail">{t('leads.draft.notChecked')}</p> : null}
                {found.map((violation) =>
                  rule === 'length' ? (
                    <p class="check-detail">
                      {t('leads.draft.where.length')}: {draft.length} / {draft.limit} {t('leads.draft.characters')}
                    </p>
                  ) : (
                    <Where shell={shell} violation={violation} />
                  ),
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

const ClaimsTable: FC<{ shell: Shell; claims: readonly ClaimView[] }> = ({ shell, claims }) => {
  const t = shell.t;
  return (
    <div>
      <h3 class="obs-heading">{t('leads.draft.claims.heading')}</h3>
      {claims.length === 0 ? (
        <p class="muted">{t('leads.draft.claims.none')}</p>
      ) : (
        <table class="claims-table">
          <thead>
            <tr>
              <th scope="col">{t('leads.draft.claims.claim')}</th>
              <th scope="col">{t('leads.draft.claims.item')}</th>
              <th scope="col">{t('leads.draft.claims.value')}</th>
            </tr>
          </thead>
          <tbody>
            {claims.map((claim) => (
              <tr>
                <td>{claim.sentence}</td>
                <td>{claim.itemId}</td>
                <td>{claim.figure === null ? '' : String(claim.figure)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
};

/** The claims of an editable text: the Rep re-enters one row per sentence, plus two blank rows for new ones (5.3). */
const ClaimsEditor: FC<{ shell: Shell; claims: readonly ClaimView[] }> = ({ shell, claims }) => {
  const t = shell.t;
  const rows: readonly (ClaimView | null)[] = [...claims, null, null];
  return (
    <div>
      <h3 class="obs-heading">{t('leads.draft.claims.edit')}</h3>
      <p class="hint">{t('leads.draft.claims.editHint')}</p>
      <input type="hidden" name="claimsSubmitted" value="1" />
      <table class="claims-table">
        <thead>
          <tr>
            <th scope="col">{t('leads.draft.claims.claim')}</th>
            <th scope="col">{t('leads.draft.claims.item')}</th>
            <th scope="col">{t('leads.draft.claims.value')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((claim) => (
            <tr>
              <td>
                <input
                  type="text"
                  name="claimSentence"
                  class="field-input"
                  aria-label={t('leads.draft.claims.claim')}
                  value={claim?.sentence ?? ''}
                />
              </td>
              <td>
                <select name="claimItemId" class="field-select" aria-label={t('leads.draft.claims.item')}>
                  <option value="" selected={claim === null}></option>
                  {OBSERVATION_ITEM_IDS.map((itemId) => (
                    <option value={itemId} selected={claim?.itemId === itemId}>
                      {itemId}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <input
                  type="number"
                  name="claimFigure"
                  class="field-input"
                  min="0"
                  step="any"
                  aria-label={t('leads.draft.claims.value')}
                  value={claim === null || claim.figure === null ? '' : String(claim.figure)}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const ChannelSelect: FC<{ shell: Shell; props: DraftPanelProps }> = ({ shell, props }) => {
  const t = shell.t;
  return (
    <div>
      <label class="field-label" for="draft-channel">
        {t('leads.draft.channel')}
      </label>
      <select id="draft-channel" name="channel" class="field-select" form="draft-manual-form">
        {DRAFT_CHANNELS.map((channel) => {
          const entry = props.channels.find((item) => item.channel === channel);
          const available = entry?.available === true;
          return (
            <option value={channel} disabled={!available} selected={props.draft?.channel === channel}>
              {t(`leads.detail.channel.${channel}`)}
              {available ? '' : ` (${t('leads.draft.channelUnavailable')})`}
            </option>
          );
        })}
      </select>
    </div>
  );
};

const Notice: FC<{ shell: Shell; notice: DraftNotice | null }> = ({ shell, notice }) =>
  notice === null ? null : (
    <p class="notice" role="status">
      {shell.t(`leads.draft.notice.${notice}`)}
    </p>
  );

export const DraftPanel: FC<DraftPanelProps> = (props) => {
  const { shell, basePath, canWrite, draft, notice, readOnlyForRole, blockedKey } = props;
  const t = shell.t;
  const sent = draft !== null && draft.sentAt !== null;
  const editable = canWrite && draft !== null && !sent;
  const draftPath = `${basePath}/draft`;
  return (
    <section class={classes('card', 'draft-card')} id="draft" aria-labelledby="draft-heading">
      <style nonce={shell.nonce} dangerouslySetInnerHTML={{ __html: DRAFT_STYLES }} />
      <div class="draft-head">
        <h2 id="draft-heading" class="card-title">
          {t('leads.draft.heading')}
        </h2>
        {canWrite ? (
          <div class="draft-tools">
            <ChannelSelect shell={shell} props={props} />
            <button
              type="button"
              class="button-outline"
              id="draft-generate"
              data-url={`${draftPath}/generate`}
              data-next={`${basePath}?draft=generated#draft`}
              data-next-manual={`${basePath}?draft=generatedManual#draft`}
              data-msg-generating={t('leads.draft.msg.generating')}
              data-msg-key-missing={t('leads.draft.msg.keyMissing')}
              data-msg-auth-failed={t('leads.draft.msg.authFailed')}
              data-msg-quota={t('leads.draft.msg.quota')}
              data-msg-model={t('leads.draft.msg.model')}
              data-msg-provider={t('leads.draft.msg.provider')}
              data-msg-blocked={t('leads.draft.msg.blocked')}
              data-msg-error={t('leads.draft.msg.error')}
            >
              {t('leads.draft.generate')}
            </button>
            <form method="post" action={`${draftPath}/manual`} id="draft-manual-form" class="draft-inline-form">
              <button type="submit" class="button-outline">
                {t('leads.draft.manual')}
              </button>
            </form>
          </div>
        ) : null}
      </div>
      <p class="draft-status" id="draft-status" role="status" aria-live="polite"></p>
      <Notice shell={shell} notice={notice} />
      {readOnlyForRole ? <p class="notice">{t('leads.draft.readOnly')}</p> : null}
      {blockedKey !== null ? (
        <p class="notice" id="draft-blocked">
          {t(blockedKey)}
        </p>
      ) : null}
      {props.reengage === null ? null : props.reengage.available ? (
        <form method="post" action={`${basePath}/reengage`} class="draft-inline-form">
          <button type="submit" class="button-outline" id="draft-reengage">
            {t('leads.draft.reengage')}
          </button>
        </form>
      ) : (
        <p class="muted">
          {t('leads.draft.reengageFrom')} {props.reengage.dueOn}
        </p>
      )}
      {draft === null ? (
        <p class="muted">{t('leads.draft.empty')}</p>
      ) : (
        <form method="post" action={`${draftPath}/${draft.id}/save`} class="draft-form" id="draft-form">
          <div class="draft-body">
            <div class="draft-text">
              <label class="field-label" for="draft-text">
                {t('leads.draft.bodyLabel')}
              </label>
              <textarea id="draft-text" name="body" class="draft-textarea" rows={props.bodyRows} readonly={!editable}>
                {draft.body}
              </textarea>
              <div class="draft-counters">
                <span>
                  {draft.editPercent === null
                    ? t('leads.draft.noBaseline')
                    : `${t('leads.draft.editedPrefix')} ${draft.editPercent}${t('leads.draft.editedSuffix')}`}
                </span>
                <span>
                  {draft.length} / {draft.limit} {t('leads.draft.characters')}
                </span>
              </div>
            </div>
            <div class="draft-side">
              <ValidationBox shell={shell} draft={draft} />
              {editable ? (
                <ClaimsEditor shell={shell} claims={draft.claims} />
              ) : (
                <ClaimsTable shell={shell} claims={draft.claims} />
              )}
            </div>
          </div>
          {sent ? (
            <p class="notice">
              {t('leads.draft.sentLocked')} {t('leads.draft.sentOn')} {draft.sentAt}
            </p>
          ) : null}
          <div class="draft-actions">
            {editable ? (
              <button type="submit" class="button-outline">
                {t('leads.draft.save')}
              </button>
            ) : null}
            <button
              type="button"
              class="button-outline"
              id="draft-copy"
              data-target="draft-text"
              data-msg-copied={t('leads.draft.copied')}
              data-msg-failed={t('leads.draft.copyFailed')}
            >
              {t('leads.draft.copy')}
            </button>
            {editable ? (
              <button
                type="submit"
                class="button-primary"
                id="draft-mark-sent"
                formaction={`${draftPath}/${draft.id}/sent`}
                disabled={!draft.sendable}
              >
                {t('leads.draft.markSent')}
              </button>
            ) : null}
            <span class="hint">{t('leads.draft.neverSends')}</span>
          </div>
        </form>
      )}
      {canWrite || draft !== null ? <script defer src="/assets/byok-client.js"></script> : null}
    </section>
  );
};
