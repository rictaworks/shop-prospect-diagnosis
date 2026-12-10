import { describe, expect, it } from 'vitest';
import { buildMeetingBrief, MeetingBriefError, splitSecondaryAxes } from '../../src/core/meeting-brief';
import type { AxisAssessment, Diagnosis, ObservationSet, ServiceCatalog } from '../../src/core/types';

const unconfirmed = { status: 'unconfirmed' } as const;
const confirmed = <V>(value: V, evidenceUrl: string, observedOn: string) =>
  ({ status: 'confirmed', value, evidenceUrl, observedOn }) as const;

function observations(overrides: Partial<ObservationSet> = {}): ObservationSet {
  const base: ObservationSet = {
    E1: confirmed('no', 'https://store.example/', '2026-12-01'),
    E2: confirmed('no', 'https://store.example/', '2026-12-01'),
    E3: confirmed('no', 'https://store.example/', '2026-12-01'),
    M1: confirmed('store_site', 'https://store.example/', '2026-12-01'),
    M2: confirmed('yes', 'https://store.example/', '2026-12-01'),
    M3: confirmed('no', 'https://store.example/', '2026-12-01'),
    D1: confirmed('no', 'https://maps.example/store', '2026-12-02'),
    D2: confirmed(4, 'https://maps.example/store', '2026-12-02'),
    D3: confirmed('yes', 'https://maps.example/store', '2026-12-02'),
    D4: confirmed('2026-11-01', 'https://instagram.example/store', '2026-12-02'),
    C1: confirmed(20, 'https://maps.example/store', '2026-12-02'),
    C2: confirmed(1, 'https://maps.example/store', '2026-12-02'),
    C3: confirmed([40, 60], 'https://maps.example/store', '2026-12-02'),
    A1: confirmed('no', 'https://store.example/', '2026-12-01'),
    A2: confirmed('yes', 'https://store.example/', '2026-12-01'),
    A3: confirmed('yes', 'https://store.example/', '2026-12-01'),
    R1: confirmed('yes', 'https://store.example/', '2026-12-01'),
  };
  return { ...base, ...overrides };
}

function assessment(axis: AxisAssessment['axis'], severity: AxisAssessment['severity'], evidence: AxisAssessment['evidence'] = []): AxisAssessment {
  return { axis, severity, evidence };
}

function diagnosis(overrides: Partial<Diagnosis> = {}): Diagnosis {
  return {
    industry: 'hair_salon',
    diagnosedOn: '2026-12-02',
    validUntil: '2027-01-01',
    axes: {
      discovery: assessment('discovery', 'high', ['D1']),
      selection: assessment('selection', 'medium', ['C1']),
      action: assessment('action', 'high', ['A1']),
      return: assessment('return', 'none', ['R1']),
    },
    fit: { status: 'fit', primaryAxis: 'discovery' },
    ...overrides,
  };
}

function errorCode(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return error instanceof MeetingBriefError ? error.code : undefined;
  }
  return undefined;
}

const services: ServiceCatalog = [
  { id: 'listing', axis: 'discovery', priority: 1, description: 'Listing care' },
  { id: 'reviews', axis: 'selection', priority: 2, description: 'Review care' },
];

