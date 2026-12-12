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
4. To open the static site, run `npm run dev:site` in another terminal and open `http://localhost:8790` (the footer links of the app point there by default).
5. To open the read-only admin console in development, run `npx wrangler dev -c wrangler.admin.toml --port 8788 --var APP_ENV:development` in a second terminal (after steps 1 and 2) and open `http://localhost:8788/stops`.

## Pages

| Page | URL | Notes |
|---|---|---|
| Sign in | `/login` | Google sign-in button. The footer links to the static site top |
| Google sign-in start | `/auth/google` | Redirects to Google (authorization code flow with PKCE) |
| Google sign-in callback | `/auth/google/callback` | Creates the session |
| Sign out | `POST /logout` | Button in the sidebar of every signed-in page |
| Workspaces | `/workspaces` | List workspaces; `POST /workspaces` creates one |
| Workspace switch | `/workspaces/switch?ws=<id>` | Target of the sidebar workspace selector: a member is redirected to that workspace's dashboard, anyone else gets 404 |
| Workspace | `/workspaces/:id` | Workspace home |
| Members | `/workspaces/:id/members` | Owner: create invitation links (`POST /workspaces/:id/invitations`), remove Reps (`POST /workspaces/:id/members/:sub/remove`) |
| Invitation | `/invite/:token` | Invitation page (sign-in required, Turnstile); `POST /invite/:token/accept` accepts it |
| Stop contact | `/opt-out?token=...` | Public (no sign-in): a shop owner stops contact with one button (Turnstile); `POST /opt-out` records it |
| Settings | `/settings` | Opens the first workspace's settings; the sidebar Settings link goes straight to `/workspaces/:id/settings` while a workspace is open |
| Workspace settings | `/workspaces/:id/settings` | Owner: service definition (`POST .../settings/service`), sender profile (`POST .../settings/sender`), banned phrases (`POST .../settings/banned-phrases`), member list. Everyone: personal AI keys, stored only in the browser |
| AI provider terms | `/settings/ai-terms/:provider` | Sign-in required: data-use notes for an AI provider (`gemini` or `jev`); any other provider is 404 |
| Personal AI keys script | `/assets/byok-client.js` | Browser script for the AI keys. The Settings screen stores keys only in the browser (`localStorage`) and sends nothing. Three buttons send a key, each in request headers of one same-origin POST: the weekly report summary button (`POST .../weekly-report/summary`) and the lead detail draft button (`POST .../draft/generate`) send the Gemini key and model (`X-Gemini-Key`, `X-Gemini-Model`); the lead detail reply classify button (`POST .../reply/classify`) sends the Jev key (`X-Jev-Key`) and the pasted reply in the JSON body |
| Dashboard | `/workspaces/:id/dashboard` | Key figures (follow-ups due today, replies to confirm, ready to send, meetings this week, unread notifications, leads), today's follow-ups, replies to confirm and unread notifications (`POST .../dashboard/notifications/:notificationId/read` marks one as read); `/dashboard` redirects to the workspace chooser. A Rep sees own leads, an Owner sees all |
| Leads | `/workspaces/:id/leads` | Lead list with filters (state, primary issue, due date, store name); each store name links to its lead detail page; a Rep sees own leads, an Owner sees all |
| Weekly report | `/workspaces/:id/weekly-report` | Rep: own report for the current week (`?week=YYYY-MM-DD`), confirm (`POST .../weekly-report/confirm`), summary (`POST .../weekly-report/summary`, key in `X-Gemini-Key` / `X-Gemini-Model` headers). Owner: landing with Reps and their confirmed weeks (week selector), each linking to `?rep=<id>&week=...`; drafts are never shown |
| New lead | `/workspaces/:id/leads/new` | Rep only: register a store from its own-site or Google Maps URL (`POST` creates a Candidate lead) |
| Lead detail | `/workspaces/:id/leads/:leadId` | Observation checklist (value, evidence URL, observed date, or unconfirmed), eligibility, diagnosis and usable contact channels; a Rep edits own pre-contact leads (`POST /workspaces/:id/leads/:leadId/observations` saves and judges), an Owner reads them; the History panel lists the lead's events (registered, diagnosed, sent, replies, meetings) newest first |
| Lead detail: message draft | `/workspaces/:id/leads/:leadId` (draft area) | Rep: choose a channel and draft with Gemini (`POST .../draft/generate`, form body, JSON response, key and model in the `X-Gemini-Key` / `X-Gemini-Model` headers) or write by hand (`POST .../draft/manual`); save with the F5 checks (`POST .../draft/:draftId/save`); record a send done outside the app (`POST .../draft/:draftId/sent`); start a 90-day re-engagement (`POST .../reengage`); record a first contact by phone or visit, with no message (`POST .../contact/phone-visit`). The app never sends messages. Production requires `APP_BASE_URL` for the stop-contact link in drafts. An Owner reads them |
| Lead detail: reply, stop, meeting | `/workspaces/:id/leads/:leadId` (lower half) | Rep: paste a store reply and classify it with Jev (`POST .../reply/classify`, JSON body, key in the `X-Jev-Key` header; the text is never stored), choose the outcome by hand (`POST .../reply/resolve`), stop contact (`POST .../stop`); meeting brief and selection-only records (`POST .../meeting/schedule`, `.../meeting/held`, `.../meeting/outcome`); record a lost lead with no progress (`POST .../meeting/no-progress`). An Owner reads them |

