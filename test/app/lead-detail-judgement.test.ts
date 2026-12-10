import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import rawRules from '../../config/rules.json';
import en from '../../src/app/i18n/en.json';
import { loadRules, type Rules } from '../../src/core/config';
import { availableNoteOf, evaluateChannels } from '../../src/core/channels';
import { ELIGIBILITY_RULES, eligibilityChecks, type EligibilityInput } from '../../src/core/eligibility';
import { diagnose, type DiagnoseOutcome } from '../../src/core/diagnose';
import type { Observation, ObservationSet, ServiceCatalog, TriStateAnswer } from '../../src/core/types';
import { REP_A, createFixture, detailPath, getAs, type Fixture } from './lead-flow-harness';

// Issue 66 (requirements 4.2, 4.4, 4.6, 6.1, 11.5): the lead detail screen shows the F1 rule checks, the
// reason a primary issue was chosen by service priority, the reason and constraint of each usable channel,
// and the registration date and duplicate lock expiry in the header.

const RULES: Rules = loadRules(rawRules);
const EVIDENCE = 'https://example.com/shop';
const OBSERVED_ON = '2026-12-01';
const TODAY = '2026-12-10';
const STORE = 'aoba-hair.example';

function answer(value: TriStateAnswer): Observation<TriStateAnswer> {
  return { status: 'confirmed', value, evidenceUrl: EVIDENCE, observedOn: OBSERVED_ON };
}

const UNCONFIRMED: Observation<TriStateAnswer> = { status: 'unconfirmed' };

function eligibilityInput(
  overrides: {
    E1?: Observation<TriStateAnswer>;
    E2?: Observation<TriStateAnswer>;
    E3?: Observation<TriStateAnswer>;
  } & Partial<Omit<EligibilityInput, 'observations'>> = {},
): EligibilityInput {
  const { E1, E2, E3, ...rest } = overrides;
  return {
    storeUrl: EVIDENCE,
    stopLedgerUrls: [],
    refusedUrls: [],
    otherRepLock: null,
    lockDays: RULES.duplicateLockDays,
    today: TODAY,
    ...rest,
    observations: {
      E1: E1 ?? answer('no'),
      E2: E2 ?? answer('no'),
      E3: E3 ?? answer('no'),
    },
  };
}

function outcomeOf(checks: ReturnType<typeof eligibilityChecks>, rule: (typeof ELIGIBILITY_RULES)[number]) {
  const check = checks.find((entry) => entry.rule === rule);
  if (check === undefined) throw new Error(`missing rule ${rule}`);
  return check.outcome;
}

