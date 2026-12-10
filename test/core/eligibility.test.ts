import { describe, expect, it } from 'vitest';
import { checkEligibility, type EligibilityInput } from '../../src/core/eligibility';
import type { Observation, TriStateAnswer } from '../../src/core/types';

// requirements.md 4.2: first matching rule wins, in this order:
// 1 stop ledger, 2 refused, 3 E2 yes, 4 E1 yes, 5 duplicate lock, 6 E3 yes (HQ route),
// 7 any of E1/E2/E3 unconfirmed (on hold), 8 target.

const EVIDENCE = 'https://example.com/shop';

function answer(value: TriStateAnswer): Observation<TriStateAnswer> {
  return { status: 'confirmed', value, evidenceUrl: EVIDENCE, observedOn: '2026-12-01' };
}

const UNCONFIRMED: Observation<TriStateAnswer> = { status: 'unconfirmed' };

function input(overrides: Partial<EligibilityInput> = {}): EligibilityInput {
  return {
    storeUrl: 'example.com/shop',
    stopLedgerUrls: [],
    refusedUrls: [],
    otherRepLock: null,
    lockDays: 30,
    today: '2026-12-10',
    observations: { E1: answer('no'), E2: answer('no'), E3: answer('no') },
    ...overrides,
  };
}

