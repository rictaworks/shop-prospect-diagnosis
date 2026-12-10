// Recalculates the service fit of every lead in a workspace after the service definition changed (requirements 4.4, 4.5).
// Only leads with a stored diagnosis are re-diagnosed. A lead whose diagnosis has expired keeps its stored result.
import { type DiagnoseOutcome, diagnose } from '../../core/diagnose';
import type { Rules } from '../../core/config';
import type { Instant, ServiceCatalog } from '../../core/types';
import type { D1LeadRepository, D1StoreRepository } from '../adapters/d1/leads';

export interface FitRecalculationResult {
  readonly recalculated: number;
  readonly skipped: number;
}

export async function recalculateServiceFit(
  repos: { readonly leads: D1LeadRepository; readonly stores: D1StoreRepository },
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
    recalculated += 1;
  }
  return { recalculated, skipped };
}
