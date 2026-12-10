// Daily Cron Trigger handler for the App Worker (requirements 4.5, 6.2, 11.1).
// Runs the jobs in a fixed order with an injected clock (the event's scheduledTime, JST).
// Every job runs even when an earlier one had failures. Failures are logged and counted, and the
// run ends with ScheduledRunError so the outcome is explicit. There is no silent fallback.
import { createLogger, formatJst, type LogLevel } from './logger';
import type { D1Like } from './adapters/d1/database';
import { toJstCalendarDate } from '../core/lead-state';
import { loadRules, type Rules } from '../core/config';
import type { Instant } from '../core/types';
import rulesJson from '../../config/rules.json';
import { detectExpiredDiagnoses } from './jobs/diagnosis-expiry';
import { notifyFollowUpsDue } from './jobs/follow-up-due';
import { markDormantLeads } from './jobs/dormant';
import { releaseDuplicateLocks } from './jobs/lock-release';
import { type JobContext, type JobName, type JobOutcome, type LeadFailure, errorCodeOf } from './jobs/types';

export interface ScheduledController {
  readonly scheduledTime: number;
}

export interface ScheduledEnv {
  readonly DB: D1Like;
}

export interface ScheduledOptions {
  /** Request id for the structured log. A fresh UUID when omitted. */
  readonly requestId?: string;
  /** Parsed rules (config/rules.json shape). The shipped file when omitted. Validated by loadRules. */
  readonly rules?: unknown;
  /** Log sink. Defaults to the console (see logger.ts). */
  readonly sink?: (line: string, level: LogLevel) => void;
}

export interface JobError {
  readonly job: JobName;
  readonly code: string;
}

export interface ScheduledSummary {
  readonly requestId: string;
  readonly now: Instant;
  readonly jobs: readonly JobOutcome[];
}

/** Thrown after all jobs ran when at least one lead or whole job failed. */
export class ScheduledRunError extends Error {
  readonly failures: readonly LeadFailure[];
  readonly jobErrors: readonly JobError[];
  readonly summary: ScheduledSummary;

  constructor(summary: ScheduledSummary, failures: readonly LeadFailure[], jobErrors: readonly JobError[]) {
    super(`scheduled_run_failed:leads=${failures.length},jobs=${jobErrors.length}`);
    this.name = 'ScheduledRunError';
    this.failures = failures;
    this.jobErrors = jobErrors;
    this.summary = summary;
  }
}

const JOB_ORDER: readonly {
  readonly name: JobName;
  readonly run: (ctx: JobContext) => Promise<JobOutcome>;
}[] = [
  { name: 'lock_release', run: releaseDuplicateLocks },
  { name: 'follow_up_due', run: notifyFollowUpsDue },
  { name: 'dormant', run: markDormantLeads },
  { name: 'diagnosis_expiry', run: detectExpiredDiagnoses },
];

export async function handleScheduled(
  controller: ScheduledController,
  env: ScheduledEnv,
  options: ScheduledOptions = {},
): Promise<ScheduledSummary> {
  if (!Number.isFinite(controller.scheduledTime)) throw new RangeError('invalid_scheduled_time');
  const requestId = options.requestId ?? crypto.randomUUID();
  const scheduledAt = new Date(controller.scheduledTime);
  const now: Instant = formatJst(scheduledAt);
  const log = createLogger({
    requestId,
    now: () => scheduledAt,
    ...(options.sink === undefined ? {} : { sink: options.sink }),
  });
  const rules: Rules = loadRules(options.rules ?? rulesJson);
  const ctx: JobContext = { db: env.DB, now, today: toJstCalendarDate(now), rules, log };

  log.info('scheduled_run_started', { today: ctx.today });
  const jobs: JobOutcome[] = [];
  const jobErrors: JobError[] = [];
  for (const job of JOB_ORDER) {
    try {
      const outcome = await job.run(ctx);
      jobs.push(outcome);
      if (outcome.truncated) jobErrors.push({ job: job.name, code: 'batch_limit_reached' });
    } catch (error) {
      const code = errorCodeOf(error);
      jobErrors.push({ job: job.name, code });
      log.error('job_failed', { job: job.name, code });
    }
  }

  const summary: ScheduledSummary = { requestId, now, jobs };
  const failures = jobs.flatMap((outcome) => outcome.failures);
  const counts = {
    today: ctx.today,
    scanned: jobs.reduce((sum, outcome) => sum + outcome.scanned, 0),
    changed: jobs.reduce((sum, outcome) => sum + outcome.changed, 0),
    flagged: jobs.reduce((sum, outcome) => sum + outcome.flagged, 0),
    failedLeads: failures.length,
    failedJobs: jobErrors.length,
  };
  if (failures.length > 0 || jobErrors.length > 0) {
    log.error('scheduled_run_failed', counts);
    throw new ScheduledRunError(summary, failures, jobErrors);
  }
  log.info('scheduled_run_completed', counts);
  return summary;
}
