import { describe, expect, it } from 'vitest';
import { applyServiceFitChange, evaluateLead, type LeadEvaluationInput } from '../../src/core/lead-evaluation';
import { diagnose } from '../../src/core/diagnose';
import { loadRules } from '../../src/core/config';
import rawRules from '../../config/rules.json';
import { OBSERVATION_ITEM_IDS, type Lead, type ObservationSet, type ServiceCatalog } from '../../src/core/types';

// Requirements 4.2 (F1), 4.3 to 4.5 (F2), 6.1 to 6.2 (state transitions). Pure function tests.
const RULES = loadRules(rawRules);
const NOW = '2026-12-10T09:00:00+09:00';
const TODAY = '2026-12-10';
const URL_OWN = 'aoba-hair.example';
const EVIDENCE = 'https://aoba-hair.example/';
const CATALOG: ServiceCatalog = [
  { id: 'svc-d', axis: 'discovery', priority: 1, description: 'Discovery service' },
  { id: 'svc-s', axis: 'selection', priority: 2, description: 'Selection service' },
  { id: 'svc-a', axis: 'action', priority: 3, description: 'Action service' },
  { id: 'svc-r', axis: 'return', priority: 4, description: 'Return service' },
];

function unconfirmedSet(): Record<string, unknown> {
  const set: Record<string, unknown> = {};
  for (const id of OBSERVATION_ITEM_IDS) set[id] = { status: 'unconfirmed' };
  return set;
}

function confirmed(value: unknown, observedOn = '2026-12-08') {
  return { status: 'confirmed', value, evidenceUrl: EVIDENCE, observedOn };
}

/** Eligible store with E1 to E3 = no and the discovery items confirmed as not fit. */
function observations(overrides: Record<string, unknown> = {}): ObservationSet {
  const set = unconfirmedSet();
  Object.assign(set, {
    E1: confirmed('no'),
    E2: confirmed('no'),
    E3: confirmed('no'),
    D1: confirmed('yes'),
    D2: confirmed(20),
    D3: confirmed('no'),
    C1: confirmed(90),
    C2: confirmed(5),
    C3: confirmed([80, 100]),
    A1: confirmed('yes'),
    A2: confirmed('yes'),
    A3: confirmed('yes'),
    R1: confirmed('yes'),
    M1: confirmed('store_site'),
    M2: confirmed('yes'),
    M3: confirmed('no'),
    D4: confirmed('2026-12-01'),
    ...overrides,
  });
  return set as unknown as ObservationSet;
}

function lead(state: Lead['state'], extra: Partial<Lead> = {}): Lead {
  return {
    id: 'lead-1',
    workspaceId: 'ws-1',
    storeUrl: URL_OWN,
    repId: 'rep-a',
    state,
    lockUntil: '2027-01-08',
    nextDueOn: null,
    dormantCount: 0,
    ...extra,
  };
}

function input(overrides: Partial<LeadEvaluationInput> = {}): LeadEvaluationInput {
  return {
    lead: lead('Candidate'),
    observations: observations(),
    industry: 'hair_salon',
    catalog: CATALOG,
    storeLeads: [lead('Candidate')],
    stopped: false,
    today: TODAY,
    now: NOW,
    rules: RULES,
    ...overrides,
  };
}

