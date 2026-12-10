// F3 usable contact channels (requirements.md 4.6). Pure: no Workers, D1, Hono or network code.
import { triStateOf } from './eligibility';
import type { Channel, ChannelAvailability, EligibilityResult, ObservationSet, SenderProfile } from './types';

/** Why an available channel is usable, or the constraint it carries (4.6). */
export type AvailableNote = 'own_site_listed' | 'own_site_form' | 'first_message_only' | 'brief_not_message';

const AVAILABLE_NOTES: Readonly<Record<Channel, AvailableNote>> = {
  email: 'own_site_listed',
  contact_form: 'own_site_form',
  instagram_dm: 'first_message_only',
  phone_visit: 'brief_not_message',
};

/** The reason or constraint shown next to an available channel (4.6). */
export function availableNoteOf(channel: Channel): AvailableNote {
  return AVAILABLE_NOTES[channel];
}

export interface ChannelInput {
  /** Result of checkEligibility. Channels are evaluated only for a target store. */
  readonly eligibility: EligibilityResult;
  readonly observations: Pick<ObservationSet, 'M1' | 'M2' | 'M3'>;
  /** Registered sender information, or null when not registered (4.6, 11.4). */
  readonly sender: SenderProfile | null;
  /** True when a first contact has already been made with this store (DM is for the first contact only). */
  readonly contactedBefore: boolean;
}

export interface ChannelEvaluation {
  /** The eligibility result the channels were judged against. */
  readonly eligibility: EligibilityResult;
  /** One entry per channel, in CHANNELS order. Empty when the store is not a target. */
  readonly channels: readonly ChannelAvailability[];
}

function isFilled(value: string): boolean {
  return value.trim() !== '';
}

function senderIsRegistered(sender: SenderProfile | null): boolean {
  return (
    sender !== null &&
    isFilled(sender.businessName) &&
    isFilled(sender.addressOrSourceUrl) &&
    isFilled(sender.contactUrl)
  );
}

/**
 * Usable channels for a store. E1 ("no solicitation notice") is enforced by the eligibility gate:
 * only an eligible result has E1 = no, and channels are not evaluated otherwise.
 */
export function evaluateChannels(input: ChannelInput): ChannelEvaluation {
  if (input.eligibility.status !== 'eligible') {
    return { eligibility: input.eligibility, channels: [] };
  }
  const { M1, M2, M3 } = input.observations;

  const mailSource = M1.status === 'confirmed' ? M1.value : null;
  const email: ChannelAvailability =
    mailSource === null
      ? { channel: 'email', available: false, reason: 'mail_source_unconfirmed' }
      : mailSource !== 'store_site'
        ? { channel: 'email', available: false, reason: 'mail_source_not_store_site' }
        : senderIsRegistered(input.sender)
          ? { channel: 'email', available: true }
          : { channel: 'email', available: false, reason: 'sender_profile_missing' };

  const form = triStateOf(M2);
  const contactForm: ChannelAvailability =
    form === 'yes'
      ? { channel: 'contact_form', available: true }
      : form === 'no'
        ? { channel: 'contact_form', available: false, reason: 'form_not_available' }
        : { channel: 'contact_form', available: false, reason: 'form_unconfirmed' };

  const dm = triStateOf(M3);
  const instagramDm: ChannelAvailability =
    dm === 'no'
      ? { channel: 'instagram_dm', available: false, reason: 'dm_not_available' }
      : dm === 'unconfirmed'
        ? { channel: 'instagram_dm', available: false, reason: 'dm_unconfirmed' }
        : input.contactedBefore
          ? { channel: 'instagram_dm', available: false, reason: 'dm_reserved_for_first_contact' }
          : { channel: 'instagram_dm', available: true };

  const phoneVisit: ChannelAvailability = { channel: 'phone_visit', available: true };

  return { eligibility: input.eligibility, channels: [email, contactForm, instagramDm, phoneVisit] };
}
