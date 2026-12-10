// F9 weekly summary (requirements 9): Gemini writes from aggregate values only. The text is checked by
// verifyWeeklySummary; a failing text is regenerated once. A second failure, or any AI failure, returns
// no summary, so the caller shows the aggregate table alone.
import type { AiFailureKind, ByokCredential, WeeklyNarrativeWriter } from '../../core/ports';
import { verifyWeeklySummary, type SummaryLimits } from '../../core/weekly-report';
import type { WeeklyAggregates } from '../../core/types';

export type SummaryOutcome =
  | { readonly status: 'summary'; readonly text: string; readonly attempts: 1 | 2 }
  | { readonly status: 'no_summary'; readonly reason: 'invalid_summary' | AiFailureKind };

export async function summarizeWithVerification(
  writer: WeeklyNarrativeWriter,
  aggregates: WeeklyAggregates,
  credential: ByokCredential,
  limits: SummaryLimits,
): Promise<SummaryOutcome> {
  for (const attempts of [1, 2] as const) {
    const result = await writer.summarize(aggregates, credential);
    if (!result.ok) return { status: 'no_summary', reason: result.failure };
    if (verifyWeeklySummary(result.value, aggregates, limits)) {
      return { status: 'summary', text: result.value, attempts };
    }
  }
  return { status: 'no_summary', reason: 'invalid_summary' };
}