describe('checkEligibility (F1, requirements.md 4.2)', () => {
  it('returns target when E1, E2 and E3 are all confirmed no and nothing else applies', () => {
    expect(checkEligibility(input())).toEqual({ status: 'eligible' });
  });

  describe('rule order', () => {
    it('rule 1: a stop ledger entry wins over every later rule', () => {
      const result = checkEligibility(
        input({
          stopLedgerUrls: ['example.com/shop'],
          refusedUrls: ['example.com/shop'],
          otherRepLock: { lockedOn: '2026-12-01' },
          observations: { E1: answer('yes'), E2: answer('yes'), E3: answer('yes') },
        }),
      );
      expect(result).toEqual({ status: 'excluded', reason: 'stop_requested' });
    });

    it('rule 2: a recorded refusal wins over E2, E1, lock and E3', () => {
      const result = checkEligibility(
        input({
          refusedUrls: ['example.com/shop'],
          otherRepLock: { lockedOn: '2026-12-01' },
          observations: { E1: answer('yes'), E2: answer('yes'), E3: answer('yes') },
        }),
      );
      expect(result).toEqual({ status: 'excluded', reason: 'refused' });
    });

    it('rule 3: E2 yes wins over E1 yes, lock and E3 yes', () => {
      const result = checkEligibility(
        input({
          otherRepLock: { lockedOn: '2026-12-01' },
          observations: { E1: answer('yes'), E2: answer('yes'), E3: answer('yes') },
        }),
      );
      expect(result).toEqual({ status: 'excluded', reason: 'closed_or_long_leave' });
    });

    it('rule 4: E1 yes wins over lock and E3 yes', () => {
      const result = checkEligibility(
        input({
          otherRepLock: { lockedOn: '2026-12-01' },
          observations: { E1: answer('yes'), E2: answer('no'), E3: answer('yes') },
        }),
      );
      expect(result).toEqual({ status: 'excluded', reason: 'solicitation_refused' });
    });

    it('rule 5: an active duplicate lock wins over E3 yes', () => {
      const result = checkEligibility(
        input({
          otherRepLock: { lockedOn: '2026-12-01' },
          observations: { E1: answer('no'), E2: answer('no'), E3: answer('yes') },
        }),
      );
      expect(result).toEqual({ status: 'excluded', reason: 'duplicate' });
    });

    it('rule 6: E3 yes gives HQ route even when E1 is unconfirmed', () => {
      const result = checkEligibility(
        input({ observations: { E1: UNCONFIRMED, E2: answer('no'), E3: answer('yes') } }),
      );
      expect(result).toEqual({ status: 'hq_route' });
    });

    it('rule 3 before rule 7: E2 yes excludes even when E3 is unconfirmed', () => {
      const result = checkEligibility(
        input({ observations: { E1: answer('no'), E2: answer('yes'), E3: UNCONFIRMED } }),
      );
      expect(result).toEqual({ status: 'excluded', reason: 'closed_or_long_leave' });
    });
  });

  describe('boundaries between E1, E2 and E3', () => {
    it('E1 yes with E3 unconfirmed is excluded as solicitation refused, not on hold', () => {
      const result = checkEligibility(
        input({ observations: { E1: answer('yes'), E2: answer('no'), E3: UNCONFIRMED } }),
      );
      expect(result).toEqual({ status: 'excluded', reason: 'solicitation_refused' });
    });

    it('E1 yes with E2 unconfirmed is excluded as solicitation refused, not on hold', () => {
      const result = checkEligibility(
        input({ observations: { E1: answer('yes'), E2: UNCONFIRMED, E3: answer('no') } }),
      );
      expect(result).toEqual({ status: 'excluded', reason: 'solicitation_refused' });
    });

    it('E3 yes with E1 no gives HQ route', () => {
      const result = checkEligibility(
        input({ observations: { E1: answer('no'), E2: answer('no'), E3: answer('yes') } }),
      );
      expect(result).toEqual({ status: 'hq_route' });
    });
  });

  describe('unconfirmed is never read as no (rule 7)', () => {
    it('E1 unconfirmed alone puts the store on hold with E1 listed', () => {
      const result = checkEligibility(
        input({ observations: { E1: UNCONFIRMED, E2: answer('no'), E3: answer('no') } }),
      );
      expect(result).toEqual({ status: 'on_hold', unconfirmedItems: ['E1'] });
    });

    it('lists every unconfirmed eligibility item in E1, E2, E3 order', () => {
      const result = checkEligibility(
        input({ observations: { E1: UNCONFIRMED, E2: UNCONFIRMED, E3: answer('no') } }),
      );
      expect(result).toEqual({ status: 'on_hold', unconfirmedItems: ['E1', 'E2'] });
    });

    it('E3 unconfirmed alone puts the store on hold', () => {
      const result = checkEligibility(
        input({ observations: { E1: answer('no'), E2: answer('no'), E3: UNCONFIRMED } }),
      );
      expect(result).toEqual({ status: 'on_hold', unconfirmedItems: ['E3'] });
    });
  });

  describe('stop ledger and refusal matching', () => {
    it('does not exclude a store whose normalized URL differs from the ledger entry', () => {
      expect(checkEligibility(input({ stopLedgerUrls: ['example.com/other'] }))).toEqual({
        status: 'eligible',
      });
    });

    it('does not exclude a store whose normalized URL differs from the refusal entry', () => {
      expect(checkEligibility(input({ refusedUrls: ['example.com'] }))).toEqual({ status: 'eligible' });
    });
  });

  describe('duplicate lock period', () => {
    it('a lock on day 29 is still active (lockDays 30)', () => {
      const result = checkEligibility(input({ otherRepLock: { lockedOn: '2026-11-11' } }));
      expect(result).toEqual({ status: 'excluded', reason: 'duplicate' });
    });

    it('a lock on day 30 has expired', () => {
      const result = checkEligibility(input({ otherRepLock: { lockedOn: '2026-11-10' } }));
      expect(result).toEqual({ status: 'eligible' });
    });

    it('counts days across a month and year boundary', () => {
      const result = checkEligibility(
        input({ today: '2027-01-02', otherRepLock: { lockedOn: '2026-12-25' }, lockDays: 30 }),
      );
      expect(result).toEqual({ status: 'excluded', reason: 'duplicate' });
    });
  });

  describe('explicit failures', () => {
    it('throws for a date that is not a valid YYYY-MM-DD calendar day', () => {
      expect(() => checkEligibility(input({ today: '2026-02-30' }))).toThrow(RangeError);
    });
  });
});
