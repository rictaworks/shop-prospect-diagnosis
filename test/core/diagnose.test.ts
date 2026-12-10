import { describe, expect, it, vi } from 'vitest';
import rawRules from '../../config/rules.json';
import { loadRules, type Rules } from '../../src/core/config';
import { DiagnoseError, diagnose, type DiagnoseOutcome, type DiagnosisDetail } from '../../src/core/diagnose';
import type {
  Axis,
  Observation,
  ObservationSet,
  ObservationValueMap,
  ServiceCatalog,
  TriStateAnswer,
} from '../../src/core/types';

const RULES: Rules = loadRules(rawRules);
const URL_SHOP = 'https://example.com/shop';
const DIAGNOSED_ON = '2026-12-10';
const UNCONFIRMED: Observation<never> = { status: 'unconfirmed' };

function ok<V>(value: V, observedOn = '2026-12-01'): Observation<V> {
  return { status: 'confirmed', value, evidenceUrl: URL_SHOP, observedOn };
}

/** A set where every confirmed value matches no rule, so every axis is "none". */
function baseline(): ObservationSet {
  return {
    E1: ok<TriStateAnswer>('no'),
    E2: ok<TriStateAnswer>('no'),
    E3: ok<TriStateAnswer>('no'),
    M1: ok<ObservationValueMap['M1']>('store_site'),
    M2: ok<TriStateAnswer>('no'),
    M3: ok<TriStateAnswer>('no'),
    D1: ok<TriStateAnswer>('yes'),
    D2: ok<number>(20),
    D3: ok<TriStateAnswer>('yes'),
    D4: ok<string>('2026-11-20'),
    C1: ok<number>(100),
    C2: ok<number>(8),
    C3: ok<ObservationValueMap['C3']>([80, 90]),
    A1: ok<TriStateAnswer>('yes'),
    A2: ok<TriStateAnswer>('yes'),
    A3: ok<TriStateAnswer>('yes'),
    R1: ok<TriStateAnswer>('yes'),
  } as ObservationSet;
}

function withObs(overrides: Partial<ObservationSet>): ObservationSet {
  return { ...baseline(), ...overrides } as ObservationSet;
}

const CATALOG: ServiceCatalog = [
  { id: 'discovery-service', axis: 'discovery', priority: 1, description: 'Discovery' },
  { id: 'selection-service', axis: 'selection', priority: 2, description: 'Selection' },
  { id: 'action-service', axis: 'action', priority: 3, description: 'Action' },
  { id: 'return-service', axis: 'return', priority: 4, description: 'Return' },
];

function run(
  observations: ObservationSet,
  options: { industry?: 'hair_salon' | 'esthetic_salon' | 'restaurant'; catalog?: ServiceCatalog; diagnosedOn?: string } = {},
): DiagnoseOutcome {
  return diagnose({
    observations,
    industry: options.industry ?? 'hair_salon',
    catalog: options.catalog ?? CATALOG,
    diagnosedOn: options.diagnosedOn ?? DIAGNOSED_ON,
    rules: RULES,
  });
}

function valid(outcome: DiagnoseOutcome): DiagnosisDetail {
  if (outcome.status !== 'valid') throw new Error('expected a valid diagnosis');
  return outcome.diagnosis;
}

function axisOf(observations: ObservationSet, axis: Axis, industry: 'hair_salon' | 'esthetic_salon' | 'restaurant' = 'hair_salon') {
  return valid(run(observations, { industry })).axes[axis];
}

describe('diagnose: baseline', () => {
  it('returns none on every axis when no rule matches', () => {
    const diagnosis = valid(run(baseline()));
    expect(diagnosis.axes.discovery.severity).toBe('none');
    expect(diagnosis.axes.selection.severity).toBe('none');
    expect(diagnosis.axes.action.severity).toBe('none');
    expect(diagnosis.axes.return.severity).toBe('none');
  });

  it('does not read the current time', () => {
    const first = run(baseline());
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
      expect(run(baseline())).toEqual(first);
    } finally {
      vi.useRealTimers();
    }
  });

  it('throws an explicit error when no observation is confirmed', () => {
    const none = Object.fromEntries(Object.keys(baseline()).map((k) => [k, UNCONFIRMED])) as unknown as ObservationSet;
    expect(() => run(none)).toThrow(DiagnoseError);
  });

  it('throws on a malformed diagnosis date', () => {
    expect(() => run(baseline(), { diagnosedOn: '2026-02-30' })).toThrow(DiagnoseError);
  });
});

