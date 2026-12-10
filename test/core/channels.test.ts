import { describe, expect, it } from 'vitest';
import { evaluateChannels, type ChannelInput } from '../../src/core/channels';
import type { Observation, ObservationSet, SenderProfile, TriStateAnswer } from '../../src/core/types';

// requirements.md 4.6: usable contact channels. Channels are evaluated only for a target store;
// any other eligibility result gives an empty list and the eligibility result as the reason.

const EVIDENCE = 'https://example.com/shop';
const OBSERVED_ON = '2026-12-01';

function answer(value: TriStateAnswer): Observation<TriStateAnswer> {
  return { status: 'confirmed', value, evidenceUrl: EVIDENCE, observedOn: OBSERVED_ON };
}

const UNCONFIRMED: Observation<TriStateAnswer> = { status: 'unconfirmed' };

const SENDER: SenderProfile = {
  businessName: 'Sender Co',
  addressOrSourceUrl: 'https://example.com/company',
  contactUrl: 'https://example.com/optout',
};

type Observed = Pick<ObservationSet, 'M1' | 'M2' | 'M3'>;

function input(overrides: Partial<ChannelInput> = {}): ChannelInput {
  const observations: Observed = {
    M1: { status: 'confirmed', value: 'store_site', evidenceUrl: EVIDENCE, observedOn: OBSERVED_ON },
    M2: answer('yes'),
    M3: answer('yes'),
  };
  return {
    eligibility: { status: 'eligible' },
    observations,
    sender: SENDER,
    contactedBefore: false,
    ...overrides,
  };
}

function withObservations(overrides: Partial<Observed>): ChannelInput {
  const base = input();
  return { ...base, observations: { ...base.observations, ...overrides } };
}

function availabilityOf(result: ReturnType<typeof evaluateChannels>, channel: string) {
  const found = result.channels.find((entry) => entry.channel === channel);
  if (found === undefined) throw new Error(`missing channel ${channel}`);
  return found;
}

describe('evaluateChannels (F3, requirements.md 4.6)', () => {
  it('reports all four channels as available for a target store with every condition met', () => {
    const result = evaluateChannels(input());
    expect(result.eligibility).toEqual({ status: 'eligible' });
    expect(result.channels).toEqual([
      { channel: 'email', available: true },
      { channel: 'contact_form', available: true },
      { channel: 'instagram_dm', available: true },
      { channel: 'phone_visit', available: true },
    ]);
  });

  describe('email', () => {
    it('is blocked when the mail source is a third-party site only', () => {
      const result = evaluateChannels(withObservations({ M1: { status: 'confirmed', value: 'third_party_only', evidenceUrl: EVIDENCE, observedOn: OBSERVED_ON } }));
      expect(availabilityOf(result, 'email')).toEqual({
        channel: 'email',
        available: false,
        reason: 'mail_source_not_store_site',
      });
    });

    it('is blocked when no mail address is published', () => {
      const result = evaluateChannels(withObservations({ M1: { status: 'confirmed', value: 'none', evidenceUrl: EVIDENCE, observedOn: OBSERVED_ON } }));
      expect(availabilityOf(result, 'email')).toMatchObject({ available: false, reason: 'mail_source_not_store_site' });
    });

    it('is blocked when the mail source is unconfirmed', () => {
      const result = evaluateChannels(withObservations({ M1: UNCONFIRMED }));
      expect(availabilityOf(result, 'email')).toMatchObject({ available: false, reason: 'mail_source_unconfirmed' });
    });

    it('is blocked when the sender profile is not registered', () => {
      const result = evaluateChannels(input({ sender: null }));
      expect(availabilityOf(result, 'email')).toMatchObject({ available: false, reason: 'sender_profile_missing' });
    });

    it('is blocked when a required sender field is blank', () => {
      const result = evaluateChannels(input({ sender: { ...SENDER, contactUrl: '   ' } }));
      expect(availabilityOf(result, 'email')).toMatchObject({ available: false, reason: 'sender_profile_missing' });
    });
  });

  describe('contact form', () => {
    it('is blocked when the store has no form', () => {
      const result = evaluateChannels(withObservations({ M2: answer('no') }));
      expect(availabilityOf(result, 'contact_form')).toEqual({
        channel: 'contact_form',
        available: false,
        reason: 'form_not_available',
      });
    });

    it('is blocked when the form is unconfirmed, not treated as no form', () => {
      const result = evaluateChannels(withObservations({ M2: UNCONFIRMED }));
      expect(availabilityOf(result, 'contact_form')).toMatchObject({ available: false, reason: 'form_unconfirmed' });
    });
  });

  describe('Instagram DM', () => {
    it('is blocked when DM is not accepted', () => {
      const result = evaluateChannels(withObservations({ M3: answer('no') }));
      expect(availabilityOf(result, 'instagram_dm')).toMatchObject({ available: false, reason: 'dm_not_available' });
    });

    it('is blocked when DM availability is unconfirmed', () => {
      const result = evaluateChannels(withObservations({ M3: UNCONFIRMED }));
      expect(availabilityOf(result, 'instagram_dm')).toMatchObject({ available: false, reason: 'dm_unconfirmed' });
    });

    it('is blocked after the first contact has already been made', () => {
      const result = evaluateChannels(input({ contactedBefore: true }));
      expect(availabilityOf(result, 'instagram_dm')).toEqual({
        channel: 'instagram_dm',
        available: false,
        reason: 'dm_reserved_for_first_contact',
      });
    });

    it('is available for the first contact when DM is accepted', () => {
      const result = evaluateChannels(input({ contactedBefore: false }));
      expect(availabilityOf(result, 'instagram_dm')).toEqual({ channel: 'instagram_dm', available: true });
    });
  });

  describe('phone and visit', () => {
    it('is available for a target store even when the contact channels are unconfirmed', () => {
      const result = evaluateChannels(
        input({ observations: { M1: UNCONFIRMED, M2: UNCONFIRMED, M3: UNCONFIRMED }, sender: null }),
      );
      expect(availabilityOf(result, 'phone_visit')).toEqual({ channel: 'phone_visit', available: true });
    });
  });

  describe('when the store is not a target', () => {
    it.each([
      [{ status: 'on_hold', unconfirmedItems: ['E1'] } as const],
      [{ status: 'excluded', reason: 'duplicate' } as const],
      [{ status: 'hq_route' } as const],
    ])('gives no usable channel and returns the eligibility reason for %o', (eligibility) => {
      const result = evaluateChannels(input({ eligibility }));
      expect(result.eligibility).toEqual(eligibility);
      expect(result.channels).toEqual([]);
    });
  });
});
