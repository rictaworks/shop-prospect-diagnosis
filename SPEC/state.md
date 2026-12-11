# Lead state transitions

Reverse-engineered from the state machine in `src/core/lead-state.ts` (`transitionLead`, function `stepFor`) and the state list in `src/core/types.ts` (`LEAD_STATES`, 18 states; `TERMINAL_LEAD_STATES`). The design is requirements 6.1 to 6.3 and 16 in [requirements.md](../requirements.md).

- `transitionLead` is pure. Any pair of state and event not drawn below throws `LeadTransitionError` (`invalid_transition`); a lead in a terminal state throws `terminal_state` for every event.
- Terminal states: Excluded, HQRoute, Won, Lost, Declined, Stopped. Reaching one releases the duplicate lock and the lead is added to the stop ledger when it is Stopped or Declined.
- Dormant is not terminal in the code: the second Dormant (`dormant_count` 2) has no due date and cannot be re-engaged (`reengage_started` needs `dormant_count` 1), but a stop request is still accepted.
- A stop request from the public stop page (`stop_requested` with source `opt_out_page`) is accepted from every non-terminal state, not only from the states drawn with an arrow in the diagram. This is drawn once as a note to keep the diagram readable.
- Ready means a sendable draft exists (requirements 6.1). When the draft of a Ready lead is written again and fails F5 (a saved edit, an AI draft that failed twice, a new hand-written starting text, or a text refused by mark as sent), the text is kept and `draft_invalidated` moves the lead back to Candidate. The route writes the state only while the stored state is still Ready (`updateLeadStatusIfState`), so a lead moved by another actor in the meantime is not overwritten. A passing text then moves it to Ready again with `draft_validated` (issue 99).
- A stop found by reply classification (`stop_requested` with source `reply_classification`) keeps the lead in Replied and halts the follow-ups until the Rep confirms (`stop_confirmed`).
- Date rules (JST calendar days, values from `config/rules.json`): follow-up 1 at least 7 days after the first contact, follow-up 2 at least 14 days after follow-up 1, Dormant 14 days after no reply, re-engagement 90 days after the first Dormant.

```mermaid
stateDiagram-v2
    [*] --> Candidate : registered (POST leads/new)

    Candidate --> OnHold : eligibility_evaluated on_hold
    Candidate --> Excluded : eligibility_evaluated excluded
    Candidate --> HQRoute : eligibility_evaluated hq_route
    OnHold --> Candidate : eligibility_evaluated eligible or observations_or_catalog_changed
    Candidate --> NotFit : diagnosed not_fit
    NotFit --> Candidate : observations_or_catalog_changed

    Candidate --> Ready : draft_validated
    Ready --> Candidate: draft failed F5 (draft_invalidated)
    Ready --> Contacted : initial_sent
    Candidate --> Contacted : phone_visit_contacted
    Ready --> Contacted : phone_visit_contacted

    Contacted --> FollowedUp1 : follow_up_sent 1
    FollowedUp1 --> FollowedUp2 : follow_up_sent 2
    Contacted --> Dormant : no_follow_up_possible
    FollowedUp2 --> Dormant : no_reply_timeout
    Dormant --> Candidate : reengage_started (first Dormant only)

    Contacted --> Replied : reply_recorded
    FollowedUp1 --> Replied : reply_recorded
    FollowedUp2 --> Replied : reply_recorded
    Replied --> Replied : stop_requested from reply classification
    Replied --> Engaged : reply_intent_confirmed interested, question or considering
    Replied --> Declined : decline_confirmed
    Replied --> Stopped : stop_confirmed

    Engaged --> MeetingSet : meeting_scheduled
    Engaged --> Lost : no_progress_lost
    MeetingSet --> MeetingDone : meeting_held
    MeetingDone --> Won : meeting_outcome won
    MeetingDone --> Lost : meeting_outcome lost
    MeetingDone --> MeetingSet : meeting_outcome continued

    Excluded --> [*]
    HQRoute --> [*]
    Won --> [*]
    Lost --> [*]
    Declined --> [*]
    Stopped --> [*]

    note right of Stopped
        stop_requested from the stop page
        moves any non-terminal state to Stopped
    end note
```

## Events and the code that raises them

| Event | Raised by |
|---|---|
| `eligibility_evaluated`, `diagnosed`, `observations_or_catalog_changed` | `evaluateLead` and `applyServiceFitChange` in `src/core/lead-evaluation.ts`, called from `src/app/routes/lead-detail.ts` and `src/app/settings/service-fit.ts` (service definition change) |
| `draft_validated`, `draft_invalidated`, `initial_sent`, `follow_up_sent`, `phone_visit_contacted`, `reengage_started` | `src/app/routes/lead-draft.ts` |
| `reply_recorded`, `reply_intent_confirmed`, `decline_confirmed`, `stop_requested` (reply), `stop_confirmed` | `src/app/routes/lead-reply.ts` |
| `stop_requested` (stop page) | `processOptOut` in `src/core/opt-out.ts`, called from `src/app/routes/opt-out.ts` |
| `meeting_scheduled`, `meeting_held`, `meeting_outcome`, `no_progress_lost` | `src/app/routes/lead-meeting.ts` |
| `no_reply_timeout`, `no_follow_up_possible` | `src/app/jobs/dormant.ts` (daily Cron Trigger) |

## Sources

- `src/core/lead-state.ts` (transitions, errors, duplicate lock, JST day arithmetic)
- `src/core/types.ts` (`LEAD_STATES`, `TERMINAL_LEAD_STATES`, `LeadEvent`)
- `src/core/lead-evaluation.ts`, `src/core/opt-out.ts`
- `src/app/routes/lead-detail.ts`, `src/app/routes/lead-draft.ts`, `src/app/routes/lead-reply.ts`, `src/app/routes/lead-meeting.ts`, `src/app/routes/opt-out.ts`, `src/app/settings/service-fit.ts`
- `src/app/jobs/dormant.ts`
- `migrations/0011_lead_state_history.sql` (each state change is also written to `lead_state_history`)
