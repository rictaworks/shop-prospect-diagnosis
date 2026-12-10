# Class and module diagram of `src/core`

Reverse-engineered from `src/core`. The domain core is made of pure functions and plain data types: it has no Workers, D1, Hono or network code and no module-level mutable state (checked by `test/conventions/repository.test.ts`). The only classes are the error types and one private helper of the config loader. External AI services are reached through the three port interfaces in `ports.ts`; the adapters under `src/app/adapters` implement them.

Notation: `<<module>>` is a file of exported functions, `<<type>>` is a data interface, `<<port>>` is an interface implemented outside the core. Arrows from a module show the types it reads or returns and the other core modules it calls.

## Data types (`types.ts`) and errors

```mermaid
classDiagram
    class Lead {
        <<type>>
        +string id
        +string workspaceId
        +string storeUrl
        +string repId
        +LeadState state
        +string lockUntil
        +string nextDueOn
        +int dormantCount
    }
    class LeadEvent {
        <<type>>
        +string type
    }
    class EligibilityResult {
        <<type>>
        +string status
    }
    class Diagnosis {
        <<type>>
        +AxisAssessment axes
        +string validUntil
    }
    class DraftResult {
        <<type>>
        +string body
        +Claim claims
    }
    class MeetingBrief {
        <<type>>
    }
    class WeeklyAggregates {
        <<type>>
    }
    class OptOutEntry {
        <<type>>
        +string workspaceId
        +string storeUrl
        +OptOutSource source
        +string createdAt
    }
    class Error
    class ConfigError
    class DiagnoseError
    class LeadTransitionError {
        +code
        +state
        +eventType
    }
    class MeetingBriefError
    class StoreUrlError
    class WeeklyReportError

    Error <|-- ConfigError
    Error <|-- DiagnoseError
    Error <|-- LeadTransitionError
    Error <|-- MeetingBriefError
    Error <|-- StoreUrlError
    Error <|-- WeeklyReportError
    LeadEvent --> EligibilityResult : eligibility_evaluated
```

## Modules and ports

```mermaid
classDiagram
    class config {
        <<module>>
        +loadRules(raw) Rules
        +loadBannedPhrases(raw) BannedPhraseConfig
    }
    class url {
        <<module>>
        +normalizeStoreUrl(raw) Url
        +resolveStoreUrl(sources) Url
    }
    class evidence_url {
        <<module>>
        +checkEvidenceUrl(raw, policy)
        +ownHostOf(normalizedUrl)
    }
    class observation_input {
        <<module>>
        +parseObservationInput(raw, ctx)
        +rawObservationsFromForm(form)
        +observationSetToInput(set)
    }
    class eligibility {
        <<module>>
        +checkEligibility(input) EligibilityResult
        +eligibilityChecks(input)
    }
    class diagnose {
        <<module>>
        +diagnose(input) DiagnoseOutcome
    }
    class channels {
        <<module>>
        +evaluateChannels(input) ChannelEvaluation
    }
    class lead_evaluation {
        <<module>>
        +evaluateLead(input) LeadEvaluation
        +applyServiceFitChange(input) Lead
    }
    class lead_state {
        <<module>>
        +transitionLead(lead, event, context) LeadTransitionResult
        +isDuplicateLockActive(lead, now)
        +registrationLockUntil(day, rules)
        +toJstCalendarDate(now)
    }
    class draft_text {
        <<module>>
        +editRatio(original, edited)
        +ensureFixedElements(body, channel, sender, url)
        +manualSkeleton(...)
    }
    class validate {
        <<module>>
        +validateMessage(draft, context, rules, bannedPhrases)
    }
    class reply_policy {
        <<module>>
        +decideReplyAction(output, thresholds) ReplyAction
    }
    class opt_out {
        <<module>>
        +generateOptOutToken(rules, randomBytes)
        +hashOptOutToken(token)
        +processOptOut(input) OptOutOutcome
    }
    class meeting_brief {
        <<module>>
        +buildMeetingBrief(input) MeetingBrief
    }
    class weekly_report {
        <<module>>
        +buildWeeklyReport(input) WeeklyReport
        +verifyWeeklySummary(summary, aggregates, limits)
        +jstWeekStart(instant)
        +isWeekEnded(weekStart, now)
    }
    class MessageDrafter {
        <<port>>
        +draft(request, credential) AiResult
    }
    class ReplyClassifier {
        <<port>>
        +classify(replyText, credential) AiResult
    }
    class WeeklyNarrativeWriter {
        <<port>>
        +summarize(aggregates, credential) AiResult
    }
    class GeminiAdapter {
        <<adapter>>
    }
    class JevReplyClassifier {
        <<adapter>>
    }

    lead_evaluation ..> eligibility : checkEligibility
    lead_evaluation ..> diagnose : diagnose
    lead_evaluation ..> lead_state : transitionLead
    lead_evaluation ..> Lead
    lead_state ..> Lead
    lead_state ..> LeadEvent
    lead_state ..> LeadTransitionError
    opt_out ..> lead_state : stop_requested
    opt_out ..> OptOutEntry
    channels ..> eligibility : triStateOf
    diagnose ..> Diagnosis
    diagnose ..> DiagnoseError
    channels ..> Diagnosis
    meeting_brief ..> Diagnosis
    meeting_brief ..> MeetingBrief
    validate ..> DraftResult
    validate ..> diagnose : daysBetween, median
    reply_policy ..> ReplyClassifier : output of
    weekly_report ..> WeeklyAggregates
    config ..> ConfigError
    url ..> StoreUrlError
    MessageDrafter <|.. GeminiAdapter
    WeeklyNarrativeWriter <|.. GeminiAdapter
    ReplyClassifier <|.. JevReplyClassifier
```

`GeminiAdapter` is a type alias for `MessageDrafter & WeeklyNarrativeWriter` created by `createGeminiAdapter`; `JevReplyClassifier` is a class.

## Sources

- `src/core/types.ts`, `src/core/ports.ts`
- `src/core/config.ts`, `src/core/url.ts`, `src/core/evidence-url.ts`, `src/core/observation-input.ts`
- `src/core/eligibility.ts`, `src/core/diagnose.ts`, `src/core/channels.ts`, `src/core/lead-evaluation.ts`
- `src/core/lead-state.ts`, `src/core/opt-out.ts`, `src/core/reply-policy.ts`
- `src/core/draft-text.ts`, `src/core/validate.ts`, `src/core/meeting-brief.ts`, `src/core/weekly-report.ts`
- `src/app/adapters/gemini.ts`, `src/app/adapters/jev.ts` (adapters of the ports)