describe('discovery axis (4.3)', () => {
  it('D1 no is high', () => {
    const axis = axisOf(withObs({ D1: ok<TriStateAnswer>('no') }), 'discovery');
    expect(axis.severity).toBe('high');
    expect(axis.evidence).toEqual(['D1']);
    expect(axis.evidenceRefs).toEqual([
      { itemId: 'D1', value: 'no', evidenceUrl: URL_SHOP, observedOn: '2026-12-01' },
    ]);
  });

  it('D3 no is medium', () => {
    expect(axisOf(withObs({ D3: ok<TriStateAnswer>('no') }), 'discovery').severity).toBe('medium');
  });

  it('D2 below 10 is medium and exactly 10 is not', () => {
    expect(axisOf(withObs({ D2: ok<number>(9) }), 'discovery').severity).toBe('medium');
    expect(axisOf(withObs({ D2: ok<number>(10) }), 'discovery').severity).toBe('none');
  });

  it('D4 exactly 90 days before the observation is medium and 89 days is not', () => {
    // 2026-09-02 is 90 days before 2026-12-01.
    const stale = withObs({ D4: ok<string>('2026-09-02', '2026-12-01') });
    expect(axisOf(stale, 'discovery').severity).toBe('medium');
    const recent = withObs({ D4: ok<string>('2026-09-03', '2026-12-01') });
    expect(axisOf(recent, 'discovery').severity).toBe('none');
  });

  it('takes the highest severity of all matched rules and cites each of them', () => {
    const axis = axisOf(withObs({ D1: ok<TriStateAnswer>('no'), D2: ok<number>(5) }), 'discovery');
    expect(axis.severity).toBe('high');
    expect(axis.evidence).toEqual(['D1', 'D2']);
    expect(axis.evidenceRefs.map((r) => [r.itemId, r.value, r.observedOn])).toEqual([
      ['D1', 'no', '2026-12-01'],
      ['D2', '5', '2026-12-01'],
    ]);
  });

  it('is cannot_assess when fewer than two of D1 to D3 are confirmed', () => {
    const axis = axisOf(withObs({ D1: UNCONFIRMED, D2: UNCONFIRMED }), 'discovery');
    expect(axis.severity).toBe('cannot_assess');
    expect(axis.evidence).toEqual([]);
  });

  it('is assessed when D1 is unconfirmed but D2 and D3 are confirmed', () => {
    expect(axisOf(withObs({ D1: UNCONFIRMED }), 'discovery').severity).toBe('none');
  });

  it('never treats unconfirmed D2, D3 or D4 as a negative finding', () => {
    expect(axisOf(withObs({ D2: UNCONFIRMED }), 'discovery').severity).toBe('none');
    expect(axisOf(withObs({ D3: UNCONFIRMED }), 'discovery').severity).toBe('none');
    expect(axisOf(withObs({ D4: UNCONFIRMED }), 'discovery').severity).toBe('none');
  });
});