describe('buildMeetingBrief (F8)', () => {
  it('returns industry, municipality, primary axis and severity', () => {
    const brief = buildMeetingBrief({
      diagnosis: diagnosis(),
      services,
      observations: observations(),
      municipality: 'Shibuya',
    });
    expect(brief.industry).toBe('hair_salon');
    expect(brief.municipality).toBe('Shibuya');
    expect(brief.primaryAxis).toBe('discovery');
    expect(brief.primarySeverity).toBe('high');
  });

  it('attaches value, evidence URL and observed date for each primary evidence item', () => {
    const brief = buildMeetingBrief({
      diagnosis: diagnosis(),
      services,
      observations: observations(),
      municipality: 'Shibuya',
    });
    expect(brief.primaryEvidence).toEqual([
      {
        itemId: 'D1',
        value: 'no',
        evidenceUrl: 'https://maps.example/store',
        observedOn: '2026-12-02',
      },
    ]);
  });

  it('throws evidence_unconfirmed when a primary evidence item is not confirmed', () => {
    const attempt = () =>
      buildMeetingBrief({
        diagnosis: diagnosis(),
        services,
        observations: observations({ D1: unconfirmed }),
        municipality: 'Shibuya',
      });
    expect(attempt).toThrow(MeetingBriefError);
    expect(errorCode(attempt)).toBe('evidence_unconfirmed');
  });

  it('throws no_primary_axis when there is no candidate axis', () => {
    const attempt = () =>
      buildMeetingBrief({
        diagnosis: diagnosis({ fit: { status: 'not_fit', reason: 'no_candidate' } }),
        services,
        observations: observations(),
        municipality: 'Shibuya',
      });
    expect(errorCode(attempt)).toBe('no_primary_axis');
  });

  it('lists non-primary axes of medium or higher severity with serviceability', () => {
    const brief = buildMeetingBrief({
      diagnosis: diagnosis(),
      services,
      observations: observations(),
      municipality: 'Shibuya',
    });
    expect(brief.secondaryAxes).toEqual([
      { axis: 'selection', severity: 'medium', serviceable: true },
      { axis: 'action', severity: 'high', serviceable: false },
    ]);
  });

  it('splits the other medium-or-higher axes into serviceable and not serviceable groups (8)', () => {
    const brief = buildMeetingBrief({
      diagnosis: diagnosis(),
      services,
      observations: observations(),
      municipality: 'Shibuya',
    });
    const groups = splitSecondaryAxes(brief.secondaryAxes);
    expect(groups.serviceable).toEqual([{ axis: 'selection', severity: 'medium', serviceable: true }]);
    expect(groups.notServiceable).toEqual([{ axis: 'action', severity: 'high', serviceable: false }]);
  });

  it('keeps every axis in exactly one group and the order inside each group', () => {
    const axes = [
      { axis: 'action' as const, severity: 'high' as const, serviceable: false },
      { axis: 'selection' as const, severity: 'medium' as const, serviceable: true },
      { axis: 'return' as const, severity: 'high' as const, serviceable: false },
      { axis: 'discovery' as const, severity: 'high' as const, serviceable: true },
    ];
    const groups = splitSecondaryAxes(axes);
    expect(groups.serviceable.map((a) => a.axis)).toEqual(['selection', 'discovery']);
    expect(groups.notServiceable.map((a) => a.axis)).toEqual(['action', 'return']);
    expect(groups.serviceable.length + groups.notServiceable.length).toBe(axes.length);
  });

  it('gives two empty groups when there are no other axes', () => {
    expect(splitSecondaryAxes([])).toEqual({ serviceable: [], notServiceable: [] });
  });

  it('omits low, none and cannot_assess axes from secondary axes', () => {
    const brief = buildMeetingBrief({
      diagnosis: diagnosis({
        axes: {
          discovery: assessment('discovery', 'high', ['D1']),
          selection: assessment('selection', 'low', ['C1']),
          action: assessment('action', 'cannot_assess'),
          return: assessment('return', 'none', ['R1']),
        },
      }),
      services,
      observations: observations(),
      municipality: 'Shibuya',
    });
    expect(brief.secondaryAxes).toEqual([]);
  });

  it('returns the four fixed meeting check items in order', () => {
    const brief = buildMeetingBrief({
      diagnosis: diagnosis(),
      services,
      observations: observations(),
      municipality: 'Shibuya',
    });
    expect(brief.checkItems).toEqual([
      'observations_match_current_state',
      'owner_sees_issue',
      'current_channels_and_budget',
      'decision_maker',
    ]);
  });

  it('exposes only the defined brief fields (no free-text record fields)', () => {
    const brief = buildMeetingBrief({
      diagnosis: diagnosis(),
      services,
      observations: observations(),
      municipality: 'Shibuya',
    });
    expect(Object.keys(brief).sort()).toEqual(
      ['checkItems', 'industry', 'municipality', 'primaryAxis', 'primaryEvidence', 'primarySeverity', 'secondaryAxes'],
    );
  });
});