## Static site pages

The public site is a separate Worker (`shop-prospect-diagnosis-site`, Workers Static Assets only, `wrangler.site.toml`, files in `site/`). It has no script, no bindings and sets no cookie; the security headers (CSP, HSTS and others) come from `site/_headers`. The pages use the same design tokens as the app. The user manual lives under `site/manual/`; every app label it quotes is a `<span class="ui-label" data-i18n="KEY">` whose text is tested to equal the value of `KEY` in `src/app/i18n/en.json`, and the key must be used by the app.

| Page | URL | Notes |
|---|---|---|
| Top (landing page) | `/` | `site/index.html`: hero (headline, Sign in with Google button, manual link, image `site/assets/lp-hero.webp`), how it works, what it does, what it does not do, your AI keys, open source call to action; both Sign in with Google buttons open the app |
| Terms of Use | `/terms/` | `site/terms/index.html` |
| Privacy Policy | `/privacy/` | `site/privacy/index.html`, includes the cookies |
| Operator | `/operator/` | `site/operator/index.html` |
| AI Use | `/ai/` | `site/ai/index.html` |
| Manual | `/manual/` | `site/manual/index.html`: overview, who should read which page, and the list of manual pages |
| Getting started | `/manual/getting-started/` | `site/manual/getting-started/index.html`: sign in, workspace, invitations, settings (Owner) |
| Sales rep guide | `/manual/sales-rep/` | `site/manual/sales-rep/index.html`: register a store through to follow-up and stop |
| Owner guide | `/manual/owner/` | `site/manual/owner/index.html`: dashboard, lead list, weekly reports |
| AI keys | `/manual/ai-keys/` | `site/manual/ai-keys/index.html`: personal keys kept in the browser, links to where each key is issued, pricing and data-use links |
| Stop requests | `/manual/stop-requests/` | `site/manual/stop-requests/index.html`: stop page, stop ledger, no re-registration |
| FAQ | `/manual/faq/` | `site/manual/faq/index.html`: common questions and the contact address |
| Not found | any unknown path | `site/404.html`, status 404 |

The app links to the site top, Terms of Use, Privacy Policy and Operator pages from the footer of the sign-in page, every page with the sidebar, and the stop-contact page (`/opt-out`). The base of the link is `SITE_BASE_URL` (an origin without a path). In production it is required and must be `https`; if it is missing or invalid, those pages return the error page and the log carries `SITE_BASE_URL_MISSING` or `SITE_BASE_URL_INVALID`. In development it defaults to `http://localhost:8790`.

The two Sign in with Google buttons on the top page are built into the site at deploy time (`scripts/build-site.mjs`): `npm run deploy:site` replaces the link with `<SITE_APP_ORIGIN>/login`. `SITE_APP_ORIGIN` is the origin of the app (https, no path) and is required: if it is missing or invalid the build stops with `SITE_APP_ORIGIN_MISSING` or `SITE_APP_ORIGIN_INVALID` and nothing is deployed. The deploy folder `dist/site-public` is written only by that command; if it holds files the build did not produce, the build stops with `SITE_OUT_STALE` (move them to `DELETE/`). In development the link points at `http://localhost:8787/login`.

Local start: `npm run dev:site` builds the site into `.wrangler/site-dev` and opens it at `http://localhost:8790`; restart it after editing files in `site/`. `npm run test:site` validates every `site/**/*.html` with html-validate (QC01) and checks the site headers and Worker configuration; `npm test` includes it.

## Admin Worker pages

The developer console is a separate Worker (`shop-prospect-diagnosis-admin`, `wrangler.admin.toml`) and is protected by Cloudflare Access: every request must carry a valid `Cf-Access-Jwt-Assertion` header (checked against the Access team domain and audience), except when `APP_ENV=development`. Both pages are read-only and never show tokens, reply bodies, contact details, store URLs or keys.

| Page | URL | Notes |
|---|---|---|
| Stop-list audit | `/stops` | Stop ledger (`opt_outs`) counts and first/last times per JST day and source (`opt_out_page`, `reply`) |
| Audit and incident lookup | `/incidents` | Recent error counts from the structured logs; `?requestId=<id>` (8 to 64 letters, digits or hyphens) shows the log timeline of one request. Answers 503 when no log source is configured |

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
