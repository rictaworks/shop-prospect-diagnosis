// Domain types for shop-prospect-diagnosis (requirements.md 3, 4, 5, 6, 7, 8, 9, 10).
// Pure types and enumeration constants only. No Workers, D1, Hono or network code.

// ---------------------------------------------------------------------------
// Primitive aliases
// ---------------------------------------------------------------------------

/** Calendar day in Asia/Tokyo, formatted YYYY-MM-DD. */
export type CalendarDate = string;
/** Instant recorded as an ISO 8601 timestamp (JST offset). */
export type Instant = string;
/** Public page URL used as evidence or as a store identity. */
export type Url = string;

// ---------------------------------------------------------------------------
// Observations (4.1)
// ---------------------------------------------------------------------------

export const OBSERVATION_ITEM_IDS = [
  'E1', 'E2', 'E3',
  'M1', 'M2', 'M3',
  'D1', 'D2', 'D3', 'D4',
  'C1', 'C2', 'C3',
  'A1', 'A2', 'A3',
  'R1',
] as const;
export type ObservationItemId = (typeof OBSERVATION_ITEM_IDS)[number];

export const OBSERVATION_CATEGORIES = [
  'eligibility',
  'channel',
  'discovery',
  'selection',
  'action',
  'return',
] as const;
export type ObservationCategory = (typeof OBSERVATION_CATEGORIES)[number];

export const OBSERVATION_ITEM_CATEGORY: Readonly<Record<ObservationItemId, ObservationCategory>> = {
  E1: 'eligibility',
  E2: 'eligibility',
  E3: 'eligibility',
  M1: 'channel',
  M2: 'channel',
  M3: 'channel',
  D1: 'discovery',
  D2: 'discovery',
  D3: 'discovery',
  D4: 'discovery',
  C1: 'selection',
  C2: 'selection',
  C3: 'selection',
  A1: 'action',
  A2: 'action',
  A3: 'action',
  R1: 'return',
};

/** Three-valued answer as stored for a confirmed observation. */
export type TriStateAnswer = 'yes' | 'no';
/** Tri-state for display and storage: yes, no, or not yet confirmed. */
export type TriState = TriStateAnswer | 'unconfirmed';

export const MAIL_SOURCES = ['store_site', 'third_party_only', 'none'] as const;
/** M1: where the store's mail address is published. */
export type MailSource = (typeof MAIL_SOURCES)[number];

/** C2: number of owner replies among the latest 10 reviews. */
export type OwnerReplyCount = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

/** C3: review counts of comparison stores; one or more. Below comparisonMinimumCount (4.3) the selection axis falls back to C2. */
export type ComparisonCounts = readonly [number, ...number[]];

/** Value type of each observation item (4.1 "型"). */
export interface ObservationValueMap {
  E1: TriStateAnswer;
  E2: TriStateAnswer;
  E3: TriStateAnswer;
  M1: MailSource;
  M2: TriStateAnswer;
  M3: TriStateAnswer;
  D1: TriStateAnswer;
  D2: number;
  D3: TriStateAnswer;
  D4: CalendarDate;
  C1: number;
  C2: OwnerReplyCount;
  C3: ComparisonCounts;
  A1: TriStateAnswer;
  A2: TriStateAnswer;
  A3: TriStateAnswer;
  R1: TriStateAnswer;
}

/**
 * An observation is the triple value / evidenceUrl / observedOn, or unconfirmed.
 * Unconfirmed is a distinct status and is never read as a confirmed "no".
 */
export interface ConfirmedObservation<V> {
  readonly status: 'confirmed';
  readonly value: V;
  readonly evidenceUrl: Url;
  readonly observedOn: CalendarDate;
}

export interface UnconfirmedObservation {
  readonly status: 'unconfirmed';
}

export type Observation<V> = ConfirmedObservation<V> | UnconfirmedObservation;

/** All 17 items of a store's observations. Every item is present; each may be unconfirmed. */
export type ObservationSet = {
  readonly [K in ObservationItemId]: Observation<ObservationValueMap[K]>;
};

// ---------------------------------------------------------------------------
// Store and sender
// ---------------------------------------------------------------------------

export const INDUSTRIES = ['hair_salon', 'esthetic_salon', 'restaurant'] as const;
export type Industry = (typeof INDUSTRIES)[number];

export interface StoreIdentity {
  /** Normalized store URL (own site, else Google Maps store URL). */
  readonly normalizedUrl: Url;
  readonly tradeName: string;
  readonly industry: Industry;
  readonly municipality: string;
}

/** Sender information registered by the Owner (11.4, 4.6). */
export interface SenderProfile {
  readonly businessName: string;
  readonly addressOrSourceUrl: string;
  readonly contactUrl: string;
}

