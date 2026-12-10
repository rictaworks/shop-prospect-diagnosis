// F4 orchestration (requirements 5.2): one Gemini draft, checked by F5. A failing draft is regenerated
// once with its violation list; a second failure goes to manual editing with the violations attached.
// Key or provider failures stop the flow and are returned explicitly (no other model, no default text).
import type { BannedPhraseConfig, Rules } from '../../core/config';
import type { AiFailureKind, ByokCredential, MessageDrafter } from '../../core/ports';
import type { DraftResult, Violation } from '../../core/types';
import { validateMessage, type ValidationContext } from '../../core/validate';
import type { DraftAttempt } from '../adapters/gemini';

export interface DraftVerification {
  readonly context: ValidationContext;
  readonly rules: Rules;
  readonly bannedPhrases: BannedPhraseConfig;
}

export type DraftOutcome =
  | { readonly status: 'usable'; readonly draft: DraftResult; readonly attempts: 1 | 2 }
  | { readonly status: 'manual_edit'; readonly draft: DraftResult; readonly violations: readonly Violation[] }
  | { readonly status: 'failed'; readonly failure: AiFailureKind };

export async function draftWithVerification(
  drafter: MessageDrafter,
  request: DraftAttempt,
  credential: ByokCredential,
  verification: DraftVerification,
): Promise<DraftOutcome> {
  const check = (draft: DraftResult) =>
    validateMessage(draft, verification.context, verification.rules, verification.bannedPhrases);

  const first = await drafter.draft(request, credential);
  if (!first.ok) return { status: 'failed', failure: first.failure };
  const firstCheck = check(first.value);
  if (firstCheck.sendable) return { status: 'usable', draft: first.value, attempts: 1 };

  const retryRequest: DraftAttempt = { ...request, previousViolations: firstCheck.violations };
  const retry = await drafter.draft(retryRequest, credential);
  if (!retry.ok) return { status: 'failed', failure: retry.failure };
  const secondCheck = check(retry.value);
  if (secondCheck.sendable) return { status: 'usable', draft: retry.value, attempts: 2 };
  return { status: 'manual_edit', draft: retry.value, violations: secondCheck.violations };
}
