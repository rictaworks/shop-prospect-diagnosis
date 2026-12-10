import { describe, expect, it } from 'vitest';
import { decideReplyAction } from '../../src/core/reply-policy';
import type { ReplyClassifierOutput } from '../../src/core/ports';
import type { ReplyIntent } from '../../src/core/types';

const THRESHOLDS = { stopProbabilityThreshold: 0.3, confidenceThreshold: 0.7 } as const;

function output(intent: ReplyIntent, confidence: number, stopProbability: number): ReplyClassifierOutput {
  return { intent, confidence, stopProbability, model: 'jev-1.13.0' };
}

describe('decideReplyAction (requirements 7 branch table)', () => {
  it('halts follow-ups and asks for a stop confirmation when stop probability is 0.3 or more (boundary)', () => {
    expect(decideReplyAction(output('interested', 0.95, 0.3), THRESHOLDS)).toBe('halt_followups_confirm_stop');
  });

  it('does not halt when stop probability is just below 0.3', () => {
    expect(decideReplyAction(output('interested', 0.95, 0.29), THRESHOLDS)).toBe('mark_engaged');
  });

  it('halts when the intent is stop, even with low stop probability and low confidence', () => {
    expect(decideReplyAction(output('stop', 0.1, 0), THRESHOLDS)).toBe('halt_followups_confirm_stop');
  });

  it('halt takes precedence over a decline intent', () => {
    expect(decideReplyAction(output('decline', 0.99, 0.5), THRESHOLDS)).toBe('halt_followups_confirm_stop');
  });

  it('halt takes precedence over low confidence', () => {
    expect(decideReplyAction(output('other', 0.1, 0.5), THRESHOLDS)).toBe('halt_followups_confirm_stop');
  });

  it('keeps the reply for manual classification when confidence is below 0.7', () => {
    expect(decideReplyAction(output('interested', 0.69, 0), THRESHOLDS)).toBe('classify_manually');
  });

  it('treats confidence of exactly 0.7 as high enough (boundary)', () => {
    expect(decideReplyAction(output('interested', 0.7, 0), THRESHOLDS)).toBe('mark_engaged');
  });

  it('asks for decline confirmation for decline at confidence 0.7 or more', () => {
    expect(decideReplyAction(output('decline', 0.7, 0), THRESHOLDS)).toBe('confirm_decline');
    expect(decideReplyAction(output('decline', 0.69, 0), THRESHOLDS)).toBe('classify_manually');
  });

  it('marks interested, question and considering as Engaged at confidence 0.7 or more', () => {
    for (const intent of ['interested', 'question', 'considering'] as const) {
      expect(decideReplyAction(output(intent, 0.8, 0), THRESHOLDS)).toBe('mark_engaged');
    }
  });

  it('keeps follow-ups for auto_reply at confidence 0.7 or more, and classifies manually below', () => {
    expect(decideReplyAction(output('auto_reply', 0.7, 0), THRESHOLDS)).toBe('keep_followups');
    expect(decideReplyAction(output('auto_reply', 0.69, 0), THRESHOLDS)).toBe('classify_manually');
  });

  it('asks for manual classification for other, even at high confidence', () => {
    expect(decideReplyAction(output('other', 0.99, 0), THRESHOLDS)).toBe('classify_manually');
  });

  it('uses the thresholds it is given, not hidden constants', () => {
    const strict = { stopProbabilityThreshold: 0.1, confidenceThreshold: 0.9 };
    expect(decideReplyAction(output('interested', 0.8, 0.1), strict)).toBe('halt_followups_confirm_stop');
    expect(decideReplyAction(output('interested', 0.8, 0), strict)).toBe('classify_manually');
  });
});
