// Invitation rules (requirements 2). Pure functions; the repository lives in repository.ts.
// Timestamps are JST ISO 8601 with +09:00 and no fraction, so string comparison orders them.
import { AUTH_CONFIG } from './config';
import { randomToken } from './crypto';

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function formatJstSeconds(date: Date): string {
  return `${new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(0, 19)}+09:00`;
}

export function createInvitationToken(): string {
  return randomToken(AUTH_CONFIG.invitation.tokenBytes);
}

export function invitationExpiry(createdAt: Date): string {
  return formatJstSeconds(new Date(createdAt.getTime() + AUTH_CONFIG.invitation.ttlHours * 60 * 60 * 1000));
}

export type InvitationState = 'valid' | 'used' | 'expired';

export function evaluateInvitation(
  invitation: { expiresAt: string; usedAt: string | null },
  nowJst: string,
): InvitationState {
  if (invitation.usedAt !== null) return 'used';
  if (invitation.expiresAt <= nowJst) return 'expired';
  return 'valid';
}