describe('evaluateLead: F1 eligibility and state (requirements 4.2, 6.1)', () => {
  it('an eligible store stays Candidate and is diagnosed', () => {
    const result = evaluateLead(input());
    expect(result.eligibility).toEqual({ status: 'eligible' });
    expect(result.lead.state).toBe('Candidate');
    expect(result.diagnosis?.status).toBe('valid');
  });

  it('an unconfirmed E item puts the lead On hold and skips diagnosis', () => {
    const result = evaluateLead(input({ observations: observations({ E2: { status: 'unconfirmed' } }) }));
    expect(result.eligibility).toEqual({ status: 'on_hold', unconfirmedItems: ['E2'] });
    expect(result.lead.state).toBe('OnHold');
    expect(result.diagnosis).toBeNull();
  });

  it('a store on the stop ledger is Excluded (stop_requested)', () => {
    const result = evaluateLead(input({ stopped: true }));
    expect(result.eligibility).toEqual({ status: 'excluded', reason: 'stop_requested' });
    expect(result.lead.state).toBe('Excluded');
  });

  it('a store with a confirmed decline is Excluded (refused)', () => {
    const result = evaluateLead(
      input({ storeLeads: [lead('Candidate'), lead('Declined', { id: 'lead-0', repId: 'rep-b' })] }),
    );
    expect(result.eligibility).toEqual({ status: 'excluded', reason: 'refused' });
    expect(result.lead.state).toBe('Excluded');
  });

  it('E2 yes is Excluded (closed or long leave), E1 yes is Excluded (solicitation refused)', () => {
    expect(evaluateLead(input({ observations: observations({ E2: confirmed('yes') }) })).eligibility).toEqual({
      status: 'excluded',
      reason: 'closed_or_long_leave',
    });
    expect(evaluateLead(input({ observations: observations({ E1: confirmed('yes') }) })).eligibility).toEqual({
      status: 'excluded',
      reason: 'solicitation_refused',
    });
  });

  it('another rep holding an active lock on the store excludes the lead (duplicate)', () => {
    const other = lead('Candidate', { id: 'lead-2', repId: 'rep-b', lockUntil: '2027-01-08' });
    const result = evaluateLead(input({ storeLeads: [lead('Candidate'), other] }));
    expect(result.eligibility).toEqual({ status: 'excluded', reason: 'duplicate' });
    expect(result.lead.state).toBe('Excluded');
  });

  it('another rep with an expired lock does not exclude the lead', () => {
    const other = lead('Candidate', { id: 'lead-2', repId: 'rep-b', lockUntil: '2026-12-09' });
    expect(evaluateLead(input({ storeLeads: [lead('Candidate'), other] })).eligibility).toEqual({ status: 'eligible' });
  });

  it('E3 yes is an HQ route', () => {
    const result = evaluateLead(input({ observations: observations({ E3: confirmed('yes') }) }));
    expect(result.eligibility).toEqual({ status: 'hq_route' });
    expect(result.lead.state).toBe('HQRoute');
  });

  it('an OnHold lead returns to Candidate when its observations are complete', () => {
    const result = evaluateLead(input({ lead: lead('OnHold'), observations: observations() }));
    expect(result.eligibility).toEqual({ status: 'eligible' });
    expect(result.lead.state).toBe('Candidate');
    expect(result.diagnosis?.status).toBe('valid');
  });

  it('an OnHold lead that becomes excluded goes to Excluded through Candidate', () => {
    const result = evaluateLead(input({ lead: lead('OnHold'), observations: observations({ E1: confirmed('yes') }) }));
    expect(result.lead.state).toBe('Excluded');
  });

  it('a lead in a state after Candidate keeps its state and is not transitioned', () => {
    const result = evaluateLead(input({ lead: lead('Ready') }));
    expect(result.lead.state).toBe('Ready');
    expect(result.diagnosis?.status).toBe('valid');
  });
});

describe('evaluateLead: F2 diagnosis (requirements 4.3 to 4.5, 6.1)', () => {
  it('a main issue below medium severity moves the lead to NotFit', () => {
    // With D3 = yes every axis is "none", so the best candidate is below medium (4.4 rule 4).
    const result = evaluateLead(input({ observations: observations({ D3: confirmed('yes') }) }));
    if (result.diagnosis?.status !== 'valid') throw new Error('expected a valid diagnosis');
    expect(result.diagnosis.diagnosis.fit).toEqual({
      status: 'not_fit',
      reason: 'minor_issue',
      primaryAxis: 'discovery',
      decidedByPriority: true,
    });
    expect(result.lead.state).toBe('NotFit');
  });

  it('a NotFit lead is diagnosed again when its observations change, and can become Candidate', () => {
    const result = evaluateLead(
      input({
        lead: lead('NotFit'),
        observations: observations({ D1: confirmed('no') }),
      }),
    );
    expect(result.lead.state).toBe('Candidate');
  });

  it('a fit diagnosis leaves Candidate in place (Ready needs a validated draft)', () => {
    const result = evaluateLead(input({ observations: observations({ D1: confirmed('no') }) }));
    if (result.diagnosis?.status !== 'valid') throw new Error('expected a valid diagnosis');
    expect(result.diagnosis.diagnosis.fit).toEqual({ status: 'fit', primaryAxis: 'discovery' });
    expect(result.lead.state).toBe('Candidate');
  });

  it('a diagnosis older than the validity period is expired and is not used', () => {
    const result = evaluateLead(
      input({
        today: '2027-01-15',
        observations: observations({ D1: confirmed('no', '2026-12-01') }),
      }),
    );
    expect(result.diagnosis).toEqual({ status: 'expired', diagnosedOn: '2027-01-15', validUntil: '2026-12-31' });
  });
});

