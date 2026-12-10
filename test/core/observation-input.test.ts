import { describe, expect, it } from 'vitest';
import {
  observationSetToInput,
  parseObservationInput,
  type RawObservationInput,
} from '../../src/core/observation-input';
import type { EvidencePolicy } from '../../src/core/evidence-url';
import { OBSERVATION_ITEM_IDS, type ObservationSet } from '../../src/core/types';

// Requirements 4.1: each observation is value, evidence URL and observed date, or unconfirmed.
// Unconfirmed is never stored as "no".
const TODAY = '2026-12-10';
const POLICY: EvidencePolicy = {
  ownHost: 'aoba-hair.example',
  maxLength: 2048,
  mapsRules: [{ host: 'maps.google.com', pathPrefix: '/' }],
  bookingRules: [],
  snsRules: [{ host: 'instagram.com', pathPrefix: '/' }],
};
const LIMITS = { maxCount: 100000, comparisonMaxCount: 20 };
const OWN = 'https://aoba-hair.example/';
const MAPS = 'https://maps.google.com/?cid=1';

function field(
  answer: string,
  value = '',
  evidenceUrl = '',
  observedOn = '',
): { answer: string; value: string; evidenceUrl: string; observedOn: string } {
  return { answer, value, evidenceUrl, observedOn };
}

/** A complete, valid input: every item unconfirmed except the ones given in `overrides`. */
function input(overrides: RawObservationInput = {}): RawObservationInput {
  return { ...overrides };
}

function parse(raw: RawObservationInput) {
  return parseObservationInput(raw, { policy: POLICY, today: TODAY, limits: LIMITS });
}