describe('F1 rule checks (4.2)', () => {
  it('lists the five rules in the order the rules are applied', () => {
    expect(ELIGIBILITY_RULES).toEqual(['stopLedger', 'refused', 'closedOrSolicitation', 'duplicateLock', 'chain']);
    const checks = eligibilityChecks(eligibilityInput());
    expect(checks.map((check) => check.rule)).toEqual([...ELIGIBILITY_RULES]);
  });

  it('passes every rule for a clean store', () => {
    const checks = eligibilityChecks(eligibilityInput());
    expect(checks.every((check) => check.outcome === 'pass')).toBe(true);
  });

  it('matches the stop ledger when the store is on it', () => {
    const checks = eligibilityChecks(eligibilityInput({ stopLedgerUrls: [EVIDENCE] }));
    expect(outcomeOf(checks, 'stopLedger')).toBe('hit');
    expect(outcomeOf(checks, 'refused')).toBe('pass');
  });

  it('matches a previous decline', () => {
    const checks = eligibilityChecks(eligibilityInput({ refusedUrls: [EVIDENCE] }));
    expect(outcomeOf(checks, 'refused')).toBe('hit');
  });

  it('matches E2 yes or E1 yes on the closed or solicitation rule', () => {
    expect(outcomeOf(eligibilityChecks(eligibilityInput({ E2: answer('yes') })), 'closedOrSolicitation')).toBe('hit');
    expect(outcomeOf(eligibilityChecks(eligibilityInput({ E1: answer('yes') })), 'closedOrSolicitation')).toBe('hit');
  });

  it('is unconfirmed, not passed, when E1 or E2 is unconfirmed and nothing matched', () => {
    const checks = eligibilityChecks(eligibilityInput({ E1: UNCONFIRMED }));
    expect(outcomeOf(checks, 'closedOrSolicitation')).toBe('unconfirmed');
  });

  it('matches the duplicate lock only while it is in force', () => {
    const inForce = eligibilityInput({ otherRepLock: { lockedOn: '2026-12-08' } });
    expect(outcomeOf(eligibilityChecks(inForce), 'duplicateLock')).toBe('hit');
    const expired = eligibilityInput({ otherRepLock: { lockedOn: '2026-11-01' } });
    expect(outcomeOf(eligibilityChecks(expired), 'duplicateLock')).toBe('pass');
  });

  it('matches E3 yes on the chain rule and leaves E3 unconfirmed as unconfirmed', () => {
    expect(outcomeOf(eligibilityChecks(eligibilityInput({ E3: answer('yes') })), 'chain')).toBe('hit');
    expect(outcomeOf(eligibilityChecks(eligibilityInput({ E3: UNCONFIRMED })), 'chain')).toBe('unconfirmed');
  });

  it('reports later rules even after an earlier rule matched', () => {
    const checks = eligibilityChecks(eligibilityInput({ stopLedgerUrls: [EVIDENCE], E3: answer('yes') }));
    expect(outcomeOf(checks, 'stopLedger')).toBe('hit');
    expect(outcomeOf(checks, 'chain')).toBe('hit');
  });
});

describe('primary issue chosen by service priority (4.4)', () => {
  const CATALOG: ServiceCatalog = [
    { id: 'discovery-service', axis: 'discovery', priority: 1, description: 'Discovery' },
    { id: 'selection-service', axis: 'selection', priority: 2, description: 'Selection' },
  ];

  function observations(extra: Partial<ObservationSet>): ObservationSet {
    return {
      E1: answer('no'),
      E2: answer('no'),
      E3: answer('no'),
      M1: UNCONFIRMED,
      M2: UNCONFIRMED,
      M3: UNCONFIRMED,
      D1: answer('yes'),
      D2: answer(20 as never),
      D3: UNCONFIRMED,
      D4: UNCONFIRMED,
      C1: UNCONFIRMED,
      C2: UNCONFIRMED,
      C3: UNCONFIRMED,
      A1: UNCONFIRMED,
      A2: UNCONFIRMED,
      A3: UNCONFIRMED,
      R1: UNCONFIRMED,
      ...extra,
    } as ObservationSet;
  }

  function run(set: ObservationSet): DiagnoseOutcome {
    return diagnose({ observations: set, industry: 'hair_salon', catalog: CATALOG, diagnosedOn: TODAY, rules: RULES });
  }

  it('marks a primary issue decided by service priority when two axes share the severity', () => {
    const c2 = {
      status: 'confirmed',
      value: 1,
      evidenceUrl: EVIDENCE,
      observedOn: OBSERVED_ON,
    } as ObservationSet['C2'];
    const outcome = run(observations({ D3: answer('no'), C2: c2 }));
    if (outcome.status !== 'valid') throw new Error('expected valid');
    expect(outcome.diagnosis.axes.discovery.severity).toBe('medium');
    expect(outcome.diagnosis.axes.selection.severity).toBe('medium');
    expect(outcome.diagnosis.fit).toEqual({ status: 'fit', primaryAxis: 'discovery', decidedByPriority: true });
  });

  it('does not mark a primary issue when one axis is strictly the highest', () => {
    const outcome = run(observations({ D1: answer('no') }));
    if (outcome.status !== 'valid') throw new Error('expected valid');
    expect(outcome.diagnosis.fit).toEqual({ status: 'fit', primaryAxis: 'discovery' });
  });
});

