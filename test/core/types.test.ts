import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  AXES,
  AXIS_SEVERITIES,
  BANNED_PHRASE_CATEGORIES,
  CHANNELS,
  CHANNEL_BLOCK_REASONS,
  DRAFT_CHANNELS,
  ELIGIBILITY_EXCLUSION_REASONS,
  INDUSTRIES,
  LEAD_STATES,
  LOST_REASONS,
  MAIL_SOURCES,
  MEETING_RESULTS,
  OBSERVATION_ITEM_CATEGORY,
  OBSERVATION_ITEM_IDS,
  REPLY_ACTIONS,
  REPLY_INTENTS,
  SEVERITIES,
  TERMINAL_LEAD_STATES,
  VALIDATION_RULES,
  LEAD_EVENT_TYPES,
  type CalendarDate,
  type ChannelAvailability,
  type Claim,
  type ComparisonCounts,
  type EligibilityResult,
  type LeadEvent,
  type LeadEventType,
  type LeadState,
  type MailSource,
  type Observation,
  type ObservationItemId,
  type ObservationSet,
  type ObservationValueMap,
  type OwnerReplyCount,
  type TriStateAnswer,
  type Fit,
} from '../../src/core/types';

describe('observation items (4.1)', () => {
  it('lists the 17 items in requirement order', () => {
    expect(OBSERVATION_ITEM_IDS).toEqual([
      'E1', 'E2', 'E3', 'M1', 'M2', 'M3', 'D1', 'D2', 'D3', 'D4',
      'C1', 'C2', 'C3', 'A1', 'A2', 'A3', 'R1',
    ]);
  });

  it('maps every item to its category', () => {
    expect(OBSERVATION_ITEM_CATEGORY).toEqual({
      E1: 'eligibility', E2: 'eligibility', E3: 'eligibility',
      M1: 'channel', M2: 'channel', M3: 'channel',
      D1: 'discovery', D2: 'discovery', D3: 'discovery', D4: 'discovery',
      C1: 'selection', C2: 'selection', C3: 'selection',
      A1: 'action', A2: 'action', A3: 'action',
      R1: 'return',
    });
  });

  it('types the value kind of each item', () => {
    expectTypeOf<ObservationValueMap['E1']>().toEqualTypeOf<TriStateAnswer>();
    expectTypeOf<ObservationValueMap['M1']>().toEqualTypeOf<MailSource>();
    expectTypeOf<ObservationValueMap['D2']>().toEqualTypeOf<number>();
    expectTypeOf<ObservationValueMap['D4']>().toEqualTypeOf<CalendarDate>();
    expectTypeOf<ObservationValueMap['C1']>().toEqualTypeOf<number>();
    expectTypeOf<ObservationValueMap['C2']>().toEqualTypeOf<OwnerReplyCount>();
    expectTypeOf<ObservationValueMap['C3']>().toEqualTypeOf<ComparisonCounts>();
    expectTypeOf<ObservationValueMap['R1']>().toEqualTypeOf<TriStateAnswer>();
  });

  it('keeps unconfirmed separate from a confirmed no', () => {
    const unconfirmed: Observation<TriStateAnswer> = { status: 'unconfirmed' };
    const no: Observation<TriStateAnswer> = {
      status: 'confirmed',
      value: 'no',
      evidenceUrl: 'https://example.com/shop',
      observedOn: '2026-12-01',
    };
    expect(unconfirmed.status).toBe('unconfirmed');
    expect(no.status).toBe('confirmed');
    // @ts-expect-error an unconfirmed value is not a confirmed answer
    const notAnswer: Observation<TriStateAnswer> = { status: 'confirmed', value: 'unconfirmed', evidenceUrl: 'https://example.com', observedOn: '2026-12-01' };
    // @ts-expect-error a confirmed observation needs its evidence URL
    const noEvidence: Observation<TriStateAnswer> = { status: 'confirmed', value: 'yes', observedOn: '2026-12-01' };
    expect(notAnswer).toBeDefined();
    expect(noEvidence).toBeDefined();
  });

  it('requires every item to be present in an observation set', () => {
    expectTypeOf<ObservationSet['C3']>().toEqualTypeOf<Observation<ComparisonCounts>>();
    expectTypeOf<ComparisonCounts>().toEqualTypeOf<readonly [number, ...number[]]>();
    // @ts-expect-error an observation set cannot omit an item
    const partial: ObservationSet = { E1: { status: 'unconfirmed' } };
    expect(partial).toBeDefined();
  });

  it('restricts C2 to 0 to 10 owner replies', () => {
    // @ts-expect-error C2 counts at most 10 replies
    const tooMany: OwnerReplyCount = 11;
    const ok: OwnerReplyCount = 10;
    expect(tooMany + ok).toBe(21);
  });
});

