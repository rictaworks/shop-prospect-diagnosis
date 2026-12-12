# ER diagram (implemented schema)

Reverse-engineered from `migrations/0001_init.sql`, `migrations/0002_meeting_next_on.sql`, `migrations/0003_notifications.sql`, `migrations/0004_invitations.sql`, `migrations/0005_notifications_recipient_unique.sql`, `migrations/0006_banned_phrases.sql`, `migrations/0007_weekly_retroactive.sql`, `migrations/0008_reply_manual_classification.sql`, `migrations/0009_draft_ai_body.sql`, `migrations/0010_workspace_store_profiles.sql`, `migrations/0011_lead_state_history.sql` and `migrations/0012_revoked_sessions.sql` (D1 / SQLite), applied in that order. The design is in [requirements.md](../requirements.md) section 12.

- Timestamps are ISO 8601 text in JST; dates are `YYYY-MM-DD`.
- No email, phone, reply body or free-text column exists (requirements 11.4). Reply text is classified and discarded.
- Shop identity fields (trade name, industry, municipality) are stored per workspace in `workspace_store_profiles` (0010); the shared `stores` row keeps only the normalized URL for new stores.
- `lead_state_history` (0011) keeps one row per lead state change, written in the same batch as the lead update; the weekly report reads the state at the end of the week from it.
- `revoked_sessions` (0012) stores the `sid` and `expires_at` of signed-out sessions to prevent cookie reuse; expired rows are deleted when the next sign-out is recorded, with no scheduled job.
- Enumerations are enforced with CHECK constraints (lead states, roles, axes, channels, intents, and so on).