// ---------------------------------------------------------------------------
// Eligibility (4.2)
// ---------------------------------------------------------------------------

export const ELIGIBILITY_EXCLUSION_REASONS = [
  'stop_requested',
  'refused',
  'closed_or_long_leave',
  'solicitation_refused',
  'duplicate',
] as const;
export type ExclusionReason = (typeof ELIGIBILITY_EXCLUSION_REASONS)[number];

export type EligibilityItemId = 'E1' | 'E2' | 'E3';

export type EligibilityResult =
  | { readonly status: 'eligible' }
  | { readonly status: 'on_hold'; readonly unconfirmedItems: readonly [EligibilityItemId, ...EligibilityItemId[]] }
  | { readonly status: 'excluded'; readonly reason: ExclusionReason }
  | { readonly status: 'hq_route' };

// ---------------------------------------------------------------------------
// Diagnosis (4.3, 4.4, 4.5)
// ---------------------------------------------------------------------------

export const AXES = ['discovery', 'selection', 'action', 'return'] as const;
/** Axis of the diagnosis: discovery, selection, action, return. */
export type Axis = (typeof AXES)[number];

export const SEVERITIES = ['none', 'low', 'medium', 'high'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const AXIS_SEVERITIES = [...SEVERITIES, 'cannot_assess'] as const;
/** A severity, or cannot_assess when the required observations are not complete (distinct from none). */
export type AxisSeverity = (typeof AXIS_SEVERITIES)[number];

export interface AxisAssessment {
  readonly axis: Axis;
  readonly severity: AxisSeverity;
  /** Observation items of every rule that matched on this axis. */
  readonly evidence: readonly ObservationItemId[];
}

/**
 * decidedByPriority is set (true) only when the primary axis shares its severity with another candidate axis, so
 * the service priority order chose it (4.4 step 3). It is absent otherwise.
 */
export type Fit =
  | { readonly status: 'fit'; readonly primaryAxis: Axis; readonly decidedByPriority?: true }
  | { readonly status: 'not_fit'; readonly reason: 'minor_issue'; readonly primaryAxis: Axis; readonly decidedByPriority?: true }
  | { readonly status: 'not_fit'; readonly reason: 'no_candidate' };

export interface Diagnosis {
  readonly industry: Industry;
  readonly diagnosedOn: CalendarDate;
  /** Oldest observation date plus the validity period (4.5). */
  readonly validUntil: CalendarDate;
  readonly axes: { readonly [A in Axis]: AxisAssessment };
  readonly fit: Fit;
}

export interface ServiceOffering {
  readonly id: string;
  readonly axis: Axis;
  /** Lower number is higher priority among axes of equal severity. */
  readonly priority: number;
  readonly description: string;
}

export type ServiceCatalog = readonly ServiceOffering[];

// ---------------------------------------------------------------------------
// Channels (4.6)
// ---------------------------------------------------------------------------

export const CHANNELS = ['email', 'contact_form', 'instagram_dm', 'phone_visit'] as const;
export type Channel = (typeof CHANNELS)[number];

/** Channels that carry a written draft. Phone and visit use the meeting brief instead. */
export const DRAFT_CHANNELS = ['email', 'contact_form', 'instagram_dm'] as const;
export type DraftChannel = (typeof DRAFT_CHANNELS)[number];

export const CHANNEL_BLOCK_REASONS = [
  'mail_source_not_store_site',
  'mail_source_unconfirmed',
  'sender_profile_missing',
  'form_not_available',
  'form_unconfirmed',
  'dm_not_available',
  'dm_unconfirmed',
  'dm_reserved_for_first_contact',
  'solicitation_refused',
  'solicitation_unconfirmed',
] as const;
export type ChannelBlockReason = (typeof CHANNEL_BLOCK_REASONS)[number];

export type ChannelAvailability =
  | { readonly channel: Channel; readonly available: true }
  | { readonly channel: Channel; readonly available: false; readonly reason: ChannelBlockReason };

// ---------------------------------------------------------------------------
// Messages and claims (5.1 to 5.3)
// ---------------------------------------------------------------------------

/** One sentence of the message that rests on one observation item (5.2). */
export interface Claim {
  readonly sentence: string;
  readonly itemId: ObservationItemId;
  /** The figure stated in the sentence, or null when the sentence has no figure. */
  readonly figure: number | null;
}

export interface DraftResult {
  readonly body: string;
  readonly claims: readonly Claim[];
}

export const VALIDATION_RULES = [
  'claim_count',
  'evidence',
  'figures',
  'main_axis',
  'banned_phrase',
  'personal_info',
  'addressee',
  'sender_intro',
  'optional_reply',
  'opt_out_notice',
  'length',
] as const;
export type ValidationRule = (typeof VALIDATION_RULES)[number];

export const BANNED_PHRASE_CATEGORIES = [
  'guarantee',
  'review_manipulation',
  'fear_appeal',
  'rating_reference',
] as const;
export type BannedPhraseCategory = (typeof BANNED_PHRASE_CATEGORIES)[number];

export interface Violation {
  readonly rule: ValidationRule;
  /** Index into the claims list, when the violation concerns one claim. */
  readonly claimIndex?: number;
  /** Category of the banned phrase, when the rule is banned_phrase. */
  readonly bannedCategory?: BannedPhraseCategory;
  /**
   * Why an evidence violation was raised, when it is not the cited observation: the claim's sentence is not in the
   * text (deleted, changed or empty). Absent for an unknown or unconfirmed observation.
   */
  readonly reason?: 'sentence_missing';
}

export type ValidationResult =
  | { readonly sendable: true }
  | { readonly sendable: false; readonly violations: readonly [Violation, ...Violation[]] };

// ---------------------------------------------------------------------------
// Lead states and events (6.1, 6.2, 6.3)
// ---------------------------------------------------------------------------

export const LEAD_STATES = [
  'Candidate',
  'OnHold',
  'Excluded',
  'HQRoute',
  'NotFit',
  'Ready',
  'Contacted',
  'FollowedUp1',
  'FollowedUp2',
  'Dormant',
  'Replied',
  'Engaged',
  'MeetingSet',
  'MeetingDone',
  'Won',
  'Lost',
  'Declined',
  'Stopped',
] as const;
export type LeadState = (typeof LEAD_STATES)[number];

export const TERMINAL_LEAD_STATES = ['Excluded', 'HQRoute', 'Won', 'Lost', 'Declined', 'Stopped'] as const;
export type TerminalLeadState = (typeof TERMINAL_LEAD_STATES)[number];

export const LOST_REASONS = [
  'budget',
  'timing',
  'doubt_about_effect',
  'existing_vendor',
  'not_seen_as_issue',
  'other',
] as const;
/** Reason for a lost deal, shared by meeting outcomes and no-progress losses (8). */
export type LostReason = (typeof LOST_REASONS)[number];

export const MEETING_RESULTS = ['won', 'lost', 'continued'] as const;
export type MeetingResult = (typeof MEETING_RESULTS)[number];

export type MeetingOutcome =
  | { readonly result: 'won' }
  | { readonly result: 'lost'; readonly reason: LostReason }
  | { readonly result: 'continued'; readonly nextOn: CalendarDate };

export const REPLY_INTENTS = [
  'interested',
  'question',
  'considering',
  'decline',
  'stop',
  'auto_reply',
  'other',
] as const;
export type ReplyIntent = (typeof REPLY_INTENTS)[number];

export const REPLY_ACTIONS = [
  'halt_followups_confirm_stop',
  'classify_manually',
  'confirm_decline',
  'mark_engaged',
  'keep_followups',
] as const;
/** Outcome of the reply policy (7). */
export type ReplyAction = (typeof REPLY_ACTIONS)[number];

export const LEAD_EVENT_TYPES = [
  'observations_or_catalog_changed',
  'eligibility_evaluated',
  'diagnosed',
  'draft_validated',
  'draft_invalidated',
  'initial_sent',
  'follow_up_sent',
  'no_follow_up_possible',
  'no_reply_timeout',
  'reply_recorded',
  'reply_intent_confirmed',
  'decline_confirmed',
  'stop_requested',
  'stop_confirmed',
  'reengage_started',
  'meeting_scheduled',
  'meeting_held',
  'meeting_outcome',
  'no_progress_lost',
  'phone_visit_contacted',
] as const;
export type LeadEventType = (typeof LEAD_EVENT_TYPES)[number];

export type LeadEvent =
  | { readonly type: 'observations_or_catalog_changed' }
  | { readonly type: 'eligibility_evaluated'; readonly result: EligibilityResult }
  | { readonly type: 'diagnosed'; readonly fitStatus: 'fit' | 'not_fit' }
  | { readonly type: 'draft_validated' }
  /** The draft of a Ready lead was saved again and failed F5 (issue 99): the lead holds no sendable draft any more. */
  | { readonly type: 'draft_invalidated' }
  | { readonly type: 'initial_sent'; readonly channel: Channel; readonly sentOn: CalendarDate }
  | { readonly type: 'follow_up_sent'; readonly ordinal: 1 | 2; readonly channel: Channel; readonly sentOn: CalendarDate }
  | { readonly type: 'no_follow_up_possible' }
  | { readonly type: 'no_reply_timeout' }
  | { readonly type: 'reply_recorded'; readonly recordedOn: CalendarDate }
  | { readonly type: 'reply_intent_confirmed'; readonly intent: ReplyIntent }
  | { readonly type: 'decline_confirmed' }
  | { readonly type: 'stop_requested'; readonly source: 'opt_out_page' | 'reply_classification' }
  | { readonly type: 'stop_confirmed' }
  | { readonly type: 'reengage_started' }
  | { readonly type: 'meeting_scheduled'; readonly scheduledOn: CalendarDate }
  | { readonly type: 'meeting_held' }
  | { readonly type: 'meeting_outcome'; readonly outcome: MeetingOutcome }
  | { readonly type: 'no_progress_lost'; readonly reason: LostReason }
  /** First contact made by phone or visit (4.6): no written draft, so no draft validation comes before it. */
  | { readonly type: 'phone_visit_contacted'; readonly contactedOn: CalendarDate };

export const OPT_OUT_SOURCES = ['opt_out_page', 'reply_classification'] as const;
export type OptOutSource = (typeof OPT_OUT_SOURCES)[number];

/** Store-level stop ledger entry (6.3). Shared by all sales reps in the workspace. */
export interface OptOutEntry {
  readonly workspaceId: string;
  readonly storeUrl: Url;
  readonly source: OptOutSource;
  readonly createdAt: Instant;
}

export interface Lead {
  readonly id: string;
  readonly workspaceId: string;
  readonly storeUrl: Url;
  readonly repId: string;
  readonly state: LeadState;
  readonly lockUntil: CalendarDate | null;
  readonly nextDueOn: CalendarDate | null;
  readonly dormantCount: 0 | 1 | 2;
}

// ---------------------------------------------------------------------------
// Reply classification (7)
// ---------------------------------------------------------------------------

/**
 * Output of the reply classifier kept after the call. The reply body is never kept.
 * A rep's manual classification has model 'manual', no confidence and no stop probability, and is human confirmed.
 */
export interface ReplyClassification {
  readonly intent: ReplyIntent;
  readonly confidence: number | null;
  readonly stopProbability: number | null;
  readonly model: 'jev-1.13.0' | 'manual';
  readonly classifiedAt: Instant;
  readonly humanConfirmed: boolean;
}

// ---------------------------------------------------------------------------
// Meeting brief (8)
// ---------------------------------------------------------------------------

export const MEETING_CHECK_ITEMS = [
  'observations_match_current_state',
  'owner_sees_issue',
  'current_channels_and_budget',
  'decision_maker',
] as const;
export type MeetingCheckItem = (typeof MEETING_CHECK_ITEMS)[number];

export interface EvidenceRef {
  readonly itemId: ObservationItemId;
  readonly value: string;
  readonly evidenceUrl: Url;
  readonly observedOn: CalendarDate;
}

export interface MeetingBrief {
  readonly industry: Industry;
  readonly municipality: string;
  readonly primaryAxis: Axis;
  readonly primarySeverity: Severity;
  readonly primaryEvidence: readonly EvidenceRef[];
  readonly checkItems: readonly MeetingCheckItem[];
  /** Axes other than the primary one with severity medium or higher. */
  readonly secondaryAxes: readonly { readonly axis: Axis; readonly severity: Severity; readonly serviceable: boolean }[];
}

// ---------------------------------------------------------------------------
// Weekly report (9)
// ---------------------------------------------------------------------------

export interface WeeklyAggregates {
  readonly newLeads: number;
  /** Leads judged eligible in the week (Pipeline: Eligible). */
  readonly eligible: number;
  /** Leads judged fit in the week (Pipeline: Fit). */
  readonly fit: number;
  readonly excludedByReason: Readonly<Record<ExclusionReason, number>>;
  readonly hqRoute: number;
  readonly notFitByReason: Readonly<Record<'minor_issue' | 'no_candidate', number>>;
  /** Sends per channel, phone and visit included (requirements 9, 4.6). */
  readonly sentByChannel: Readonly<Record<Channel, number>>;
  readonly followUps: number;
  readonly repliesByIntent: Readonly<Record<ReplyIntent, number>>;
  readonly meetingsSet: number;
  readonly meetingsHeld: number;
  readonly outcomes: Readonly<Record<MeetingResult, number>>;
  readonly lostByReason: Readonly<Record<LostReason, number>>;
  readonly stopRequests: number;
  readonly declines: number;
  readonly leadsByState: Readonly<Record<LeadState, number>>;
  readonly primaryAxisCounts: Readonly<Record<Axis, number>>;
}

// ---------------------------------------------------------------------------
// Opt-out acknowledgement (10)
// ---------------------------------------------------------------------------

/** The opt-out page shows the same acknowledgement whether or not the token is valid. */
export const OPT_OUT_ACKNOWLEDGEMENT = 'accepted' as const;
export type OptOutAcknowledgement = typeof OPT_OUT_ACKNOWLEDGEMENT;
