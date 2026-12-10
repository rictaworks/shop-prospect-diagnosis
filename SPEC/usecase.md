# Use cases by role

Reverse-engineered from the routes and the role checks in the code. Mermaid has no use case diagram type, so this is a flowchart: stadium shapes are actors and rounded boxes are use cases. A use case appears only when a route for it exists in `src/app` or `src/admin`.

Roles:

- Owner and Rep are the two workspace roles (`memberships.role`, see [er.md](er.md)). The user who creates a workspace becomes its Owner; Reps join through an invitation link created by an Owner. Any signed-in user can create a workspace, switch workspace and read the AI provider terms pages.
- Admin developer uses the separate admin Worker behind Cloudflare Access. There is no sign-in on the admin Worker itself.
- Store owner is not a user of the system: they only open the stop page from the link in a message a Rep sent.
- Reps write lead data; Owners read it (a Rep sees own leads, an Owner sees all). The app never sends a message to a store.

## Owner and Rep

```mermaid
flowchart LR
    owner(["Owner"])
    rep(["Sales rep"])

    subgraph common["Any signed-in user"]
        uc1("Sign in with Google, sign out")
        uc2("Create and switch workspace")
        uc3("Accept an invitation")
        uc4("Keep personal AI keys in the browser")
        uc5("Read AI provider terms")
        uc6("Read dashboard: key figures, follow-ups, notifications")
        uc7("List leads and read lead detail")
    end

    subgraph ownerOnly["Owner"]
        uc10("Define services, sender profile and banned phrases")
        uc11("Create invitation links and remove Reps")
        uc12("Read confirmed weekly reports of Reps")
    end

    subgraph repOnly["Sales rep"]
        uc20("Register a lead from a store URL")
        uc21("Save observations: eligibility, diagnosis, usable channels")
        uc22("Draft a message with Gemini or by hand, run F5 check")
        uc23("Record a message sent from own account")
        uc24("Record phone or visit contact")
        uc25("Re-engage a Dormant lead after 90 days")
        uc26("Paste a reply and classify it with Jev")
        uc27("Decide the reply outcome by hand, or stop contact")
        uc28("Schedule, hold and record a meeting and its outcome")
        uc29("Record a lost lead with no progress")
        uc30("Open weekly report, generate summary with Gemini, confirm")
    end

    owner --> uc1
    owner --> uc2
    owner --> uc3
    owner --> uc4
    owner --> uc5
    owner --> uc6
    owner --> uc7
    owner --> uc10
    owner --> uc11
    owner --> uc12

    rep --> uc1
    rep --> uc2
    rep --> uc3
    rep --> uc4
    rep --> uc5
    rep --> uc6
    rep --> uc7
    rep --> uc20
    rep --> uc21
    rep --> uc22
    rep --> uc23
    rep --> uc24
    rep --> uc25
    rep --> uc26
    rep --> uc27
    rep --> uc28
    rep --> uc29
    rep --> uc30

    uc22 -. "includes" .-> uc4
    uc26 -. "includes" .-> uc4
    uc30 -. "includes" .-> uc4
    uc23 -. "includes" .-> uc22
```

## Admin developer and store owner

```mermaid
flowchart LR
    dev(["Admin developer"])
    store(["Store owner"])

    subgraph admin["Admin Worker, protected by Cloudflare Access, read-only"]
        uc40("Audit the stop list: counts by day and source")
        uc41("Look up an incident: recent errors, timeline of one request ID")
    end

    subgraph publicPage["App Worker, no sign-in"]
        uc50("Stop contact with one button, Turnstile checked")
    end

    dev --> uc40
    dev --> uc41
    store --> uc50
```

## Role checks in the code

| Rule | Where |
|---|---|
| Membership is looked up per workspace; a non-member gets 404 (existence is not revealed) | `src/app/routes/workspace.ts`, `src/app/routes/lead-detail.ts`, `src/app/routes/weekly-report.ts` |
| Owner only: settings writes, invitations, member removal | `src/app/routes/settings.ts`, `src/app/routes/workspace.ts` |
| Rep only: lead registration, observations, drafts, send and contact records, reply, stop, meetings, weekly report confirm and summary | `src/app/routes/leads.ts`, `src/app/routes/lead-detail.ts`, `src/app/routes/lead-draft.ts`, `src/app/routes/lead-reply.ts`, `src/app/routes/lead-meeting.ts`, `src/app/routes/weekly-report.ts` |
| Owner never sees an unconfirmed weekly report | `src/app/routes/weekly-report.ts` |
| Admin requests need a valid Cloudflare Access JWT (skipped only when `APP_ENV` is `development`) | `src/admin/index.ts`, `src/admin/access.ts` |
| The stop page needs no sign-in, only a token and a Turnstile response | `src/app/routes/opt-out.ts` |

## Sources

- `src/app/routes/auth.ts`, `src/app/routes/workspace.ts`, `src/app/routes/invite.ts`
- `src/app/routes/settings.ts`, `src/app/static/byok-client.ts`
- `src/app/routes/dashboard.ts`, `src/app/routes/leads.ts`, `src/app/routes/lead-detail.ts`
- `src/app/routes/lead-draft.ts`, `src/app/routes/lead-reply.ts`, `src/app/routes/lead-meeting.ts`
- `src/app/routes/weekly-report.ts`
- `src/app/routes/opt-out.ts`
- `src/admin/index.ts`, `src/admin/access.ts`, `src/admin/routes/stops.ts`, `src/admin/routes/incidents.ts`
