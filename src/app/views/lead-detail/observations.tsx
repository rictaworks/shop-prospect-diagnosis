import type { FC } from 'hono/jsx';
import {
  observationFieldName,
  type ObservationInputError,
  type RawObservationField,
  type RawObservationInput,
} from '../../../core/observation-input';
import {
  OBSERVATION_CATEGORIES,
  OBSERVATION_ITEM_CATEGORY,
  OBSERVATION_ITEM_IDS,
  type ObservationCategory,
  type ObservationItemId,
} from '../../../core/types';
import { classes, type Shell } from '../render';

// Observation checklist (requirements 4.1, 11.5). Each item is value, evidence URL and observed date, or
// unconfirmed. Field names come from observationFieldName so the route reads exactly what is rendered.
// Read-only mode renders the same items disabled, with no form element and no save button.

const TRI_STATE: readonly ObservationItemId[] = ['E1', 'E2', 'E3', 'M2', 'M3', 'D1', 'D3', 'A1', 'A2', 'A3', 'R1'];
const MAIL_SOURCE_CHOICES = ['store_site', 'third_party_only', 'none', 'unconfirmed'] as const;
const ANSWER_CHOICES = ['yes', 'no', 'unconfirmed'] as const;
const CATEGORY_HEADING: Readonly<Record<ObservationCategory, string>> = {
  eligibility: 'leads.detail.section.eligibility',
  channel: 'leads.detail.section.channel',
  discovery: 'leads.detail.section.discovery',
  selection: 'leads.detail.section.selection',
  action: 'leads.detail.section.action',
  return: 'leads.detail.section.return',
};

export interface ObservationFormProps {
  readonly shell: Shell;
  readonly action: string;
  readonly values: RawObservationInput;
  readonly errors: readonly ObservationInputError[];
  readonly readOnly: boolean;
  /** Epoch seconds when the form was rendered. The save computes the time spent from it (11.6). */
  readonly openedAt: number;
}

function fieldOf(values: RawObservationInput, itemId: ObservationItemId): RawObservationField {
  return values[itemId] ?? { answer: '', value: '', evidenceUrl: '', observedOn: '' };
}

/** Radio group for a tri-state item. An answer that is not yes or no shows as unconfirmed. */
const AnswerChoice: FC<{ shell: Shell; itemId: ObservationItemId; field: RawObservationField; readOnly: boolean }> = ({
  shell,
  itemId,
  field,
  readOnly,
}) => {
  const t = shell.t;
  const current = field.answer === 'yes' || field.answer === 'no' ? field.answer : 'unconfirmed';
  return (
    <fieldset class="radio-group">
      <legend class="sr-only">
        {itemId} {t(`leads.detail.item.${itemId}`)}
      </legend>
      {ANSWER_CHOICES.map((choice) => (
        <label class="radio-option">
          <input
            type="radio"
            name={observationFieldName('answer', itemId)}
            value={choice}
            checked={current === choice}
            disabled={readOnly}
          />
          {t(`leads.detail.answer.${choice}`)}
        </label>
      ))}
    </fieldset>
  );
};

/** The value control of one item: a choice for tri-state items, a select for M1, otherwise a typed input. */
const ValueControl: FC<{ shell: Shell; itemId: ObservationItemId; field: RawObservationField; readOnly: boolean }> = ({
  shell,
  itemId,
  field,
  readOnly,
}) => {
  const t = shell.t;
  if (TRI_STATE.includes(itemId))
    return <AnswerChoice shell={shell} itemId={itemId} field={field} readOnly={readOnly} />;
  if (itemId === 'M1') {
    const current = field.answer === '' ? 'unconfirmed' : field.answer;
    return (
      <>
        <label class="sr-only" for={`answer-${itemId}`}>
          {itemId} {t(`leads.detail.item.${itemId}`)}
        </label>
        <select
          id={`answer-${itemId}`}
          name={observationFieldName('answer', itemId)}
          class="field-input"
          disabled={readOnly}
        >
          {MAIL_SOURCE_CHOICES.map((choice) => (
            <option value={choice} selected={current === choice}>
              {t(`leads.detail.mailSource.${choice}`)}
            </option>
          ))}
        </select>
      </>
    );
  }
  return (
    <>
      <label class="sr-only" for={`value-${itemId}`}>
        {itemId} {t(`leads.detail.item.${itemId}`)}
      </label>
      <input
        id={`value-${itemId}`}
        type={itemId === 'D4' ? 'date' : 'text'}
        name={observationFieldName('value', itemId)}
        value={field.value}
        class="field-input"
        autocomplete="off"
        disabled={readOnly}
      />
      {itemId === 'C3' ? <p class="hint">{t('leads.detail.hint.comparisonCounts')}</p> : null}
    </>
  );
};

