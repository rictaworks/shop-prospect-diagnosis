# shop-prospect-diagnosis

Diagnosis-based, non-intrusive prospecting support for local-store marketing services (MVP).

Status: released. Current version is 01.03.00. Nothing is deployed by this repository itself. The sections below list only what is implemented. The production steps are ones you run yourself.

This guide covers installation, local development on Windows (PowerShell), and production deployment to Cloudflare. Every command is written for PowerShell. Where bash differs, the bash command follows directly.

## Requirements

- Node.js 22.19 or later in the 22 line, or Node.js 24. Node.js 23 and 25 are not supported by the development dependencies (Vitest).
- npm (installed with Node.js) and Git.
- Windows PowerShell 5.1 or PowerShell 7 for the commands below. The end-to-end tests need WSL (see Local development).
- A Cloudflare account with Workers, D1, Turnstile and Zero Trust (Access). Web Analytics is optional. Needed for production only.
- A Google Cloud project with an OAuth client for Google sign-in. Needed for production only.
- A domain managed by Cloudflare for the custom domains. Needed for production only.

## Get the code

Each release is a Git tag of the form `vMM.mm.dd`, described in [docs/RELEASING.md](docs/RELEASING.md). To list the release tags of the repository, run:

```powershell
git ls-remote --tags https://github.com/rictaworks/shop-prospect-diagnosis.git
```

Each annotated tag is listed twice: as `refs/tags/<tag>` and as `refs/tags/<tag>^{}`. The second line can be ignored. The list is empty until the first release is published.

Clone the release you want into a new folder, go into the folder the clone creates, and install the exact dependencies from `package-lock.json`. Replace `<tag>` with the tag name, including the angle brackets, for example `v01.01.00`:

```powershell
git clone --branch <tag> https://github.com/rictaworks/shop-prospect-diagnosis.git
cd shop-prospect-diagnosis
npm ci
```

The same commands work in bash. Git reports a "detached HEAD" state after cloning a tag. This is expected: a tag is a fixed point in the history, not a branch. Run every later command in this README inside the `shop-prospect-diagnosis` folder.

To download less history, add `--depth 1` to the clone command, after `--branch <tag>`. A shallow clone still updates with `git fetch --tags` and `git checkout <tag>` (see Updating).

If you received the code as a Source code (zip) instead of a clone, there is no `.git` folder, so `git fetch` and `git checkout` do not work on that copy. The Updating section explains how to update a zip copy. Cloning is recommended instead, because a clone updates in place with `git fetch --tags` and `git checkout <tag>`.

## Local development (Windows PowerShell)

Complete Get the code first, including `npm ci`. The commands in this section run in PowerShell inside the `shop-prospect-diagnosis` folder.

### Environment file (`.dev.vars`)

Create the local environment file from the example. `.dev.vars` is git-ignored and must never be committed.

```powershell
Copy-Item .env.example .dev.vars
```

```bash
cp .env.example .dev.vars
```

The example sets `APP_ENV=development`. Without that line, `wrangler dev` runs as production: no auto login, and Google sign-in is required. Optional lines you can add to `.dev.vars`:

```text
DEV_AUTH_AS=rep
TURNSTILE_SITE_KEY=<Turnstile testing site key>
TURNSTILE_SECRET_KEY=<Turnstile testing secret key>
```

