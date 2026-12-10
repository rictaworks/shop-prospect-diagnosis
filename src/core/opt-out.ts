// Stop-contact requests from the public opt-out page (requirements.md 10 F10, 6.3, 14.3).
// Pure: no Workers, D1, Hono or network code. Token hashing uses the standard Web Crypto API only.
// No module-level mutable state.
import type { Rules } from './config';
import { isTerminalLeadState, transitionLead } from './lead-state';
import type { Instant, Lead, OptOutEntry } from './types';

/** Minimum token entropy in bytes (128 bits, requirements 10). Also enforced against config. */
const MIN_TOKEN_BYTES = 16;

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

/** Length of an unpadded base64url string holding `bytes` bytes (16 bytes -> 22 characters). */
export function optOutTokenLength(rules: Rules): number {
  return Math.ceil((rules.optOut.tokenMinBytes * 8) / 6);
}

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** Shape check only: length and alphabet. Says nothing about whether a lead owns the token. */
export function isWellFormedOptOutToken(token: string, rules: Rules): boolean {
  return token.length === optOutTokenLength(rules) && BASE64URL.test(token);
}

/**
 * Creates a new opt-out token from `rules.optOut.tokenMinBytes` random bytes, base64url without padding.
 * The random source is injected (the Worker passes crypto.getRandomValues). Throws if the configured
 * size is below 128 bits.
 */
export function generateOptOutToken(rules: Rules, randomBytes: (length: number) => Uint8Array): string {
  const size = rules.optOut.tokenMinBytes;
  if (size < MIN_TOKEN_BYTES) throw new RangeError('token_below_128_bits');
  const bytes = randomBytes(size);
  if (bytes.length !== size) throw new RangeError('random_length_mismatch');
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** SHA-256 of the token, hex. Only this hash is stored (D1 optout_token_hash). */
export async function hashOptOutToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------
// Processing
// ---------------------------------------------------------------------------

/** Kinds of in-app notice raised by the opt-out flow (requirements 6.3, 10). */
export type OptOutNoticeKind = 'opt_out_received' | 'meeting_cancel_required';

/** A notice to store. Closed kind and recipient only: no free text, no personal data (11.4). */
export interface OptOutNotice {
  readonly kind: OptOutNoticeKind;
  readonly userSub: string;
}

export interface OptOutInput {
  readonly lead: Lead;
  readonly now: Instant;
  readonly rules: Rules;
  /** Workspace Owner user subs, notified together with the assigned rep (6.3). */
  readonly ownerSubs: readonly string[];
}

export interface OptOutOutcome {
  /** 'stopped': the lead moved to Stopped now. 'already_terminal': the lead was already terminal. */
  readonly outcome: 'stopped' | 'already_terminal';
  /** Stop ledger entry (6.3, 10). Written in both outcomes so the store is never contacted again. */
  readonly ledger: OptOutEntry;
  /** The lead after processing. Unchanged when it was already terminal. */
  readonly lead: Lead;
  /** Pending follow-up schedule must be cancelled. */
  readonly cancelFollowUp: boolean;
  /** The lead was in MeetingSet: the sales rep must be told the meeting is cancelled (6.3). */
  readonly notifyMeetingCancellation: boolean;
  /**
   * Notices to store AFTER the ledger and the lead are written, so a retry (which then sees a terminal
   * lead and plans none) cannot notify again without a state change. Empty when already terminal.
   */
  readonly notices: readonly OptOutNotice[];
}

/**
 * Processes a stop request for the lead that owns the token. Stop requests are accepted from every
 * state (6.3). For a lead already in a terminal state, the state does not change and no notice is
 * raised, but the stop ledger is still written by normalized store URL. When the lead is newly
 * stopped, the sales rep and every Owner get an opt_out_received notice (deduplicated), and a MeetingSet lead also
 * gets a meeting_cancel_required notice. Notices are planned here, never sent (the caller stores them). Throws for any other transition failure
 * (explicit, no fallback). The input lead is never mutated.
 *
 * The caller writes the returned ledger entry and lead first, then stores the notices.
 */
export async function processOptOut(input: OptOutInput): Promise<OptOutOutcome> {
  const { lead, now, rules, ownerSubs } = input;
  const ledger: OptOutEntry = {
    workspaceId: lead.workspaceId,
    // lead.storeUrl is already the normalized identity key: it is used as stored, never normalized again.
    storeUrl: lead.storeUrl,
    source: 'opt_out_page',
    createdAt: now,
  };

  if (isTerminalLeadState(lead.state)) {
    return { outcome: 'already_terminal', ledger, lead, cancelFollowUp: false, notifyMeetingCancellation: false, notices: [] };
  }

  const result = transitionLead(lead, { type: 'stop_requested', source: 'opt_out_page' }, { now, rules });
  const recipients = [...new Set([lead.repId, ...ownerSubs])];
  const notices: OptOutNotice[] = recipients.map((userSub) => ({ kind: 'opt_out_received', userSub }));
  if (result.notifyMeetingCancellation) notices.push({ kind: 'meeting_cancel_required', userSub: lead.repId });
  return {
    outcome: 'stopped',
    ledger,
    lead: result.lead,
    cancelFollowUp: result.cancelFollowUp,
    notifyMeetingCancellation: result.notifyMeetingCancellation,
    notices,
  };
}