describe('parseObservationInput (requirements 4.1)', () => {
  it('treats an absent or unconfirmed item as unconfirmed, never as no', () => {
    const result = parse(input({ E1: field('unconfirmed'), E2: field('') }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.set.E1).toEqual({ status: 'unconfirmed' });
    expect(result.set.E2).toEqual({ status: 'unconfirmed' });
    expect(result.set.E3).toEqual({ status: 'unconfirmed' });
    expect(Object.keys(result.set).sort()).toEqual([...OBSERVATION_ITEM_IDS].sort());
  });

  it('stores a confirmed yes or no with its evidence URL and observed date', () => {
    const result = parse(input({ E1: field('no', '', OWN, '2026-12-08') }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.set.E1).toEqual({ status: 'confirmed', value: 'no', evidenceUrl: OWN, observedOn: '2026-12-08' });
  });

  it('requires evidence URL and observed date for every confirmed item', () => {
    const result = parse(input({ D1: field('yes', '', '', '') }));
    expect(result).toEqual({ ok: false, errors: [{ itemId: 'D1', code: 'evidence_missing' }] });
    const noDate = parse(input({ D1: field('yes', '', OWN, '') }));
    expect(noDate).toEqual({ ok: false, errors: [{ itemId: 'D1', code: 'observed_on_invalid' }] });
  });

  it('refuses an evidence URL outside the allowed page types', () => {
    const result = parse(input({ A1: field('yes', '', 'https://news.example.jp/a', '2026-12-08') }));
    expect(result).toEqual({ ok: false, errors: [{ itemId: 'A1', code: 'evidence_url_rejected' }] });
  });

  it('refuses an observed date after today and an impossible date', () => {
    expect(parse(input({ R1: field('no', '', OWN, '2026-12-11') }))).toEqual({
      ok: false,
      errors: [{ itemId: 'R1', code: 'observed_on_future' }],
    });
    expect(parse(input({ R1: field('no', '', OWN, '2026-02-30') }))).toEqual({
      ok: false,
      errors: [{ itemId: 'R1', code: 'observed_on_invalid' }],
    });
  });

  it('accepts the mail source choice for M1 and rejects an unknown one', () => {
    const ok = parse(input({ M1: field('store_site', '', OWN, '2026-12-08') }));
    expect(ok.ok && ok.set.M1).toEqual({
      status: 'confirmed',
      value: 'store_site',
      evidenceUrl: OWN,
      observedOn: '2026-12-08',
    });
    expect(parse(input({ M1: field('bogus', '', OWN, '2026-12-08') }))).toEqual({
      ok: false,
      errors: [{ itemId: 'M1', code: 'value_invalid' }],
    });
  });

  it('reads counts as whole numbers within the limits', () => {
    const ok = parse(input({ D2: field('', '6', MAPS, '2026-12-08'), C1: field('', '38', MAPS, '2026-12-08') }));
    expect(ok.ok && ok.set.D2).toEqual({ status: 'confirmed', value: 6, evidenceUrl: MAPS, observedOn: '2026-12-08' });
    expect(ok.ok && ok.set.C1.status).toBe('confirmed');
    expect(parse(input({ D2: field('', '6.5', MAPS, '2026-12-08') })).ok).toBe(false);
    expect(parse(input({ D2: field('', '-1', MAPS, '2026-12-08') })).ok).toBe(false);
    expect(parse(input({ D2: field('', '100001', MAPS, '2026-12-08') })).ok).toBe(false);
  });

  it('limits the owner reply count C2 to 0 to 10', () => {
    expect(parse(input({ C2: field('', '10', MAPS, '2026-12-08') })).ok).toBe(true);
    expect(parse(input({ C2: field('', '11', MAPS, '2026-12-08') })).ok).toBe(false);
  });

  it('reads the last Instagram post date D4 and refuses a future date', () => {
    const ok = parse(input({ D4: field('', '2026-11-30', 'https://instagram.com/aoba', '2026-12-08') }));
    expect(ok.ok && ok.set.D4).toEqual({
      status: 'confirmed',
      value: '2026-11-30',
      evidenceUrl: 'https://instagram.com/aoba',
      observedOn: '2026-12-08',
    });
    expect(parse(input({ D4: field('', '2026-12-20', 'https://instagram.com/aoba', '2026-12-08') })).ok).toBe(false);
  });

  it('reads comparison counts C3 as one or more whole numbers (4.3: under 2 stores is judged by C2)', () => {
    const ok = parse(input({ C3: field('', '40, 85, 120', MAPS, '2026-12-08') }));
    expect(ok.ok && ok.set.C3.status === 'confirmed' && ok.set.C3.value).toEqual([40, 85, 120]);
    const single = parse(input({ C3: field('', '40', MAPS, '2026-12-08') }));
    expect(single.ok && single.set.C3.status === 'confirmed' && single.set.C3.value).toEqual([40]);
    expect(parse(input({ C3: field('', '40, ', MAPS, '2026-12-08') })).ok).toBe(false);
    expect(parse(input({ C3: field('', '40, x', MAPS, '2026-12-08') })).ok).toBe(false);
    const tooMany = Array.from({ length: 21 }, () => '1').join(',');
    expect(parse(input({ C3: field('', tooMany, MAPS, '2026-12-08') })).ok).toBe(false);
  });

  it('rejects a C3 comparison value above the count cap or beyond safe integers', () => {
    const just = String(LIMITS.maxCount + 1);
    expect(parse(input({ C3: field('', `40, ${just}`, MAPS, '2026-12-08') })).ok).toBe(false);
    expect(parse(input({ C3: field('', `40, ${'9'.repeat(400)}`, MAPS, '2026-12-08') })).ok).toBe(false);
    expect(parse(input({ C3: field('', `40, ${LIMITS.maxCount}`, MAPS, '2026-12-08') })).ok).toBe(true);
  });

  it('reports every invalid item, not only the first', () => {
    const result = parse(input({ E1: field('yes'), E2: field('no', '', 'https://news.example.jp/', '2026-12-08') }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.map((error) => error.itemId)).toEqual(['E1', 'E2']);
  });
});

describe('observationSetToInput', () => {
  it('round-trips a parsed set back to form input', () => {
    const parsed = parse(
      input({
        E1: field('no', '', OWN, '2026-12-08'),
        C3: field('', '40, 85', MAPS, '2026-12-08'),
        M1: field('unconfirmed'),
      }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const fields = observationSetToInput(parsed.set);
    expect(fields.E1).toEqual({ answer: 'no', value: '', evidenceUrl: OWN, observedOn: '2026-12-08' });
    expect(fields.C3).toEqual({ answer: '', value: '40, 85', evidenceUrl: MAPS, observedOn: '2026-12-08' });
    expect(fields.M1).toEqual({ answer: 'unconfirmed', value: '', evidenceUrl: '', observedOn: '' });
    const again = parseObservationInput(fields, { policy: POLICY, today: TODAY, limits: LIMITS });
    expect(again).toEqual(parsed);
  });

  it('shows an unconfirmed item as unconfirmed', () => {
    const set = {} as Record<string, { status: 'unconfirmed' }>;
    for (const id of OBSERVATION_ITEM_IDS) set[id] = { status: 'unconfirmed' };
    const fields = observationSetToInput(set as unknown as ObservationSet);
    expect(fields.A2).toEqual({ answer: 'unconfirmed', value: '', evidenceUrl: '', observedOn: '' });
  });
});