- `DEV_AUTH_AS` selects the fixed development user (see Auto login below). Allowed values are `owner` (default) and `rep`.
- The invitation page (`/invite/:token`) needs both Turnstile values even in development. Use the always-pass testing keys listed in [Cloudflare's Turnstile testing guide](https://developers.cloudflare.com/turnstile/troubleshooting/testing/). Never use real keys here.

### Local database

Create the local D1 tables and then the sample data. The seed command can be run again safely.

```powershell
npx wrangler d1 migrations apply shop-prospect-diagnosis --local
npm run dev:seed
```

The same two commands work unchanged in bash.

The seed creates one workspace with the development Owner and Rep as members, a sample service definition and sender information.

### Auto login (development)

With `APP_ENV=development` (set in `.dev.vars`) every request is treated as signed in as a fixed development user, so no Google account is needed and `/login` redirects to `/workspaces`. By default this is the Owner ("Development user"). Production (`APP_ENV=production`) has no such shortcut: only a valid signed session cookie from Google sign-in authenticates a visitor, `DEV_AUTH_AS` is ignored, and a signed-out session no longer authenticates.

To test Rep-only pages (shop registration, diagnosis, drafting, reply classification, weekly report confirmation) as the fixed Rep ("Development sales rep"), put `DEV_AUTH_AS=rep` in `.dev.vars` and restart `wrangler dev`. Any other value makes every request fail with an error.

### Start the servers

Start one server at a time, each in its own PowerShell window. Wait until it reports that it is ready before starting the next one. On Windows, several `wrangler dev` servers that use the local D1 database at the same time can fail with `SQLITE_BUSY`.

| Server | Command (PowerShell) | Open in the browser |
|---|---|---|
| App (end users) | `npx wrangler dev` | `http://localhost:8787/workspaces` |
| Admin (developer console) | `npx wrangler dev -c wrangler.admin.toml --port 8788 --var APP_ENV:development` | `http://localhost:8788/stops` |
| Static site | `npm run dev:site` | `http://localhost:8790/shop-prospect-diagnosis/` |

The admin server reads the same local database, so run the migration and seed steps above first. The static site needs no database. The app's footer links point to `http://localhost:8790/shop-prospect-diagnosis` in development. If `npm run dev:site` stops with `SITE_OUT_STALE`, move `.wrangler/site-dev` to `DELETE/` and run it again.

### Checks

```powershell
npm run typecheck
npm run lint
npm test
npm run build
```

`npm run build` runs a dry-run build of the three Workers. It writes only to `dist/` and `.wrangler/`, which are git-ignored.

### End-to-end tests

```powershell
npx playwright install chromium
npx playwright test test/e2e --trace off
```

The end-to-end configuration starts its servers with POSIX shell commands (`mkdir -p`, pipes and redirects), which Windows `cmd.exe` does not run. On Windows, run these two commands from WSL, where Node.js is installed too. They have been verified only on Linux (CI). Start only one end-to-end run at a time.

### Screenshots for the product page

```powershell
npm run screenshots
```

The script starts the app on `http://localhost:18797` as the development Owner, using its own local database under `.wrangler/screenshots` and the fictional sample in `scripts/screenshot-seed.sql`. It writes `dashboard.png`, `lead-detail.png`, `draft-check.png` and `weekly-report.png` to `site/assets/screens/`, overwriting the existing files. It needs no keys, no environment variables and no network access. Requests to other hosts are blocked, so icons and web fonts do not appear in the images. The dashboard shows a fixed sample day instead of the run day. Stop anything already using port 18797 before running it.

### Development-only scripts

`scripts/i18n-factcheck.mjs` checks the translations with OpenAI. It reads `OPENAI_API_KEY` from the environment only, and it never prints the key or writes it to a file. `scripts/i18n-factcheck-fix.mjs` reads `GEMINI_API_KEY` in the same way. The application does not use `OPENAI_API_KEY`, and the production steps below do not set it.

## Production deployment

You run each step below yourself. Nothing in this repository deploys on its own. Each Worker is deployed with the Wrangler CLI, and every value that is not in the configuration files is stored as a Cloudflare secret. The values that are not secret but belong to your deployment (Worker names, the D1 database ID, the static site route and the operator details that the site shows) go in `operator.json`, a git-ignored file that you create in step 2, so you never edit a tracked file. The deploy commands use the configs that `npm run deploy:config` generates from it. Complete Get the code first, including `npm ci`, even if you skipped Local development: every command below uses the packages it installs.

1. Sign in to Cloudflare from PowerShell. A browser window opens.

   ```powershell
   npx wrangler login
   ```

   As an alternative for headless use, set an API token with the permissions Wrangler needs, plus your account ID (needed when the token can see several accounts). Never write a token into a file in the repository.

   ```powershell
   $env:CLOUDFLARE_API_TOKEN="paste-token-here"
   $env:CLOUDFLARE_ACCOUNT_ID="paste-account-id-here"
   ```

   In a bash shell the same variables are set with:

   ```bash
   export CLOUDFLARE_API_TOKEN="paste-token-here"
   export CLOUDFLARE_ACCOUNT_ID="paste-account-id-here"
   ```

2. Create the D1 database, then create `operator.json` from the example. Nothing in this step edits a tracked file.

   ```powershell
   npx wrangler d1 create shop-prospect-diagnosis
   Copy-Item scripts/operator.example.json operator.json
   ```

   In a bash shell, copy the example with:

   ```bash
   cp scripts/operator.example.json operator.json
   ```

   Open `operator.json` in an editor, fill in these values and save it as UTF-8 text. The values are plain text, not secrets:

   - `d1DatabaseId`: the `database_id` that the create command printed.
   - `appWorkerName`: `shop-prospect-diagnosis`. The admin `/incidents` page reads this name from `config/admin.json`, so keep this value.
   - `adminWorkerName`: the admin Worker name, for example `shop-prospect-diagnosis-admin`.
   - `siteContactEmail`: the contact address shown on the stop page of the app, for example `contact@example.com`. The app needs it for its deploy config.

   Leave the other `site` keys (`siteRouteHost`, `siteZoneName`, `siteWorkerName`, `siteOperatorName`, `siteOperatorUrl`, `siteSourceUrl`) empty until step 10. Then generate the deploy configs:

   ```powershell
   npm run deploy:config
   ```

   This writes `wrangler.deploy.toml` and `wrangler.admin.deploy.toml`, which are git-ignored. A missing or invalid value stops it with `OPERATOR_VALUE_MISSING` or `OPERATOR_VALUE_INVALID` and names the key. Never put a secret in `operator.json`.

3. Apply the migrations to the remote database with the generated app config. Answer the confirmation prompt if Wrangler shows one. Run this command again after every update that adds files under `migrations/`.

   ```powershell
   npx wrangler d1 migrations apply shop-prospect-diagnosis --remote -c wrangler.deploy.toml
   ```

4. Deploy the app and admin Workers. Each command below regenerates its config from `operator.json` first. The app deploy also registers the daily Cron Trigger at 00:05 JST (`[triggers]` in `wrangler.toml`). Both Workers have `workers_dev = false`, so they answer only through their custom domains (step 5).

   ```powershell
   npm run deploy:app
   npm run deploy:admin
   ```

5. Attach the custom domains. In the Cloudflare dashboard, open Workers & Pages, select the Worker, then go to Settings, Domains & Routes, Add, Custom domain. Use these placeholders, replacing `example.com` with your own domain:
   - App: `app.example.com`
   - Admin: `admin.example.com`
   - Static site: The product page is served under the route built from `siteRouteHost` and `siteZoneName` in `operator.json` (step 10). No custom domain is attached in the dashboard.

6. Create the Google OAuth client. In the Google Cloud console, open APIs & Services, Credentials, Create credentials, OAuth client ID, and choose the Web application type. Add the authorized redirect URI `https://app.example.com/auth/google/callback`. The app requests only the `openid` and `profile` scopes. Keep the client ID and client secret for step 9.

7. Create a Turnstile widget in the Cloudflare dashboard (Turnstile, Add widget). Set the hostname to `app.example.com`. Keep the site key and the secret key for step 9.

8. Protect the admin Worker with Cloudflare Access. In the Zero Trust dashboard (`one.dash.cloudflare.com`), open Access, Applications, and add a self-hosted application for `admin.example.com`. Add an Allow policy for the operators only. Note your team domain (`https://<team-name>.cloudflareaccess.com`) and the Application Audience (AUD) tag for step 9. The admin Worker rejects any request without a valid `Cf-Access-Jwt-Assertion` header.

9. Set the secrets and variables. Each name below is read by the code or by the configuration files. Set the values in the terminal only; never put a value on the command line or in a file in the repository.

   | Name | Worker | What to store | Required |
   |---|---|---|---|
   | `DB` | app, admin | Not a secret. The D1 binding in the tracked configs. Its database ID is `d1DatabaseId` in `operator.json` (step 2) | Yes |
   | `APP_ENV` | app, admin | Not a secret. `production` is set in the config files. Do not set `development` in production | Yes |
   | `DEV_AUTH_AS` | app | Development only (`owner` or `rep`) in `.dev.vars`. Ignored in production, so do not set it there | No |
   | `GOOGLE_CLIENT_ID` | app | Client ID from step 6 | Yes |
   | `GOOGLE_CLIENT_SECRET` | app | Client secret from step 6 | Yes |
   | `SESSION_SECRET` | app | Random value of at least 32 characters (command below). Changing it signs everyone out | Yes |
   | `TURNSTILE_SITE_KEY` | app | Site key from step 7 (public, but store it as a secret too) | Yes |
   | `TURNSTILE_SECRET_KEY` | app | Secret key from step 7 | Yes |
   | `APP_BASE_URL` | app | Origin of the app, `https://app.example.com`, no path. Used for the stop-page link in drafts | Yes |
   | `SITE_BASE_URL` | app | URL of the product page on the static site, e.g. `https://www.example.com/shop-prospect-diagnosis`. A path is allowed; a trailing slash is optional; no query, fragment or credentials. Used by the footer and sidebar links | Yes |
   | `CONTACT_EMAIL` | app | Not a secret, and not set with `wrangler secret put`. The contact address on the stop page, written into `wrangler.deploy.toml` from `siteContactEmail` in `operator.json` (step 2). Missing or invalid in production: the stop request still works, and the stop page shows no contact address and logs `CONTACT_EMAIL_MISSING` or `CONTACT_EMAIL_INVALID` | Yes |
   | `WEB_ANALYTICS_TOKEN` | app | Cloudflare Web Analytics token: 32 lowercase hexadecimal characters. Any other value is ignored and no snippet is added | No |
   | `CF_ACCESS_TEAM_DOMAIN` | admin | Team domain from step 8 with the scheme, `https://<team-name>.cloudflareaccess.com` | Yes |
   | `CF_ACCESS_AUD` | admin | Application Audience (AUD) tag from step 8 | Yes |
   | `CF_OBSERVABILITY_API_TOKEN` | admin | API token with the Account, Workers Observability, Read permission. Without it, `/incidents` answers 503 | No |
   | `CF_ACCOUNT_ID` | admin | Your Cloudflare account ID. Needed together with the token above; without either, `/incidents` answers 503 | No |

   The Gemini and Jev keys are not configured on the server. They are entered in the browser by each user and are never stored by the app.

   Set the app secrets. Each command prompts for the value, which you type or paste in the terminal:

   ```powershell
   npx wrangler secret put GOOGLE_CLIENT_ID -c wrangler.deploy.toml
   npx wrangler secret put GOOGLE_CLIENT_SECRET -c wrangler.deploy.toml
   npx wrangler secret put SESSION_SECRET -c wrangler.deploy.toml
   npx wrangler secret put TURNSTILE_SITE_KEY -c wrangler.deploy.toml
   npx wrangler secret put TURNSTILE_SECRET_KEY -c wrangler.deploy.toml
   npx wrangler secret put APP_BASE_URL -c wrangler.deploy.toml
   npx wrangler secret put SITE_BASE_URL -c wrangler.deploy.toml
   ```

   Optional, skip if unused: set this only if you use Cloudflare Web Analytics.

   ```powershell
   npx wrangler secret put WEB_ANALYTICS_TOKEN -c wrangler.deploy.toml
   ```

   Set the admin secrets with the generated admin config:

   ```powershell
   npx wrangler secret put CF_ACCESS_TEAM_DOMAIN -c wrangler.admin.deploy.toml
   npx wrangler secret put CF_ACCESS_AUD -c wrangler.admin.deploy.toml
   ```

   Optional, skip if unused: set these two only if you want the `/incidents` page.

   ```powershell
   npx wrangler secret put CF_OBSERVABILITY_API_TOKEN -c wrangler.admin.deploy.toml
   npx wrangler secret put CF_ACCOUNT_ID -c wrangler.admin.deploy.toml
   ```

   To create a `SESSION_SECRET` value, print a random one, copy it from the terminal, and paste it at the `wrangler secret put SESSION_SECRET` prompt:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
   ```

   Secrets are kept by Cloudflare and survive later deploys. Store every per-deployment value as a secret, including the public ones, instead of as a dashboard Text variable. The config files do not set `keep_vars`, so a deploy (`npm run deploy:app` or `npm run deploy:admin`) replaces the dashboard variables with the values in the generated config files.

   Check the stored names (the values are never shown):

   ```powershell
   npx wrangler secret list -c wrangler.deploy.toml
   npx wrangler secret list -c wrangler.admin.deploy.toml
   ```

10. Set `siteRouteHost`, `siteZoneName` and `siteWorkerName` in `operator.json`: the host that serves the static site (for example `www.example.com`), the zone that contains that host (for example `example.com`), and the static site Worker name (for example `shop-prospect-diagnosis-site`). Then build and deploy the static site. The build copies `site/` into `dist/site-public/shop-prospect-diagnosis/` and puts `_headers` at the root of `dist/site-public`. The deploy uses the generated `wrangler.site.deploy.toml`, with the routes `<siteRouteHost>/shop-prospect-diagnosis/*` and `<siteRouteHost>/shop-prospect-diagnosis` on that zone. It needs no environment variable.

   The pages also name the operator. Set these four values in `operator.json` as well. The build puts them into every page in place of the placeholders in `site/`, and `npm run deploy:site` does not build without them:

   - `siteOperatorName`: the operator's name as the site shows it, for example `Example Operator`. Do not use the characters `<`, `>`, `"`, `'` or `&`.
   - `siteContactEmail`: the contact address, for example `contact@example.com`. It is the same value as in step 2, which the app uses.
   - `siteOperatorUrl`: the operator's web site, an https address without a trailing slash, for example `https://example.com`.
   - `siteSourceUrl`: the source code of this app, an https address without a trailing slash. For a fork, use the fork's address, for example `https://github.com/example/shop-prospect-diagnosis`.

   A missing or invalid value stops `npm run deploy:site` with `OPERATOR_VALUE_MISSING` or `OPERATOR_VALUE_INVALID` and names the key. The build checks the same values again and stops with `SITE_IDENTITY_OPERATOR_MISSING`, `SITE_IDENTITY_VALUE_MISSING` or `SITE_IDENTITY_VALUE_INVALID` if one is absent or wrong. The development build (`npm run dev:site`, the end-to-end server and `npm run build`) uses the placeholder values in `config/site-identity.dev.json` instead, and `npm run deploy:site` never does.

    ```powershell
    npm run deploy:site
    ```

    If `dist/site-public` holds files that the build did not produce, it stops with `SITE_OUT_STALE`; move those files out of the project (for example into `DELETE/`) and run the command again.

### After deployment: checks

- Open `https://www.example.com/shop-prospect-diagnosis/`. The product page loads, with the Manual and AI Use links and no sign-in button.
- On `https://app.example.com/login`, sign in with Google. Then open the workspaces page and create a workspace.
- Open `https://admin.example.com/stops`. Cloudflare Access asks you to sign in. The page is read-only.
- Open `https://admin.example.com/incidents`. It answers 503 until `CF_OBSERVABILITY_API_TOKEN` and `CF_ACCOUNT_ID` are set.
- Check the response headers of the static site. In PowerShell, use `curl.exe` (in Windows PowerShell 5.1, `curl` is an alias for `Invoke-WebRequest`):

  ```powershell
  curl.exe -sI https://www.example.com/shop-prospect-diagnosis/
  ```

  ```bash
  curl -sI https://www.example.com/shop-prospect-diagnosis/
  ```

### Updating

Run these commands in the `shop-prospect-diagnosis` folder to see which release you have and whether a newer one exists:

```powershell
git describe --tags
git fetch --tags
git tag --list
```

`git describe --tags` prints the release tag you have checked out. `git tag --list` prints every release tag. The tags have fixed two-digit fields, so the last line is the newest release.

To update, check out the newer tag (replace `<tag>`, including the angle brackets, with its name), then run the commands below. If you deployed 01.02.00, first add the values listed in "Upgrading from 01.02.00 to 01.03.00" (further down this section) to `operator.json`; otherwise `npm run deploy:config` stops with `OPERATOR_VALUE_MISSING`. The migration and the Worker deploys are needed only when their files changed, but running them is always safe.

```powershell
git checkout <tag>
npm ci
npm test
npm run build
npm run deploy:config
npx wrangler d1 migrations apply shop-prospect-diagnosis --remote -c wrangler.deploy.toml
npm run deploy:app
npm run deploy:admin
```

`operator.json` and the generated `wrangler*.deploy.toml` files are git-ignored, so `git checkout` keeps them and never conflicts with them, and the secrets stay in Cloudflare. If `git checkout` stops with "Your local changes to the following files would be overwritten by checkout", you have edited a tracked file that the new release also changes. Run `git status` to list it, run `git stash` to set your edits aside, and then run `git checkout <tag>` again.

If you received the code as a Release Source code (zip), there is no `.git` folder, so `git fetch` and `git checkout` do not work: download the Source code (zip) of the new release, extract it into a new folder, copy `operator.json` from your previous folder into it, and run the commands from `npm ci` onward inside the new folder.

Only run npm run deploy:site if you are deploying the static pages yourself.

```powershell
npm run deploy:site
```

- To set a new value, run `npx wrangler secret put NAME -c wrangler.deploy.toml` again (for an admin name, use `-c wrangler.admin.deploy.toml`).
- If the app origin changes, update `APP_BASE_URL`, the Google redirect URI and the Turnstile hostname, then deploy again.
- If the product page URL changes, update `SITE_BASE_URL`.

### Upgrading from 01.02.00 to 01.03.00

If you deployed 01.02.00, these operator values are new in 01.03.00. Add them to `operator.json` before the commands below. A value that is missing or in the wrong format stops the generator with `OPERATOR_VALUE_MISSING` or `OPERATOR_VALUE_INVALID` and names the key:

- `siteContactEmail` (step 2): the contact address on the stop page and on the static pages. `npm run deploy:config`, `npm run deploy:app` and `npm run deploy:site` need it.
- `siteOperatorName`, `siteOperatorUrl` and `siteSourceUrl` (step 10): the operator details on the static pages. `npm run deploy:site` needs them, so fill them in if you deploy the static pages yourself.

Then run `npm run deploy:config`, `npm run deploy:app` and `npm run deploy:admin`, and `npm run deploy:site` if you deploy the static pages. The update needs no new secret. The stop page reads `CONTACT_EMAIL` from the generated `wrangler.deploy.toml`. If the stop page shows no contact address, check the log for `CONTACT_EMAIL_MISSING` or `CONTACT_EMAIL_INVALID`, correct `siteContactEmail` in `operator.json`, and run `npm run deploy:config` and `npm run deploy:app` again.

## Pages

| Page | URL | Notes |
|---|---|---|
| Sign in | `/login` | Google sign-in button. The footer links to the static site top |
| Google sign-in start | `/auth/google` | Redirects to Google (authorization code flow with PKCE) |
| Google sign-in callback | `/auth/google/callback` | Creates the session |
| Sign out | `POST /logout` | Button in the sidebar of every signed-in page. In production, when the cookie contains a validly signed, unexpired token, sign-out records its `sid` and expiry in `revoked_sessions`, then clears the cookie; a copy of that cookie no longer signs anyone in. Other sessions for the same user remain signed in. |
| Workspaces | `/workspaces` | List workspaces; `POST /workspaces` creates one |
| Workspace switch | `/workspaces/switch?ws=<id>` | Target of the sidebar workspace selector: a member is redirected to that workspace's dashboard, anyone else gets 404 |
| Workspace | `/workspaces/:id` | Workspace home |
| Members | `/workspaces/:id/members` | Owner: create invitation links (`POST /workspaces/:id/invitations`), remove Reps (`POST /workspaces/:id/members/:sub/remove`) |
| Invitation | `/invite/:token` | Invitation page (sign-in required, Turnstile); `POST /invite/:token/accept` accepts it |
| Stop contact | `/opt-out?token=...` | Public (no sign-in): a shop owner stops contact with one button (Turnstile); `POST /opt-out` records it |
| Language | `/language` | Public, POST only: stores the chosen display language in the `lang` cookie (English by default; Japanese is also available) and returns to the page named in `next`. The language switcher in the sidebar is shown once more than one language is available; a request from another origin is refused with 403 |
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

The public site is a separate Worker (the Worker named by `siteWorkerName` in `operator.json`, Workers Static Assets only, `wrangler.site.toml`, files in `site/`). Its pages are served under `https://www.example.com/shop-prospect-diagnosis/` (development: `http://localhost:8790/shop-prospect-diagnosis/`); the URLs in the table below are relative to that base. Paths outside the base and unknown paths return 404. It has no script, no bindings and sets no cookie; the security headers (CSP, HSTS and others) come from `site/_headers`. The pages use the same design tokens as the app. The user manual lives under `site/manual/`; every app label it quotes is a `<span class="ui-label" data-i18n="KEY">` whose text is tested to equal the value of `KEY` in `src/app/i18n/en.json`, and the key must be used by the app.

| Page | URL | Notes |
|---|---|---|
| Top (product page) | `/` | `site/index.html`: hero (headline, source and manual links), features, specifications, application screens (`site/assets/screens/*.png`, fictional sample data), get the software, environment requirements, how to use, license, disclaimer and contact (`#legal`). Header links: Manual, AI Use, GitHub. No sign-in button |
| AI Use | `/ai/` | `site/ai/index.html` |
| Manual | `/manual/` | `site/manual/index.html`: overview, who should read which page, and the list of manual pages |
| Getting started | `/manual/getting-started/` | `site/manual/getting-started/index.html`: sign in, workspace, invitations, settings (Owner) |
| Sales rep guide | `/manual/sales-rep/` | `site/manual/sales-rep/index.html`: register a store through to follow-up and stop |
| Owner guide | `/manual/owner/` | `site/manual/owner/index.html`: dashboard, lead list, weekly reports |
| AI keys | `/manual/ai-keys/` | `site/manual/ai-keys/index.html`: personal keys kept in the browser, links to where each key is issued, pricing and data-use links |
| Stop requests | `/manual/stop-requests/` | `site/manual/stop-requests/index.html`: stop page, stop ledger, no re-registration |
| FAQ | `/manual/faq/` | `site/manual/faq/index.html`: common questions and the contact address |
| Not found | any unknown path | `site/404.html`, status 404 |

The app links to two pages of the static site from the footer of the sign-in page, every page with the sidebar, and the stop-contact page (`/opt-out`): the product page (`SITE_BASE_URL` + `/`, labelled Home) and the manual (`SITE_BASE_URL` + `/manual/`, labelled Manual). The base of the link is `SITE_BASE_URL`, the product page URL. It may include a path (`https://www.example.com/shop-prospect-diagnosis`) or be a bare origin, with or without a trailing slash; enter it exactly, in lowercase, with no query, fragment or credentials. In production it is required and must be `https`; if it is missing or invalid, those pages return the error page and the log carries `SITE_BASE_URL_MISSING` or `SITE_BASE_URL_INVALID`. In development it defaults to `http://localhost:8790/shop-prospect-diagnosis`.

`npm run deploy:site` runs the build (`scripts/build-site.mjs`) and deploys the static site Worker with the route from `siteRouteHost` and `siteZoneName` in `operator.json`, through the generated `wrangler.site.deploy.toml`. The build copies `site/` unchanged into `<out>/shop-prospect-diagnosis/`, and `site/_headers` into `<out>/`, because Workers Static Assets reads `_headers` only at the root. It takes no environment variable. The output folder (`dist/site-public`, `.wrangler/site-dev`, `.wrangler/site-check`, `.wrangler/e2e/site-public`) is never cleared: if it holds files the build did not produce, the build stops with `SITE_OUT_STALE`. Move those files to `DELETE/` and run it again; this applies to folders built before the base layout.

Local start: `npm run dev:site` builds the site into `.wrangler/site-dev` and opens it at `http://localhost:8790/shop-prospect-diagnosis/`; restart it after editing files in `site/`. `npm run test:site` validates every `site/**/*.html` with html-validate (QC01) and checks the site headers and Worker configuration; `npm test` includes it.

## Admin Worker pages

The developer console is a separate Worker (the Worker named by `adminWorkerName` in `operator.json`, `wrangler.admin.toml`) and is protected by Cloudflare Access: every request must carry a valid `Cf-Access-Jwt-Assertion` header (checked against the Access team domain and audience), except when `APP_ENV=development`. Both pages are read-only and never show tokens, reply bodies, contact details, store URLs or keys.

| Page | URL | Notes |
|---|---|---|
| Stop-list audit | `/stops` | Stop ledger (`opt_outs`) counts and first/last times per JST day and source (`opt_out_page`, `reply`) |
| Audit and incident lookup | `/incidents` | Recent error counts from the structured logs; `?requestId=<id>` (8 to 64 letters, digits or hyphens) shows the log timeline of one request. Answers 503 when no log source is configured |

## API

The table lists every endpoint of the application that answers JSON. They are used by the app's own pages. There is no public token-based API. They need the sign-in session cookie (not needed in local development with `APP_ENV=development`) and a same-origin `Origin` header. The admin Worker has no JSON endpoint. The full OpenAPI 3.1 description is linked in [SPEC/api](SPEC/api).

| Title | Method | URL path |
|---|---|---|
| Generate a message draft for a lead with Gemini | POST | `/workspaces/:id/leads/:leadId/draft/generate` |
| Classify a store's reply with Jev and record the result | POST | `/workspaces/:id/leads/:leadId/reply/classify` |
| Write the text summary of a weekly report with Gemini | POST | `/workspaces/:id/weekly-report/summary` |

## Specification

- Requirements: [requirements.md](requirements.md)
- Release rules: [docs/RELEASING.md](docs/RELEASING.md)

## Contact

info@rictaworks.jp

## License

[MIT](LICENSE)
