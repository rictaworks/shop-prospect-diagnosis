// Reply branch policy (requirements 7). Pure: no I/O, no Workers or D1 dependency.
// The thresholds are passed in by the caller, who reads them from config/rules.json.
import type { ReplyClassifierOutput } from './ports';
import type { ReplyAction } from './types';

export interface ReplyPolicyThresholds {
  readonly stopProbabilityThreshold: number;
  readonly confidenceThreshold: number;
}

// Order matters: a stop request always wins, then low confidence, then the intent.
export function decideReplyAction(output: ReplyClassifierOutput, thresholds: ReplyPolicyThresholds): ReplyAction {
  if (output.stopProbability >= thresholds.stopProbabilityThreshold || output.intent === 'stop') {
    return 'halt_followups_confirm_stop';
  }
  if (output.confidence < thresholds.confidenceThreshold) {
    return 'classify_manually';
  }
  switch (output.intent) {
    case 'decline':
      return 'confirm_decline';
    case 'interested':
    case 'question':
    case 'considering':
      return 'mark_engaged';
    case 'auto_reply':
      return 'keep_followups';
    case 'other':
      return 'classify_manually';
  }
}