describe('usable channel reasons (4.6)', () => {
  it('names the reason or constraint of every channel', () => {
    expect(availableNoteOf('email')).toBe('own_site_listed');
    expect(availableNoteOf('contact_form')).toBe('own_site_form');
    expect(availableNoteOf('instagram_dm')).toBe('first_message_only');
    expect(availableNoteOf('phone_visit')).toBe('brief_not_message');
  });

  it('keeps DM available only for a first contact, with the first message constraint', () => {
    const evaluation = evaluateChannels({
      eligibility: { status: 'eligible' },
      observations: {
        M1: { status: 'confirmed', value: 'store_site', evidenceUrl: EVIDENCE, observedOn: OBSERVED_ON },
        M2: UNCONFIRMED,
        M3: answer('yes'),
      },
      sender: {
        businessName: 'Sender',
        addressOrSourceUrl: 'https://example.com/c',
        contactUrl: 'https://example.com/o',
      },
      contactedBefore: false,
    });
    expect(evaluation.channels.find((entry) => entry.channel === 'instagram_dm')?.available).toBe(true);
  });
});

describe('lead detail screen (11.5)', () => {
  let fx: Fixture;
  beforeEach(() => {
    fx = createFixture();
  });
  afterEach(() => {
    fx.db.close();
  });

  function seedObservations(leadId: string, items: Record<string, string>): void {
    for (const [item, value] of Object.entries(items)) {
      fx.db
        .prepare(
          'INSERT INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(`${leadId}:${item}`, leadId, item, value, 'https://maps.google.com/?cid=1', '2026-12-08');
    }
  }

  it('shows one check row per F1 rule with its result', async () => {
    const leadId = fx.seedLead({ state: 'Candidate', diagnosed: false });
    fx.db
      .prepare("INSERT INTO opt_outs (workspace_id, store_url, source, created_at) VALUES ('ws-1', ?, 'reply', ?)")
      .run(STORE, '2026-12-10T08:00:00+09:00');
    const html = await (await getAs(fx, detailPath(leadId), REP_A)).text();
    expect(html).toContain(en['leads.detail.checks.heading']);
    for (const label of [
      'leads.detail.check.stopLedger',
      'leads.detail.check.refused',
      'leads.detail.check.closedOrSolicitation',
      'leads.detail.check.duplicateLock',
      'leads.detail.check.chain',
    ] as const) {
      expect(html, label).toContain(en[label]);
    }
    expect(html).toContain(en['leads.detail.checkResult.hit']);
    expect(html).toContain(en['leads.detail.checkResult.pass']);
  });

  it('shows the registration date and the duplicate lock expiry in the header', async () => {
    const leadId = fx.seedLead({ state: 'Contacted' });
    fx.db
      .prepare("UPDATE leads SET recorded_at = '2026-12-07T15:30:00.000Z', lock_until = '2027-01-07' WHERE id = ?")
      .run(leadId);
    const html = await (await getAs(fx, detailPath(leadId), REP_A)).text();
    expect(html).toContain(en['leads.detail.header.registered']);
    expect(html).toContain('2026-12-08');
    expect(html).toContain(en['leads.detail.header.lockUntil']);
    expect(html).toContain('2027-01-07');
  });

  it('explains the DM constraint and the meeting-brief constraint on available channels', async () => {
    const leadId = fx.seedLead({ state: 'Candidate', diagnosed: false });
    seedObservations(leadId, { E1: '"no"', E2: '"no"', E3: '"no"', M3: '"yes"' });
    const html = await (await getAs(fx, detailPath(leadId), REP_A)).text();
    expect(html).toContain(en['leads.detail.channel.note.first_message_only']);
    expect(html).toContain(en['leads.detail.channel.note.brief_not_message']);
  });

  it('says that the service priority decided a tied primary issue', async () => {
    const leadId = fx.seedLead({ state: 'Candidate', diagnosed: false });
    seedObservations(leadId, {
      E1: '"no"',
      E2: '"no"',
      E3: '"no"',
      D1: '"yes"',
      D2: '20',
      D3: '"no"',
      C2: '1',
    });
    const html = await (await getAs(fx, detailPath(leadId), REP_A)).text();
    expect(html).toContain(en['leads.detail.fit.decidedByPriority']);
  });
});
