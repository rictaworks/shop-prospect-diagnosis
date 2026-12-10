# shop-prospect-diagnosis

Diagnosis-based, non-intrusive prospecting support for local-store marketing services (MVP).

Status: under development. Nothing is deployed yet; the sections below list only what is implemented.

## Auto login (development)

With `APP_ENV=development` (set in `.dev.vars` for `wrangler dev`) every request is treated as signed in as a fixed development user ("Development user"), so no Google account is needed and `/login` redirects to `/workspaces`. Production (`APP_ENV=production`) has no such shortcut: only a valid signed session cookie from Google sign-in authenticates a visitor.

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
| Settings | `/settings` | Opens the first workspace's settings |
| Workspace settings | `/workspaces/:id/settings` | Owner: service definition (`POST .../settings/service`), sender profile (`POST .../settings/sender`), banned phrases (`POST .../settings/banned-phrases`), member list. Everyone: personal AI keys, stored only in the browser |
| Personal AI keys script | `/assets/byok-client.js` | Browser script for the AI keys; Settings screen stores keys only in the browser; the weekly report page also sends the Gemini key and model in request headers of one same-origin POST |
| Leads | `/workspaces/:id/leads` | Lead list with filters (state, primary issue, due date, store name); a Rep sees own leads, an Owner sees all |
| Weekly report | `/workspaces/:id/weekly-report` | Rep: own report for the current week (`?week=YYYY-MM-DD`), confirm (`POST .../confirm`), summary (`POST .../summary`, key in `X-Gemini-Key` / `X-Gemini-Model` headers). Owner: landing with Reps and their confirmed weeks (week selector), each linking to `?rep=<id>&week=...`; drafts are never shown |
| New lead | `/workspaces/:id/leads/new` | Rep only: register a store from its own-site or Google Maps URL (`POST` creates a Candidate lead) |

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
