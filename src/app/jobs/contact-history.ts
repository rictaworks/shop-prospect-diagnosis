// Builds the Core ContactHistory of a contacted lead from contact_events, observations and the
// sender profile (6.2, 6.3 supplement, 4.6). A lead past first contact passed the eligibility gate,
// so the channels are evaluated as eligible. Instagram DM is for the first contact only (4.6), so
// "another follow-up channel" means a usable email or contact form.
import { evaluateChannels } from '../../core/channels';
import { DRAFT_CHANNELS, type DraftChannel } from '../../core/types';
import type { ContactHistory } from '../../core/lead-state';
import { D1LeadRepository } from '../adapters/d1/leads';
import { D1WorkspaceRepository } from '../adapters/d1/workspaces';
import type { D1Like } from '../adapters/d1/database';

function draftChannelOf(channel: string | null): DraftChannel | null {
  return (DRAFT_CHANNELS as readonly string[]).includes(channel ?? '') ? (channel as DraftChannel) : null;
}

export async function loadContactHistory(db: D1Like, workspaceId: string, leadId: string): Promise<ContactHistory> {
  const leads = new D1LeadRepository(db);
  const events = await leads.listContactEvents(workspaceId, leadId);
  // A re-engaged lead has several rounds: judge the newest one (events are oldest first).
  const initials = events.filter((event) => event.kind === 'sent_initial');
  const initial = initials.at(-1);
  if (initial === undefined) throw new Error('contact_history_missing');
  const followUp1 = events
    .slice(events.lastIndexOf(initial) + 1)
    .find((event) => event.kind === 'sent_follow_up');
  const observations = await leads.getObservations(workspaceId, leadId);
  if (observations === null) throw new Error('lead_missing');
  const sender = await new D1WorkspaceRepository(db).getSenderProfile(workspaceId);
  const { channels } = evaluateChannels({
    eligibility: { status: 'eligible' },
    observations,
    sender,
    contactedBefore: true,
  });
  const otherFollowUpChannelAvailable = channels.some(
    (entry) => entry.available && (entry.channel === 'email' || entry.channel === 'contact_form'),
  );
  return {
    initialChannel: draftChannelOf(initial.channel),
    initialSentOn: initial.occurredOn,
    followUp1SentOn: followUp1?.occurredOn ?? null,
    otherFollowUpChannelAvailable,
  };
}