describe('enumerations', () => {
  it('lists the severities and axes of 4.3', () => {
    expect(SEVERITIES).toEqual(['none', 'low', 'medium', 'high']);
    expect(AXIS_SEVERITIES).toEqual(['none', 'low', 'medium', 'high', 'cannot_assess']);
    expect(AXES).toEqual(['discovery', 'selection', 'action', 'return']);
    expect(INDUSTRIES).toEqual(['hair_salon', 'esthetic_salon', 'restaurant']);
    expect(MAIL_SOURCES).toEqual(['store_site', 'third_party_only', 'none']);
  });

  it('lists channels and draft channels (4.6, 5.2)', () => {
    expect(CHANNELS).toEqual(['email', 'contact_form', 'instagram_dm', 'phone_visit']);
    expect(DRAFT_CHANNELS).toEqual(['email', 'contact_form', 'instagram_dm']);
  });

  it('lists the 18 lead states of 6.1 and the six terminal ones', () => {
    expect(LEAD_STATES).toHaveLength(18);
    expect(LEAD_STATES).toEqual([
      'Candidate', 'OnHold', 'Excluded', 'HQRoute', 'NotFit', 'Ready', 'Contacted',
      'FollowedUp1', 'FollowedUp2', 'Dormant', 'Replied', 'Engaged', 'MeetingSet',
      'MeetingDone', 'Won', 'Lost', 'Declined', 'Stopped',
    ]);
    expect(TERMINAL_LEAD_STATES).toEqual(['Excluded', 'HQRoute', 'Won', 'Lost', 'Declined', 'Stopped']);
    expectTypeOf<(typeof TERMINAL_LEAD_STATES)[number]>().toExtend<LeadState>();
  });

  it('lists exclusion, block, reply, lost, meeting and validation codes', () => {
    expect(ELIGIBILITY_EXCLUSION_REASONS).toEqual([
      'stop_requested', 'refused', 'closed_or_long_leave', 'solicitation_refused', 'duplicate',
    ]);
    expect(CHANNEL_BLOCK_REASONS).toContain('solicitation_unconfirmed');
    expect(REPLY_INTENTS).toEqual(['interested', 'question', 'considering', 'decline', 'stop', 'auto_reply', 'other']);
    expect(REPLY_ACTIONS).toHaveLength(5);
    expect(LOST_REASONS).toEqual(['budget', 'timing', 'doubt_about_effect', 'existing_vendor', 'not_seen_as_issue', 'other']);
    expect(MEETING_RESULTS).toEqual(['won', 'lost', 'continued']);
    expect(VALIDATION_RULES).toEqual([
      'claim_count', 'evidence', 'figures', 'main_axis', 'banned_phrase', 'personal_info', 'addressee', 'sender_intro',
      'optional_reply', 'opt_out_notice', 'length',
    ]);
    expect(BANNED_PHRASE_CATEGORIES).toEqual(['guarantee', 'review_manipulation', 'fear_appeal', 'rating_reference']);
  });
});

describe('eligibility, fit and channels', () => {
  it('models the four eligibility outcomes of 4.2', () => {
    const hold: EligibilityResult = { status: 'on_hold', unconfirmedItems: ['E1'] };
    const excluded: EligibilityResult = { status: 'excluded', reason: 'duplicate' };
    const hq: EligibilityResult = { status: 'hq_route' };
    const eligible: EligibilityResult = { status: 'eligible' };
    // @ts-expect-error on hold needs at least one unconfirmed item
    const emptyHold: EligibilityResult = { status: 'on_hold', unconfirmedItems: [] };
    expect([hold, excluded, hq, eligible]).toHaveLength(4);
    expect(emptyHold).toBeDefined();
  });

  it('distinguishes fit, minor issue and no candidate (4.4)', () => {
    const fit: Fit = { status: 'fit', primaryAxis: 'discovery' };
    const minor: Fit = { status: 'not_fit', reason: 'minor_issue', primaryAxis: 'return' };
    const none: Fit = { status: 'not_fit', reason: 'no_candidate' };
    expect([fit, minor, none]).toHaveLength(3);
  });

  it('models channel availability with a reason when blocked', () => {
    const blocked: ChannelAvailability = { channel: 'email', available: false, reason: 'mail_source_not_store_site' };
    // @ts-expect-error a blocked channel must carry a reason
    const noReason: ChannelAvailability = { channel: 'email', available: false };
    expect(blocked.available).toBe(false);
    expect(noReason).toBeDefined();
  });
});

describe('lead model (6.1, 6.2)', () => {
  it('lists the lead events and the lead event type union', () => {
    expect(LEAD_EVENT_TYPES).toContain('reply_recorded');
    expect(LEAD_EVENT_TYPES).toContain('stop_requested');
    expect(LEAD_EVENT_TYPES).toContain('meeting_outcome');
    expectTypeOf<LeadEventType>().toEqualTypeOf<LeadEvent['type']>();
    const event: LeadEvent = { type: 'follow_up_sent', ordinal: 1, channel: 'email', sentOn: '2026-12-10' };
    expect(event.type).toBe('follow_up_sent');
  });

  it('holds a claim as sentence, item and optional figure (5.2)', () => {
    const claim: Claim = { sentence: 'Photo count is low.', itemId: 'D2', figure: 4 };
    const noFigure: Claim = { sentence: 'Hours are not listed.', itemId: 'D3', figure: null };
    expectTypeOf<Claim['itemId']>().toEqualTypeOf<ObservationItemId>();
    expect([claim, noFigure]).toHaveLength(2);
  });
});
