# Data flow diagram (implemented system)

Reverse-engineered from the code listed under Sources. The notation is a Mermaid flowchart: rectangles are external entities, rounded boxes are processes, cylinders are data stores. Only flows that exist in the code are drawn.

- Two Workers share one D1 database: the App Worker (Owner, Rep, store owner) and the admin Worker (developer, read-only). A third Worker serves the static public site (Workers Static Assets, no script, no D1); the App Worker only links to it (product page and manual) through `SITE_BASE_URL`, the product page URL, and exchanges no data with it.
- AI keys (Gemini, Jev) never reach the database. The browser holds them in `localStorage` and sends one key per call in a request header; the Worker uses it for that call only (requirements 11.3).
- The app never sends a message to a store. The Rep sends it from their own account and records it afterwards.
- A reply body is sent to Jev for one classification and is not stored (no reply-body column exists, see [er.md](er.md)).

## Level 0: context

```mermaid
flowchart LR
    owner["Owner"]
    rep["Sales rep"]
    store["Store owner"]
    dev["Admin developer"]
    google["Google sign-in"]
    turnstile["Cloudflare Turnstile"]
    gemini["Gemini API"]
    jev["Jev API"]
    access["Cloudflare Access"]
    logs["Workers log store"]

    system(("Shop prospect diagnosis<br/>App Worker + Admin Worker"))

    owner -->|"settings, invitations, read-only views"| system
    rep -->|"stores, observations, records, keys in headers"| system
    store -->|"stop request"| system
    dev -->|"audit and incident requests"| system
    system -->|"pages, diagnosis, draft, weekly report"| owner
    system -->|"pages, diagnosis, draft, reply decision"| rep
    system -->|"stop confirmation page"| store
    system -->|"audit counts, log timeline"| dev
    system <-->|"authorization code, ID token"| google
    system <-->|"token check"| turnstile
    system <-->|"draft text, summary text"| gemini
    system <-->|"reply intent"| jev
    access -->|"signed JWT header"| system
    system -->|"log query"| logs
    logs -->|"structured log lines"| system
```

## Level 1: processes and data stores

```mermaid
flowchart TB
    rep["Sales rep"]
    owner["Owner"]
    store["Store owner"]
    dev["Admin developer"]
    gemini["Gemini API"]
    jev["Jev API"]
    google["Google sign-in"]
    turnstile["Cloudflare Turnstile"]
    logs["Workers log store"]

    p1("P1 Sign in and out, workspaces, members, invitations")
    p2("P2 Register lead and save observations")
    p3("P3 Judge: eligibility, diagnosis, channels")
    p4("P4 Draft, F5 check, record send")
    p5("P5 Reply classification and stop")
    p6("P6 Meeting records")
    p7("P7 Weekly report")
    p8("P8 Daily jobs by Cron Trigger")
    p9("P9 Stop-contact page")
    p10("P10 Admin audit and incident lookup")
    p11("P11 Settings: service definition, sender, banned phrases")

    d1[("D1 database<br/>users, workspaces, memberships, leads, observations,<br/>diagnoses, drafts, contact_events, reply_classifications,<br/>meetings, opt_outs, weekly_reports, metric_events,<br/>notifications, lead_state_history, ...")]
    cfg[("config/rules.json<br/>config/banned-phrases.json")]

    rep --> p1
    owner --> p1
    p1 <-->|"ID token"| google
    p1 <--> d1

    owner --> p11
    p11 <--> d1
    p11 -->|"service change: NotFit and Candidate leads judged again"| p3

    rep -->|"store URLs, checklist"| p2
    p2 --> d1
    p2 --> p3
    p3 --> d1
    cfg --> p3

    rep -->|"channel, edits, Gemini key and model in headers"| p4
    p4 <-->|"draft request, draft text"| gemini
    p4 <--> d1
    cfg --> p4

    rep -->|"pasted reply, Jev key in header"| p5
    p5 <-->|"reply text, intent"| jev
    p5 <--> d1

    rep --> p6
    p6 <--> d1

    rep -->|"confirm, Gemini key and model in headers"| p7
    owner -->|"read confirmed reports"| p7
    p7 <-->|"counts only, summary text"| gemini
    p7 <--> d1

    p8 <--> d1

    store -->|"token, Turnstile response"| p9
    p9 <-->|"verify"| turnstile
    p9 --> d1

    dev -->|"stops, incidents"| p10
    p10 -->|"counts by source and day"| d1
    p10 <-->|"log query"| logs
```

## Data stores

| Store | Content | Source |
|---|---|---|
| D1 database | All tables of [er.md](er.md). Shared by the App Worker and the admin Worker (`DB` binding in both wrangler files) | `migrations/`, `wrangler.toml`, `wrangler.admin.toml` |
| `config/rules.json`, `config/banned-phrases.json` | Thresholds, day gaps, message limits and default banned phrases, bundled into the Worker at build time | `src/core/config.ts`, `src/app/drafts/support.ts` |
| Browser `localStorage` | Personal Gemini key, Gemini model and Jev key. Never sent except as one request header per call | `src/app/static/byok-client.ts`, `src/app/byok/keys.ts` |

## Sources

- `src/app/index.tsx` (route mounting, Workers)
- `src/app/routes/auth.ts`, `src/app/routes/workspace.ts`, `src/app/routes/invite.ts` (P1)
- `src/app/routes/settings.ts`, `src/app/settings/service-fit.ts` (P11)
- `src/app/routes/leads.ts`, `src/app/routes/lead-detail.ts`, `src/core/lead-evaluation.ts` (P2, P3)
- `src/app/routes/lead-draft.ts`, `src/app/routes/ai-draft.ts`, `src/app/adapters/gemini.ts`, `src/core/validate.ts` (P4)
- `src/app/routes/lead-reply.ts`, `src/app/adapters/jev.ts`, `src/core/reply-policy.ts` (P5)
- `src/app/routes/lead-meeting.ts` (P6)
- `src/app/routes/weekly-report.ts`, `src/app/routes/ai-summary.ts`, `src/app/adapters/d1/weekly-source.ts`, `src/core/weekly-report.ts` (P7)
- `src/app/scheduled.ts`, `src/app/jobs/` (P8)
- `src/app/routes/opt-out.ts`, `src/app/adapters/turnstile.ts`, `src/core/opt-out.ts` (P9)
- `src/admin/index.ts`, `src/admin/access.ts`, `src/admin/routes/stops.ts`, `src/admin/routes/incidents.ts`, `src/admin/logs/workers-logs.ts` (P10)
- `wrangler.toml`, `wrangler.admin.toml` (Workers, D1 binding, cron), `wrangler.site.toml`, `site/` (static site Worker), `src/app/site-links.ts` (link base)