```mermaid
erDiagram
    users ||--o{ memberships : has
    workspaces ||--o{ memberships : has
    workspaces ||--o{ service_offerings : defines
    workspaces ||--|| sender_profiles : has
    workspaces ||--o{ leads : owns
    workspaces ||--o{ opt_outs : keeps
    workspaces ||--o{ weekly_reports : produces
    stores ||--o{ leads : targeted_by
    workspaces ||--o{ workspace_store_profiles : describes
    stores ||--o{ workspace_store_profiles : described_in
    stores ||--o{ opt_outs : listed_in
    users ||--o{ leads : assigned
    users ||--o{ weekly_reports : writes
    leads ||--o{ observations : has
    leads ||--o{ lead_state_history : records
    leads ||--o{ diagnoses : has
    leads ||--o{ drafts : has
    leads ||--o{ contact_events : has
    leads ||--o{ reply_classifications : has
    leads ||--o{ meetings : has
    leads ||--o{ metric_events : emits
    leads ||--o{ notifications : notifies
    workspaces ||--o{ notifications : scopes
    users ||--o{ notifications : receives
    workspaces ||--o{ invitations : invites
    users ||--o{ invitations : creates
    workspaces ||--o{ workspace_banned_phrases : bans
    users ||--o{ workspace_banned_phrases : adds

    users {
        text sub PK
        text display_name
    }
    workspaces {
        text id PK
        text name
        text created_at
    }
    memberships {
        text id PK
        text workspace_id FK
        text user_sub FK
        text role "Owner or Rep"
        text joined_at
        text left_at "NULL while active; unique per workspace and user while active"
    }
    service_offerings {
        text id PK
        text workspace_id FK
        text axis "discovery, selection, action, repeat; unique per workspace"
        int priority
        text description
    }
    sender_profiles {
        text workspace_id PK, FK
        text business_name
        text address_or_url
        text contact_url
    }
    stores {
        text normalized_url PK
        text trade_name "NULL for stores registered after 0010; see workspace_store_profiles"
        text industry "same"
        text municipality "same"
    }
    workspace_store_profiles {
        text workspace_id PK, FK
        text store_url PK, FK
        text trade_name
        text industry
        text municipality
    }
    leads {
        text id PK
        text workspace_id FK
        text store_url FK
        text rep_sub FK
        text state "18 states of 6.1"
        text eligibility "eligible, on_hold, excluded, hq_route; NULL before check"
        text lock_until
        text next_due_on
        int dormant_count "0 to 2"
        text optout_token_hash "unique"
        text recorded_at "UTC instant of registration"
        text eligibility_at "UTC instant of the last eligibility result; NULL before check"
    }
    observations {
        text id PK
        text lead_id FK
        text item_id "E1 to R1; unique with lead_id"
        text value
        text evidence_url
        text observed_on
    }
    diagnoses {
        text id PK
        text lead_id FK
        text axis_severities
        text primary_axis "NULL or one of the four axes"
        text fit "fit, not_fit_low, not_fit_unresolvable"
        text valid_until
        text created_at
    }
    drafts {
        text id PK
        text lead_id FK
        text channel "email, contact_form, instagram_dm, phone_visit"
        text body
        text claims
        text validation
        real edit_ratio "0 to 1"
        text sent_at
        text status "active, voided (set when the service definition changes before sending, or a newer draft replaces it)"
        text ai_body "AI-generated text, the baseline of edit_ratio; NULL for a hand-written draft"
    }
    contact_events {
        text id PK
        text lead_id FK
        text kind "sent_initial, sent_follow_up, reply_recorded"
        text channel "NULL or one of the four channels"
        text occurred_on "date the rep says it happened (may be in the past)"
        text recorded_at "UTC instant it was entered; used for retroactive records"
    }
    reply_classifications {
        text id PK
        text lead_id FK
        text intent "7 intents of section 7"
        real confidence "0 to 1, NULL for a manual row"
        real stop_probability "0 to 1, NULL for a manual row"
        text model "jev-1.13.0, or manual when the rep classified by hand"
        int human_confirmed "0 or 1"
        text classified_at
    }
    meetings {
        text id PK
        text lead_id FK
        text scheduled_on
        text outcome "NULL, won, lost, continued"
        text lost_reason "NULL or one of the six reasons"
        text next_on "NULL or YYYY-MM-DD, set when outcome is continued"
        text recorded_at "UTC instant the meeting was entered"
        text outcome_recorded_at "UTC instant the outcome was entered; NULL until then"
    }
    opt_outs {
        text workspace_id PK, FK
        text store_url PK, FK
        text source "opt_out_page or reply"
        text created_at
    }
    weekly_reports {
        text id PK
        text workspace_id FK
        text rep_sub FK
        text week_start "unique per workspace and rep"
        text aggregates
        text narrative "NULL when no summary"
        text status "draft or confirmed"
        text confirmed_at "UTC instant of confirmation; set once by a conditional write"
        int retroactive_recorded "retroactive records counted in this report"
    }
    metric_events {
        text id PK
        text lead_id FK
        text name
        text payload
        text occurred_at
    }
    notifications {
        text id PK
        text workspace_id FK
        text user_sub FK
        text kind "follow_up_due, diagnosis_expired, opt_out_received or meeting_cancel_required"
        text lead_id FK
        text due_on "UNIQUE with lead_id, kind and user_sub"
        text created_at
        text read_at "NULL while unread"
    }
    invitations {
        text id PK
        text workspace_id FK
        text role "Rep"
        text token_hash "UNIQUE; SHA-256 hex of the token, the token itself is never stored"
        text created_by FK
        text created_at
        text expires_at
        text used_at "NULL until accepted; set together with used_by"
        text used_by FK
    }
    lead_state_history {
        text id PK
        text lead_id FK
        text state "one of the 18 lead states"
        text changed_at "UTC instant of the change; baseline rows of existing leads are dated 1970-01-01"
    }
    workspace_banned_phrases {
        text workspace_id PK, FK
        text phrase PK "1 to 200 characters; default phrases stay in config/banned-phrases.json"
        text created_by FK
        text created_at
    }
    revoked_sessions {
        text sid PK
        int expires_at "exp of the signed-out token, seconds since the Unix epoch"
    }
```

## Sources

- `migrations/0001_init.sql`
- `migrations/0002_meeting_next_on.sql`
- `migrations/0003_notifications.sql`
- `migrations/0004_invitations.sql`
- `migrations/0005_notifications_recipient_unique.sql`
- `migrations/0006_banned_phrases.sql`
- `migrations/0007_weekly_retroactive.sql`
- `migrations/0008_reply_manual_classification.sql`
- `migrations/0009_draft_ai_body.sql`
- `migrations/0010_workspace_store_profiles.sql`
- `migrations/0011_lead_state_history.sql`
- `migrations/0012_revoked_sessions.sql`
- `src/core/types.ts` (`LEAD_STATES`)
