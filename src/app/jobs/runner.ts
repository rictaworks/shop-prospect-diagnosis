// Runs one daily job over a list of leads. Each lead is isolated: a failure is logged with the
// request id and lead id only, counted, and the run continues with the next lead (6.2, 11.4).
// Leads are read in pages (config/rules.json cron.batchSize) by a keyset on the lead id. A job reads
// at most cron.maxBatchesPerJob pages; leads beyond that are not dropped silently: the outcome is
// marked truncated and the whole run ends with an explicit error (11.1).
import type { D1Like } from '../adapters/d1/database';
import { type JobContext, type JobName, type JobOutcome, type LeadFailure, errorCodeOf } from './types';

export interface LeadRef {
  readonly id: string;
  readonly workspaceId: string;
}

export interface LeadScan {
  readonly refs: readonly LeadRef[];
  /** True when more leads matched than the configured limit allows in one run. */
  readonly truncated: boolean;
}

/** What one lead's step did. 'unchanged' is a lead that was read and needed nothing. */
export type LeadStep = 'changed' | 'flagged' | 'unchanged';

/**
 * Reads lead references with a bound query. `select` is a fixed statement that selects
 * `id, workspace_id FROM leads WHERE ...` (never built from input); `binds` are its parameters.
 */
export async function scanLeadRefs(
  db: D1Like,
  ctx: Pick<JobContext, 'rules'>,
  select: string,
  binds: readonly unknown[] = [],
): Promise<LeadScan> {
  const { batchSize, maxBatchesPerJob } = ctx.rules.cron;
  const refs: LeadRef[] = [];
  let cursor = '';
  for (let page = 0; page < maxBatchesPerJob; page += 1) {
    const { results } = await db
      .prepare(`SELECT id, workspace_id FROM (${select}) WHERE id > ? ORDER BY id LIMIT ?`)
      .bind(...binds, cursor, batchSize)
      .all<{ id: string; workspace_id: string }>();
    for (const row of results) refs.push({ id: row.id, workspaceId: row.workspace_id });
    const last = results[results.length - 1];
    if (last === undefined || results.length < batchSize) return { refs, truncated: false };
    cursor = last.id;
  }
  const { results: rest } = await db
    .prepare(`SELECT id FROM (${select}) WHERE id > ? ORDER BY id LIMIT 1`)
    .bind(...binds, cursor)
    .all<{ id: string }>();
  return { refs, truncated: rest.length > 0 };
}

export async function runLeadJob(
  job: JobName,
  ctx: JobContext,
  scan: LeadScan,
  step: (ref: LeadRef) => Promise<LeadStep>,
): Promise<JobOutcome> {
  let changed = 0;
  let flagged = 0;
  const failures: LeadFailure[] = [];
  for (const ref of scan.refs) {
    try {
      const result = await step(ref);
      if (result === 'changed') changed += 1;
      if (result === 'flagged') flagged += 1;
    } catch (error) {
      const code = errorCodeOf(error);
      failures.push({ job, leadId: ref.id, code });
      ctx.log.error('lead_failed', { job, leadId: ref.id, code });
    }
  }
  if (scan.truncated) ctx.log.error('batch_limit_reached', { job, scanned: scan.refs.length });
  return { job, scanned: scan.refs.length, changed, flagged, failures, truncated: scan.truncated };
}