describe('selection axis (4.3)', () => {
  const equalComparison = (c1: number) =>
    withObs({ C1: ok<number>(c1), C3: ok<ObservationValueMap['C3']>([100, 100]) });

  it('C1 exactly 50% of the median is medium, below 50% is high', () => {
    expect(axisOf(equalComparison(50), 'selection').severity).toBe('medium');
    expect(axisOf(equalComparison(49), 'selection').severity).toBe('high');
  });

  it('C1 exactly 80% of the median is none, below 80% is medium', () => {
    expect(axisOf(equalComparison(80), 'selection').severity).toBe('none');
    expect(axisOf(equalComparison(79), 'selection').severity).toBe('medium');
  });

  it('uses the mean of the two middle values for an even count', () => {
    // Median of [10, 20, 30, 40] is 25: 50% is 12.5 and 80% is 20.
    const even = (c1: number) => withObs({ C1: ok<number>(c1), C3: ok<ObservationValueMap['C3']>([10, 20, 30, 40]) });
    expect(axisOf(even(12), 'selection').severity).toBe('high');
    expect(axisOf(even(13), 'selection').severity).toBe('medium');
    expect(axisOf(even(20), 'selection').severity).toBe('none');
    expect(axisOf(even(19), 'selection').severity).toBe('medium');
  });

  it('C2 of 2 or fewer owner replies is medium and 3 is not', () => {
    expect(axisOf(withObs({ C2: ok<ObservationValueMap['C2']>(2) }), 'selection').severity).toBe('medium');
    expect(axisOf(withObs({ C2: ok<ObservationValueMap['C2']>(3) }), 'selection').severity).toBe('none');
  });

  it('judges by C2 alone when the comparison stores are all zero', () => {
    const axis = axisOf(withObs({ C1: ok<number>(1), C2: ok<ObservationValueMap['C2']>(3), C3: ok<ObservationValueMap['C3']>([0, 0]) }), 'selection');
    expect(axis.severity).toBe('none');
    expect(axis.evidence).toEqual([]);
  });

  it('judges by C2 alone when fewer than two comparison counts exist', () => {
    const single = [5] as unknown as ObservationValueMap['C3'];
    const axis = axisOf(withObs({ C1: ok<number>(1), C2: ok<ObservationValueMap['C2']>(2), C3: ok<ObservationValueMap['C3']>(single) }), 'selection');
    expect(axis.severity).toBe('medium');
    expect(axis.evidence).toEqual(['C2']);
  });

  it('judges by C2 alone when C3 is unconfirmed (4.3: C3 under 2 stores uses C2 only)', () => {
    const axis = axisOf(withObs({ C1: UNCONFIRMED, C2: ok<ObservationValueMap['C2']>(2), C3: UNCONFIRMED }), 'selection');
    expect(axis.severity).toBe('medium');
    expect(axis.evidence).toEqual(['C2']);
  });

  it('ignores C1 when C3 is unconfirmed and C2 alone decides the axis', () => {
    const axis = axisOf(withObs({ C1: ok<number>(1), C2: ok<ObservationValueMap['C2']>(8), C3: UNCONFIRMED }), 'selection');
    expect(axis.severity).toBe('none');
    expect(axis.evidence).toEqual([]);
  });

  it('is cannot_assess when C3 and C2 are both unconfirmed, whatever C1 is', () => {
    expect(axisOf(withObs({ C3: UNCONFIRMED, C2: UNCONFIRMED }), 'selection').severity).toBe('cannot_assess');
    expect(axisOf(withObs({ C1: ok<number>(1), C2: UNCONFIRMED, C3: UNCONFIRMED }), 'selection').severity).toBe('cannot_assess');
  });

  it('is cannot_assess when C1 is unconfirmed and the comparison is possible', () => {
    expect(axisOf(withObs({ C1: UNCONFIRMED }), 'selection').severity).toBe('cannot_assess');
  });

  it('is cannot_assess when C2 is unconfirmed and the comparison is not possible', () => {
    const axis = axisOf(withObs({ C2: UNCONFIRMED, C3: ok<ObservationValueMap['C3']>([0, 0]) }), 'selection');
    expect(axis.severity).toBe('cannot_assess');
  });

  it('never treats unconfirmed C2 as a negative finding when the comparison is possible', () => {
    const axis = axisOf(withObs({ C2: UNCONFIRMED, C1: ok<number>(100) }), 'selection');
    expect(axis.severity).toBe('none');
  });
});

describe('action axis (4.3)', () => {
  it('A1 no is high for hair and esthetic salons and medium for restaurants', () => {
    const noBooking = withObs({ A1: ok<TriStateAnswer>('no') });
    expect(axisOf(noBooking, 'action', 'hair_salon').severity).toBe('high');
    expect(axisOf(noBooking, 'action', 'esthetic_salon').severity).toBe('high');
    expect(axisOf(noBooking, 'action', 'restaurant').severity).toBe('medium');
  });

  it('A2 yes with A3 no is medium', () => {
    const axis = axisOf(withObs({ A1: ok<TriStateAnswer>('yes'), A2: ok<TriStateAnswer>('yes'), A3: ok<TriStateAnswer>('no') }), 'action');
    expect(axis.severity).toBe('medium');
    expect(axis.evidence).toEqual(['A2', 'A3']);
  });

  it('A2 yes with A3 yes is none', () => {
    expect(axisOf(withObs({ A2: ok<TriStateAnswer>('yes'), A3: ok<TriStateAnswer>('yes') }), 'action').severity).toBe('none');
  });

  it('takes the highest severity when A1 no and A2/A3 both match', () => {
    const axis = axisOf(withObs({ A1: ok<TriStateAnswer>('no'), A2: ok<TriStateAnswer>('yes'), A3: ok<TriStateAnswer>('no') }), 'action', 'restaurant');
    expect(axis.severity).toBe('medium');
    expect(axis.evidence).toEqual(['A1', 'A2', 'A3']);
  });

  it('is cannot_assess when A1 is unconfirmed, even if A2 and A3 match', () => {
    const axis = axisOf(withObs({ A1: UNCONFIRMED, A2: ok<TriStateAnswer>('yes'), A3: ok<TriStateAnswer>('no') }), 'action');
    expect(axis.severity).toBe('cannot_assess');
  });

  it('never treats unconfirmed A2 or A3 as a negative finding', () => {
    expect(axisOf(withObs({ A2: UNCONFIRMED }), 'action').severity).toBe('none');
    expect(axisOf(withObs({ A2: ok<TriStateAnswer>('yes'), A3: UNCONFIRMED }), 'action').severity).toBe('none');
  });
});