describe('applyServiceFitChange: a service definition change re-judges NotFit and Candidate (requirements 4.5, 6.1)', () => {
  // Diagnoses the observations against a catalog the way the service definition save does.
  function judged(overrides: Record<string, unknown>, catalog: ServiceCatalog = CATALOG) {
    return diagnose({
      observations: observations(overrides),
      industry: 'hair_salon',
      catalog,
      diagnosedOn: TODAY,
      rules: RULES,
    });
  }

  it('a NotFit lead that is fit under the new definition returns to Candidate', () => {
    const next = applyServiceFitChange({
      lead: lead('NotFit'),
      diagnosis: judged({ D1: confirmed('no') }),
      now: NOW,
      rules: RULES,
    });
    expect(next.state).toBe('Candidate');
  });

  it('a NotFit lead that is still not fit stays NotFit (it is diagnosed again)', () => {
    const next = applyServiceFitChange({
      lead: lead('NotFit'),
      diagnosis: judged({ D3: confirmed('yes') }),
      now: NOW,
      rules: RULES,
    });
    expect(next.state).toBe('NotFit');
  });

  it('a Candidate that becomes not fit under the new definition moves to NotFit', () => {
    const next = applyServiceFitChange({
      lead: lead('Candidate'),
      diagnosis: judged({ D3: confirmed('yes') }),
      now: NOW,
      rules: RULES,
    });
    expect(next.state).toBe('NotFit');
  });

  it('a Candidate that stays fit keeps its state', () => {
    const next = applyServiceFitChange({
      lead: lead('Candidate'),
      diagnosis: judged({ D1: confirmed('no') }),
      now: NOW,
      rules: RULES,
    });
    expect(next.state).toBe('Candidate');
  });

  it('a NotFit lead stays NotFit when no axis of the new catalog can be a main issue (not_fit_unresolvable)', () => {
    const diagnosis = judged({ D1: confirmed('no') }, []);
    if (diagnosis.status !== 'valid') throw new Error('expected a valid diagnosis');
    expect(diagnosis.diagnosis.fit).toEqual({ status: 'not_fit', reason: 'no_candidate' });
    const next = applyServiceFitChange({ lead: lead('NotFit'), diagnosis, now: NOW, rules: RULES });
    expect(next.state).toBe('NotFit');
  });

  it('an expired diagnosis changes nothing: the lead keeps its state', () => {
    const expired = diagnose({
      observations: observations({ D1: confirmed('no', '2026-12-01') }),
      industry: 'hair_salon',
      catalog: CATALOG,
      diagnosedOn: '2027-01-15',
      rules: RULES,
    });
    expect(expired.status).toBe('expired');
    expect(applyServiceFitChange({ lead: lead('NotFit'), diagnosis: expired, now: NOW, rules: RULES }).state).toBe(
      'NotFit',
    );
    expect(applyServiceFitChange({ lead: lead('Candidate'), diagnosis: expired, now: NOW, rules: RULES }).state).toBe(
      'Candidate',
    );
  });

  it('a lead in any other state is not changed by a service definition change', () => {
    for (const state of ['Ready', 'Contacted', 'OnHold', 'Excluded', 'Stopped'] as const) {
      const next = applyServiceFitChange({
        lead: lead(state),
        diagnosis: judged({ D3: confirmed('yes') }),
        now: NOW,
        rules: RULES,
      });
      expect(next.state).toBe(state);
    }
  });

  it('does not mutate the input lead', () => {
    const before = lead('NotFit');
    applyServiceFitChange({ lead: before, diagnosis: judged({ D1: confirmed('no') }), now: NOW, rules: RULES });
    expect(before.state).toBe('NotFit');
  });
});
