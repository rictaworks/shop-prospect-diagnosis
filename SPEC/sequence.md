# Sequence diagrams (implemented flows)

Reverse-engineered from the code listed under Sources. Every message corresponds to a route, a function or an adapter call that exists. `Core` means the pure modules under `src/core`; `D1` is the database of [er.md](er.md).

- The Rep is the only role that writes lead data. An Owner reads.
- Every Rep action checks that the signed-in user is an active Rep of the workspace and that the request is same-origin, and answers 403 or 404 otherwise.
- The app never sends a message to a store. "Mark as sent" only records that the Rep sent it from their own account.
- There is no weekly Cron Trigger. The only cron is the daily one (see section 6); the weekly report is counted when the Rep opens the page and is stored when the Rep confirms it (section 5).

## 1. Lead registration, eligibility and fit

```mermaid
sequenceDiagram
    actor Rep
    participant App as App Worker
    participant Core
    participant D1

    Rep->>App: POST /workspaces/:id/leads/new (own-site or Maps URL, shop name, industry, municipality)
    App->>Core: resolveStoreUrl (normalized identity)
    App->>D1: registrationRefusal (stop ledger, duplicate lock)
    alt stopped or locked
        App-->>Rep: 409 form with reason
    else free
        App->>D1: registerLead (store, lead = Candidate, lock_until, opt-out token hash)
        App-->>Rep: redirect to lead detail
    end

    Rep->>App: POST .../leads/:leadId/observations (checklist: value, evidence URL, date, or unconfirmed)
    App->>Core: parseObservationInput (evidence URL policy, unconfirmed is never "no")
    App->>Core: evaluateLead
    Core->>Core: checkEligibility (F1: stop ledger, refused, closed or solicitation, duplicate lock, chain)
    Core->>Core: transitionLead eligibility_evaluated (Candidate to OnHold, Excluded or HQRoute)
    Core->>Core: diagnose (F2: axis severities, primary axis, service fit, valid_until)
    Core->>Core: transitionLead diagnosed (Candidate to NotFit when not fit)
    Core-->>App: lead, eligibility, diagnosis
    App->>D1: save observations, diagnosis (when valid), lead state and eligibility
    App->>D1: metric events (eligibility, fit, exclusion, observation time)
    App-->>Rep: redirect to lead detail (result, usable channels by evaluateChannels)
```

## 2. Draft, F5 check and contact record

```mermaid
sequenceDiagram
    actor Rep
    participant Browser as Browser script
    participant App as App Worker
    participant Gemini as Gemini API
    participant Core
    participant D1

    Rep->>Browser: choose channel, press draft button
    Browser->>App: POST .../draft/generate (X-Gemini-Key, X-Gemini-Model headers)
    App->>Core: evaluate lead, diagnosis validity, usable channels
    App->>D1: stop token (hash only, raw token for the stop URL)
    App->>Gemini: draft request (observations, diagnosis, services, sender, character limit)
    Gemini-->>App: body and claims
    App->>Core: ensureFixedElements (addressee line, stop URL, sender block)
    App->>Core: validateMessage (F5: deterministic rules in code, the AI output is never trusted)
    opt F5 fails
        App->>Gemini: one retry with the violation list
        Gemini-->>App: body and claims
        App->>Core: validateMessage again
    end
    App->>D1: createDraft (status active, ai_body, validation), violation metric events
    opt F5 passes and lead is Candidate
        App->>Core: transitionLead draft_validated (Candidate to Ready)
        App->>D1: update lead state
    end
    App-->>Browser: JSON drafted, usable or manual
    Browser-->>Rep: reload lead detail

    Rep->>App: POST .../draft/:draftId/save (edited body, claims)
    App->>Core: validateMessage
    App->>D1: updateUnsentDraft (and Ready when it passes)

    Rep->>App: POST .../draft/:draftId/sent (Rep sent it from their own account)
    App->>Core: validateMessage again (a failing text is refused with 422)
    App->>Core: transitionLead initial_sent or follow_up_sent (day gaps, diagnosis validity)
    App->>D1: one batch: draft sent_at and edit_ratio, contact_events, lead state and next_due_on
    App->>D1: metric events (sent, draft_edit_ratio)
    App-->>Rep: redirect to lead detail

    Rep->>App: POST .../contact/phone-visit (day only, no message)
    App->>Core: transitionLead phone_visit_contacted (Candidate or Ready to Contacted)
    App->>D1: one batch: contact_events, lead state
```

