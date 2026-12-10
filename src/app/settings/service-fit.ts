// Recalculates the service fit of every lead in a workspace after the service definition changed (requirements 4.4, 4.5).
// Only leads with a stored diagnosis are re-diagnosed. A lead whose diagnosis has expired keeps its stored result.
// Each new fit is measured as a fit judgement (recorded only when it changed), like one made by an observation save.
import { applyServiceFitChange } from '../../core/lead-evaluation';
import { type DiagnoseOutcome, diagnose } from '../../core/diagnose';
import type { Rules } from '../../core/config';
import type { Fit, Instant, ServiceCatalog } from '../../core/types';
import type { D1LeadRepository, D1StoreRepository } from '../adapters/d1/leads';

export interface FitRecalculationResult {
  readonly recalculated: number;
  readonly skipped: number;
}

/** Records the fit judgement of one re-diagnosed lead (11.6), once per change. */
export type FitJudgementRecorder = (workspaceId: string, leadId: string, fit: Fit, occurredAt: Instant) => Promise<void>;

export async function recalculateServiceFit(
  repos: {
    readonly leads: D1LeadRepository;
    readonly stores: D1StoreRepository;
    readonly recordFit: FitJudgementRecorder;
  },
  input: { readonly workspaceId: string; readonly catalog: ServiceCatalog; readonly rules: Rules; readonly createdAt: Instant; readonly newId: () => string },
): Promise<FitRecalculationResult> {
  let recalculated = 0;
  let skipped = 0;
  for (const lead of await repos.leads.listLeads(input.workspaceId)) {
    const latest = await repos.leads.latestDiagnosis(input.workspaceId, lead.id);
    if (latest === null) {
      skipped += 1;
      continue;
    }
    const observations = await repos.leads.getObservations(input.workspaceId, lead.id);
    const store = await repos.stores.getStore(input.workspaceId, lead.storeUrl);
    if (observations === null || store === null) throw new Error('FIT_RECALCULATION_INPUT_MISSING');

    const outcome: DiagnoseOutcome = diagnose({
      observations,
      industry: store.industry,
      catalog: input.catalog,
      diagnosedOn: latest.diagnosedOn,
      rules: input.rules,
    });
    if (outcome.status === 'expired') {
      skipped += 1;
      continue;
    }
    await repos.leads.saveDiagnosis(input.workspaceId, lead.id, {
      id: input.newId(),
      diagnosis: outcome.diagnosis,
      createdAt: input.createdAt,
    });
    // 9, 11.6: the new fit is a fit judgement like one made by an observation save, for every re-diagnosed lead.
    await repos.recordFit(input.workspaceId, lead.id, outcome.diagnosis.fit, input.createdAt);
    // 6.1: a NotFit lead returns to Candidate when the catalog changes, and a Candidate that is now not fit becomes NotFit.
    // The write is conditional on the state read above: a lead another user moved meanwhile keeps its newer state.
    const next = applyServiceFitChange({ lead, diagnosis: outcome, now: input.createdAt, rules: input.rules });
    if (next.state !== lead.state) {
      await repos.leads.updateLeadStatusIfState(input.workspaceId, lead.id, lead.state, {
        state: next.state,
        lockUntil: next.lockUntil,
        nextDueOn: next.nextDueOn,
        dormantCount: next.dormantCount,
      });
    }
    recalculated += 1;
  }
  return { recalculated, skipped };
}
