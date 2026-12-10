# shop-prospect-diagnosis

Diagnosis-based, non-intrusive prospecting support for local-store marketing services (MVP).

Status: under development. Nothing is deployed yet; the sections below list only what is implemented.

## Auto login (development)

With `APP_ENV=development` (set in `.dev.vars` for `wrangler dev`) every request is treated as signed in as a fixed development user, so no Google account is needed and `/login` redirects to `/workspaces`. By default this is the Owner ("Development user"). Production (`APP_ENV=production`) has no such shortcut: only a valid signed session cookie from Google sign-in authenticates a visitor, and `DEV_AUTH_AS` is ignored there.

To test Rep-only pages (shop registration, diagnosis, drafting, reply classification, weekly report confirmation) as the fixed Rep ("Development sales rep"):

1. Put these lines in `.dev.vars` (not committed): `APP_ENV=development` and `DEV_AUTH_AS=rep`. Allowed values are `owner` (default) and `rep`; any other value makes every request fail with an error.
2. Create the local database tables and the sample data (one workspace with the development Owner and Rep as members, a sample service definition and sender info). The seed is safe to run repeatedly:

```bash
npx wrangler d1 migrations apply shop-prospect-diagnosis --local
npm run dev:seed
```

3. Start `npx wrangler dev`, open `/workspaces` and enter "Development workspace". Change `DEV_AUTH_AS` and restart `wrangler dev` to switch between Owner and Rep.
4. To open the read-only admin console in development, run `npx wrangler dev -c wrangler.admin.toml --port 8788 --var APP_ENV:development` in a second terminal (after steps 1 and 2) and open `http://localhost:8788/stops`.

## Pages

| Page | URL | Notes |
|---|---|---|
| Sign in | `/login` | Google sign-in button |
| Google sign-in start | `/auth/google` | Redirects to Google (authorization code flow with PKCE) |
| Google sign-in callback | `/auth/google/callback` | Creates the session |
| Sign out | `POST /logout` | Button in the sidebar of every signed-in page |
| Workspaces | `/workspaces` | List and create workspaces |
| Workspace | `/workspaces/:id` | Workspace home |
| Members | `/workspaces/:id/members` | Owner: create invitation links, remove Reps |
| Invitation | `/invite/:token` | Accept an invitation (sign-in required, Turnstile) |
| Stop contact | `/opt-out?token=...` | Public (no sign-in): a shop owner stops contact with one button (Turnstile); `POST /opt-out` records it |
| Settings | `/settings` | Opens the first workspace's settings; the sidebar Settings link goes straight to `/workspaces/:id/settings` while a workspace is open |
| Workspace settings | `/workspaces/:id/settings` | Owner: service definition (`POST .../settings/service`), sender profile (`POST .../settings/sender`), banned phrases (`POST .../settings/banned-phrases`), member list. Everyone: personal AI keys, stored only in the browser |
| Personal AI keys script | `/assets/byok-client.js` | Browser script for the AI keys; Settings screen stores keys only in the browser; the weekly report page and the lead detail draft button also send the Gemini key and model in request headers of one same-origin POST |
| Dashboard | `/workspaces/:id/dashboard` | Key figures (follow-ups due today, replies to confirm, ready to send, meetings this week, unread notifications, leads), today's follow-ups, replies to confirm and unread notifications (`POST .../dashboard/notifications/:notificationId/read` marks one as read); `/dashboard` redirects to the workspace chooser. A Rep sees own leads, an Owner sees all |
| Leads | `/workspaces/:id/leads` | Lead list with filters (state, primary issue, due date, store name); each store name links to its lead detail page; a Rep sees own leads, an Owner sees all |
| Weekly report | `/workspaces/:id/weekly-report` | Rep: own report for the current week (`?week=YYYY-MM-DD`), confirm (`POST .../confirm`), summary (`POST .../summary`, key in `X-Gemini-Key` / `X-Gemini-Model` headers). Owner: landing with Reps and their confirmed weeks (week selector), each linking to `?rep=<id>&week=...`; drafts are never shown |
| New lead | `/workspaces/:id/leads/new` | Rep only: register a store from its own-site or Google Maps URL (`POST` creates a Candidate lead) |
| Lead detail | `/workspaces/:id/leads/:leadId` | Observation checklist (value, evidence URL, observed date, or unconfirmed), eligibility, diagnosis and usable contact channels; a Rep edits own pre-contact leads (`POST /workspaces/:id/leads/:leadId/observations` saves and judges), an Owner reads them; the History panel lists the lead's events (registered, diagnosed, sent, replies, meetings) newest first |
| Lead detail: message draft | `/workspaces/:id/leads/:leadId` (draft area) | Rep: choose a channel and draft with Gemini (`POST .../draft/generate`, form body, JSON response, key and model in the `X-Gemini-Key` / `X-Gemini-Model` headers) or write by hand (`POST .../draft/manual`); save with the F5 checks (`POST .../draft/:draftId/save`); record a send done outside the app (`POST .../draft/:draftId/sent`); start a 90-day re-engagement (`POST .../reengage`). The app never sends messages. Production requires `APP_BASE_URL` for the stop-contact link in drafts. An Owner reads them |
| Lead detail: reply, stop, meeting | `/workspaces/:id/leads/:leadId` (lower half) | Rep: paste a store reply and classify it with Jev (`POST .../reply/classify`, JSON body, key in the `X-Jev-Key` header; the text is never stored), choose the outcome by hand (`POST .../reply/resolve`), stop contact (`POST .../stop`); meeting brief and selection-only records (`POST .../meeting/schedule`, `.../meeting/held`, `.../meeting/outcome`). An Owner reads them |

## API

Not implemented yet. API specifications will be placed in [SPEC/api](SPEC/api).

## Development

Requirements: Node.js 22.

```bash
npm ci
```

```bash
npm run typecheck
```

```bash
npm test
```

## Specification

- Requirements: [requirements.md](requirements.md)
- Release rules: [docs/RELEASING.md](docs/RELEASING.md)

## Contact

info@rictaworks.jp

## License

[MIT](LICENSE)