## 3. Reply and follow-up

```mermaid
sequenceDiagram
    actor Rep
    participant Browser as Browser script
    participant App as App Worker
    participant Jev as Jev API
    participant Core
    participant D1

    Note over Rep,D1: Follow-up: the daily job notifies, the Rep sends (section 6 and section 2)
    Rep->>App: POST .../draft/:draftId/sent (follow-up draft, 7 and 14 day gaps, at most two)
    App->>Core: transitionLead follow_up_sent (Contacted to FollowedUp1 to FollowedUp2)
    App->>D1: contact_events sent_follow_up, lead state, next_due_on

    Rep->>Browser: paste the store reply, press classify
    Browser->>App: POST .../reply/classify (JSON body, X-Jev-Key header)
    App->>Jev: reply text (this call only)
    Jev-->>App: intent, confidence, stop probability
    App->>Core: decideReplyAction (stop first, then low confidence, then intent)
    alt interested, question, considering
        App->>Core: transitionLead reply_recorded, reply_intent_confirmed (to Engaged)
    else stop suspected
        App->>Core: transitionLead reply_recorded, stop_requested (stays Replied, follow-ups halted)
    else decline, low confidence or other
        App->>Core: transitionLead reply_recorded (Replied, the Rep decides)
    else auto reply
        Note over App: nothing changes, follow-ups stay scheduled
    end
    App->>D1: reply_classifications (no reply text), contact_events reply_recorded, lead state
    App-->>Browser: JSON ok and action
    Browser-->>Rep: reload lead detail

    Rep->>App: POST .../reply/resolve (choice by hand) or POST .../stop
    App->>Core: transitionLead reply_intent_confirmed, decline_confirmed or stop handling
    App->>D1: lead state, opt_outs (decline, stop), reply_classifications (confirmed or manual row)
    App-->>Rep: redirect to lead detail
```

## 4. Stop by the store owner

```mermaid
sequenceDiagram
    actor Store as Store owner
    participant App as App Worker
    participant Turnstile as Cloudflare Turnstile
    participant Core
    participant D1

    Store->>App: GET /opt-out?token=...
    App-->>Store: form with Turnstile widget
    Store->>App: POST /opt-out (token, Turnstile response)
    App->>Turnstile: siteverify
    Turnstile-->>App: pass or fail (fail closed, 403)
    App->>Core: hashOptOutToken, processOptOut
    App->>D1: opt_outs (ledger first), lead to Stopped, metric event
    App->>D1: notifications to the Rep and every Owner (meeting cancel notice from MeetingSet)
    App-->>Store: same done page for every token (existence is not revealed)
```

## 5. Weekly report (Rep opens, summarizes, confirms)

```mermaid
sequenceDiagram
    actor Rep
    actor Owner
    participant Browser as Browser script
    participant App as App Worker
    participant Gemini as Gemini API
    participant Core
    participant D1

    Rep->>App: GET /workspaces/:id/weekly-report?week=YYYY-MM-DD
    App->>D1: weekly source rows (events, week-end lead states from lead_state_history)
    App->>Core: buildWeeklyReport (Monday 00:00 to next Monday 00:00 JST, counts only)
    App-->>Rep: draft table (never stored yet)

    Rep->>Browser: press summary button
    Browser->>App: POST .../weekly-report/summary (week, X-Gemini-Key and X-Gemini-Model headers)
    App->>Gemini: aggregate values only
    Gemini-->>App: summary text
    App->>Core: verifyWeeklySummary (every figure must match the counts)
    App-->>Browser: JSON summary, table_only or no_activity

    Rep->>App: POST .../weekly-report/confirm (week, summary text)
    App->>Core: isWeekEnded, verifyWeeklySummary again
    App->>D1: confirmWeeklyReport (one conditional write, status confirmed)
    App-->>Rep: redirect to the confirmed report

    Owner->>App: GET .../weekly-report (and ?rep=...&week=...)
    App->>D1: confirmed reports only
    App-->>Owner: landing and confirmed reports, drafts are never shown
```