describe('return axis (4.3)', () => {
  it('R1 no is medium, R1 yes is none, R1 unconfirmed is cannot_assess', () => {
    expect(axisOf(withObs({ R1: ok<TriStateAnswer>('no') }), 'return').severity).toBe('medium');
    expect(axisOf(withObs({ R1: ok<TriStateAnswer>('yes') }), 'return').severity).toBe('none');
    expect(axisOf(withObs({ R1: UNCONFIRMED }), 'return').severity).toBe('cannot_assess');
  });
});

describe('main issue and service fit (4.4)', () => {
  it('selects a medium or higher serviceable axis as fit', () => {
    const diagnosis = valid(run(withObs({ D1: ok<TriStateAnswer>('no') })));
    expect(diagnosis.fit).toEqual({ status: 'fit', primaryAxis: 'discovery' });
  });

  it('ignores a high severity on an axis the service cannot solve', () => {
    const onlyAction: ServiceCatalog = [{ id: 'action-only', axis: 'action', priority: 1, description: 'Action' }];
    const diagnosis = valid(run(withObs({ D1: ok<TriStateAnswer>('no') }), { catalog: onlyAction }));
    expect(diagnosis.axes.discovery.severity).toBe('high');
    expect(diagnosis.fit).toEqual({ status: 'not_fit', reason: 'minor_issue', primaryAxis: 'action' });
  });

  it('breaks a severity tie by the service priority', () => {
    const catalog: ServiceCatalog = [
      { id: 'selection-first', axis: 'selection', priority: 1, description: 'Selection' },
      { id: 'discovery-second', axis: 'discovery', priority: 2, description: 'Discovery' },
    ];
    const diagnosis = valid(run(withObs({ D3: ok<TriStateAnswer>('no'), C2: ok<ObservationValueMap['C2']>(1) }), { catalog }));
    expect(diagnosis.axes.discovery.severity).toBe('medium');
    expect(diagnosis.axes.selection.severity).toBe('medium');
    expect(diagnosis.fit).toEqual({ status: 'fit', primaryAxis: 'selection', decidedByPriority: true });
  });

  it('reports a minor issue when the main issue is low', () => {
    // All axes none: the best candidate is none, which is at most low.
    expect(valid(run(baseline())).fit).toEqual({
      status: 'not_fit',
      reason: 'minor_issue',
      primaryAxis: 'discovery',
      decidedByPriority: true,
    });
  });

  it('reports no candidate when every serviceable axis is cannot_assess', () => {
    const onlyReturn: ServiceCatalog = [{ id: 'return-only', axis: 'return', priority: 1, description: 'Return' }];
    const diagnosis = valid(run(withObs({ R1: UNCONFIRMED }), { catalog: onlyReturn }));
    expect(diagnosis.fit).toEqual({ status: 'not_fit', reason: 'no_candidate' });
  });

  it('does not treat an unconfirmed axis as a medium finding for the fit', () => {
    const onlyDiscovery: ServiceCatalog = [{ id: 'discovery-only', axis: 'discovery', priority: 1, description: 'Discovery' }];
    const diagnosis = valid(run(withObs({ D1: UNCONFIRMED, D2: UNCONFIRMED }), { catalog: onlyDiscovery }));
    expect(diagnosis.fit).toEqual({ status: 'not_fit', reason: 'no_candidate' });
  });
});

describe('validity period (4.5)', () => {
  it('is valid through the 30th day after the oldest observation', () => {
    const diagnosis = valid(run(baseline(), { diagnosedOn: '2026-12-31' }));
    expect(diagnosis.validUntil).toBe('2026-12-31');
  });

  it('returns expired on the day after the validity period', () => {
    const outcome = run(baseline(), { diagnosedOn: '2027-01-01' });
    expect(outcome).toEqual({ status: 'expired', diagnosedOn: '2027-01-01', validUntil: '2026-12-31' });
  });

  it('counts from the oldest confirmed observation among all items', () => {
    const older = withObs({ E1: ok<TriStateAnswer>('no', '2026-11-01') });
    expect(valid(run(older, { diagnosedOn: '2026-12-01' })).validUntil).toBe('2026-12-01');
    expect(run(older, { diagnosedOn: '2026-12-02' }).status).toBe('expired');
  });
});
