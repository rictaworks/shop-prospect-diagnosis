// One save-and-judge step for a lead (requirements.md 4.2 to 4.5, 6.1 and 6.2). Pure: the caller reads
// the store, its leads and the stop ledger, and passes the clock in. Nothing here writes or fetches.
import type { Rules } from './config';
import { checkEligibility, eligibilityChecks, type EligibilityInput, type RuleCheck } from './eligibility';
import { diagnose, type DiagnoseOutcome } from './diagnose';
import { isDuplicateLockActive, transitionLead } from './lead-state';
import type { CalendarDate, EligibilityResult, Industry, Instant, Lead, ObservationSet, ServiceCatalog } from './types';

export interface LeadEvaluationInput {
  readonly lead: Lead;
  readonly observations: ObservationSet;
  readonly industry: Industry;
  readonly catalog: ServiceCatalog;
  /** Every lead of the same store in the same workspace, including this one. */
  readonly storeLeads: readonly Lead[];
  /** True when the workspace stop ledger holds this store (6.3). */
  readonly stopped: boolean;
  /** Today in Asia/Tokyo: the diagnosis base date and the lock check day. */
  readonly today: CalendarDate;
  /** Current instant with JST offset, for the transition context. */
  readonly now: Instant;
  readonly rules: Rules;
}

export interface LeadEvaluation {
  /** The lead after the transitions this evaluation triggers. Not persisted by this function. */
  readonly lead: Lead;
  readonly eligibility: EligibilityResult;
  /** Each F1 rule judged on its own, for the rule checklist on the lead detail screen (4.2). */
  readonly checks: readonly RuleCheck[];
  /** Present only for an eligible store (4.1 F2 runs after F1). */
  readonly diagnosis: DiagnoseOutcome | null;
}

/** F1 inputs for one lead: stop ledger, declines, and another rep's duplicate lock (4.2 rules 1, 2, 5). */
function eligibilityInputOf(input: LeadEvaluationInput): Omit<EligibilityInput, 'observations'> {
  const { lead, storeLeads, stopped, today, now, rules } = input;
  const declined = storeLeads.some((other) => other.state === 'Declined');
  const heldByOther = storeLeads.some(
    (other) => other.id !== lead.id && other.repId !== lead.repId && isDuplicateLockActive(other, now),
  );
  return {
    storeUrl: lead.storeUrl,
    stopLedgerUrls: stopped ? [lead.storeUrl] : [],
    refusedUrls: declined ? [lead.storeUrl] : [],
    // The lock decision is already made by isDuplicateLockActive, so the day count is anchored on today.
    otherRepLock: heldByOther ? { lockedOn: today } : null,
    lockDays: rules.duplicateLockDays,
    today,
  };
}

/**
 * Applies F1 and, for an eligible store, F2. State changes follow 6.1:
 * OnHold and NotFit return to Candidate when observations change; a Candidate is excluded, held for
 * confirmation, or routed to headquarters by the eligibility result; a Candidate with a not-fit
 * diagnosis becomes NotFit. Leads past the pre-contact states are evaluated for display only.
 */
export function evaluateLead(input: LeadEvaluationInput): LeadEvaluation {
  const eligibilityInput: EligibilityInput = { ...eligibilityInputOf(input), observations: input.observations };
  const eligibility = checkEligibility(eligibilityInput);
  const checks = eligibilityChecks(eligibilityInput);
  const context = { now: input.now, rules: input.rules };
  let lead = input.lead;

  if (lead.state === 'OnHold' || lead.state === 'NotFit') {
    lead = transitionLead(lead, { type: 'observations_or_catalog_changed' }, context).lead;
  }
  if (lead.state === 'Candidate' && eligibility.status !== 'eligible') {
    lead = transitionLead(lead, { type: 'eligibility_evaluated', result: eligibility }, context).lead;
  }

  const diagnosis =
    eligibility.status === 'eligible'
      ? diagnose({
          observations: input.observations,
          industry: input.industry,
          catalog: input.catalog,
          diagnosedOn: input.today,
          rules: input.rules,
        })
      : null;

  if (lead.state === 'Candidate' && diagnosis?.status === 'valid' && diagnosis.diagnosis.fit.status === 'not_fit') {
    lead = transitionLead(lead, { type: 'diagnosed', fitStatus: 'not_fit' }, context).lead;
  }

  return { lead, eligibility, checks, diagnosis };
}

export interface ServiceFitChangeInput {
  /** The lead as stored before the service definition change. */
  readonly lead: Lead;
  /** The lead's diagnosis under the new catalog. An expired diagnosis judges nothing. */
  readonly diagnosis: DiagnoseOutcome;
  /** Injected clock, used only for the transition context. */
  readonly now: Instant;
  readonly rules: Rules;
}

/**
 * The lead after a service definition change (requirements 4.5, 6.1). Only NotFit and Candidate leads are
 * judged again: a NotFit lead returns to Candidate and is diagnosed with the new catalog, and a Candidate
 * that is now not fit becomes NotFit. Any other state, and an expired diagnosis, leaves the lead unchanged.
 * Pure: the caller persists the returned lead when its state differs from the stored one.
 */
export function applyServiceFitChange(input: ServiceFitChangeInput): Lead {
  const { diagnosis, now, rules } = input;
  const context = { now, rules };
  let lead = input.lead;
  if (lead.state !== 'NotFit' && lead.state !== 'Candidate') return lead;
  if (diagnosis.status !== 'valid') return lead;

  if (lead.state === 'NotFit') {
    lead = transitionLead(lead, { type: 'observations_or_catalog_changed' }, context).lead;
  }
  if (lead.state === 'Candidate' && diagnosis.diagnosis.fit.status === 'not_fit') {
    lead = transitionLead(lead, { type: 'diagnosed', fitStatus: 'not_fit' }, context).lead;
  }
  return lead;
}