## 6. Daily Cron Trigger (the only scheduled job)

The cron expression is `5 15 * * *` (every day at JST 00:05). The jobs run in a fixed order, each lead is isolated, and any failure ends the run with an explicit error after all jobs ran.

```mermaid
sequenceDiagram
    participant Cron as Cloudflare Cron Trigger
    participant App as App Worker handleScheduled
    participant Core
    participant D1

    Cron->>App: scheduled event (scheduledTime)
    App->>App: now, today in JST, loadRules
    App->>D1: lock_release: release locks of terminal leads, second Dormant, expired pre-contact locks
    App->>D1: follow_up_due: notification for Contacted or FollowedUp1 leads whose next_due_on came
    App->>Core: dormant: transitionLead no_reply_timeout or no_follow_up_possible
    App->>D1: Dormant state, next_due_on (second Dormant has none)
    App->>D1: diagnosis_expiry: notification for Candidate or Ready leads whose diagnosis ended
    App->>App: log run summary, throw ScheduledRunError when any lead or job failed
```

## 7. Session check and sign-out

Cookie-authenticated requests require a token with a `sid` and check `revoked_sessions`; revoked sessions do not authenticate, and a failed lookup causes an error. Sign-out records the `sid` and expiry only for a validly signed, unexpired token, then clears the cookie; otherwise it only clears the cookie, and expired rows are deleted when the next sign-out is recorded.

```mermaid
sequenceDiagram
    actor User
    participant App as App Worker
    participant D1

    Note over User,D1: With APP_ENV=development no cookie is read, the fixed development user is signed in
    User->>App: request with the session cookie (page or JSON route)
    App->>App: verify signature and expiry, require sub and sid
    App->>D1: is the sid in revoked_sessions
    alt valid and not revoked
        App-->>User: the requested page or JSON
    else missing, invalid or revoked
        App-->>User: redirect to /login
    end

    User->>App: POST /logout (same-origin, otherwise 403 and nothing is written)
    opt the cookie holds a validly signed, unexpired token with a sid
        App->>D1: one batch: delete expired rows, record sid and expiry
    end
    App-->>User: clear the cookie, redirect to /login
```

## Sources

- `src/app/index.tsx`, `src/app/scheduled.ts`, `wrangler.toml` (Workers, cron expression)
- `src/app/routes/leads.ts` (registration), `src/app/routes/lead-detail.ts` (observations)
- `src/core/url.ts`, `src/core/observation-input.ts`, `src/core/lead-evaluation.ts`, `src/core/eligibility.ts`, `src/core/diagnose.ts`, `src/core/channels.ts`
- `src/app/routes/lead-draft.ts`, `src/app/routes/ai-draft.ts`, `src/app/adapters/gemini.ts`, `src/core/validate.ts`, `src/core/draft-text.ts`
- `src/app/routes/lead-reply.ts`, `src/app/adapters/jev.ts`, `src/core/reply-policy.ts`, `src/core/lead-state.ts`
- `src/app/static/byok-client.ts` (Browser script, key headers)
- `src/app/routes/opt-out.ts`, `src/app/adapters/turnstile.ts`, `src/core/opt-out.ts`
- `src/app/routes/weekly-report.ts`, `src/app/routes/ai-summary.ts`, `src/app/adapters/d1/weekly-source.ts`, `src/core/weekly-report.ts`
- `src/app/jobs/lock-release.ts`, `src/app/jobs/follow-up-due.ts`, `src/app/jobs/dormant.ts`, `src/app/jobs/diagnosis-expiry.ts`
- `src/app/routes/auth.ts`, `src/app/auth/session.ts`, `src/app/auth/token.ts`, `src/app/adapters/d1/revoked-sessions.ts`, `migrations/0012_revoked_sessions.sql`