/** One checklist row: the item, its value control, its evidence URL and its observed date. */
const ObservationRow: FC<{
  shell: Shell;
  itemId: ObservationItemId;
  field: RawObservationField;
  readOnly: boolean;
}> = ({ shell, itemId, field, readOnly }) => {
  const t = shell.t;
  return (
    <tr>
      <th scope="row" class="item-cell">
        <b class="item-id">{itemId}</b> {t(`leads.detail.item.${itemId}`)}
      </th>
      <td>
        <ValueControl shell={shell} itemId={itemId} field={field} readOnly={readOnly} />
      </td>
      <td>
        <label class="sr-only" for={`url-${itemId}`}>
          {itemId} {t('leads.detail.evidenceUrl')}
        </label>
        <input
          id={`url-${itemId}`}
          type="url"
          name={observationFieldName('url', itemId)}
          value={field.evidenceUrl}
          class="field-input"
          autocomplete="off"
          disabled={readOnly}
        />
      </td>
      <td>
        <label class="sr-only" for={`date-${itemId}`}>
          {itemId} {t('leads.detail.observedOn')}
        </label>
        <input
          id={`date-${itemId}`}
          type="date"
          name={observationFieldName('date', itemId)}
          value={field.observedOn}
          class="field-input"
          disabled={readOnly}
        />
      </td>
    </tr>
  );
};

const CategoryTable: FC<{
  shell: Shell;
  category: ObservationCategory;
  values: RawObservationInput;
  readOnly: boolean;
}> = ({ shell, category, values, readOnly }) => {
  const t = shell.t;
  const items = OBSERVATION_ITEM_IDS.filter((id) => OBSERVATION_ITEM_CATEGORY[id] === category);
  return (
    <section class="obs-section">
      <h3 class="obs-heading">{t(CATEGORY_HEADING[category])}</h3>
      <div class="table-scroll">
        <table class="obs-table">
          <thead>
            <tr>
              <th scope="col">{t('leads.detail.column.item')}</th>
              <th scope="col">{t('leads.detail.column.value')}</th>
              <th scope="col">{t('leads.detail.evidenceUrl')}</th>
              <th scope="col">{t('leads.detail.observedOn')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((itemId) => (
              <ObservationRow shell={shell} itemId={itemId} field={fieldOf(values, itemId)} readOnly={readOnly} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
};

export const ObservationForm: FC<ObservationFormProps> = ({ shell, action, values, errors, readOnly, openedAt }) => {
  const t = shell.t;
  const checklist = OBSERVATION_CATEGORIES.map((category) => (
    <CategoryTable shell={shell} category={category} values={values} readOnly={readOnly} />
  ));
  return (
    <section class={classes('card', 'observation-card')} aria-labelledby="observations-heading">
      <div class="card-head">
        <h2 id="observations-heading" class="card-title">
          {t('leads.detail.observations.heading')}
        </h2>
        <span class="muted">{t('leads.detail.observations.note')}</span>
      </div>
      {readOnly ? <p class="notice">{t('leads.detail.readOnly')}</p> : null}
      {errors.length > 0 ? (
        <div class="form-alert" role="alert">
          <p>{t('leads.detail.error.heading')}</p>
          <ul>
            {errors.map((error) => (
              <li>
                <b>{error.itemId}</b> {t(`leads.detail.error.${error.code}`)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {readOnly ? (
        <div class="observation-form">{checklist}</div>
      ) : (
        <form method="post" action={action} class="observation-form">
          <input type="hidden" name="openedAt" value={String(openedAt)} />
          {checklist}
          <div class="actions">
            <button type="submit" class={classes('button')}>
              {t('leads.detail.observations.save')}
            </button>
          </div>
        </form>
      )}
    </section>
  );
};
