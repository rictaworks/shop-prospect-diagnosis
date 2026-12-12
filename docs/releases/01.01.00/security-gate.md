# Security gate: release 01.01.00

**Verdict: PASS** (0 Critical, 0 High, 0 Medium, 3 Low, 1 Info). None of the findings blocks the release. Fix the Low items in a follow-up issue.

- Commit: `origin/main` e1fc728 (release candidate 01.01.00)
- Scope: `src/` (app Worker, admin Worker, core), `wrangler.toml`, `wrangler.admin.toml`, `wrangler.site.toml`, `scripts/`, `.github/workflows/ci.yml`, `site/` (public copy and `_headers`), `README.md`, `.env.example`, `.gitignore`, `package.json` / `package-lock.json`, `migrations/`
- Checklists: OWASP10 (A01 to A10), QC10 (QC01, QC06, QC09, QC10), TM, and the CLAUDE.md absolute rules (BYOK, secrets, contact address, no fallback)
- Date: 2026-12-12 (JST)

## Findings

| # | Severity | File:line | Issue | Fix |
|---|---|---|---|---|
| 1 | Low | `src/app/routes/auth.ts:129`, `src/app/auth/session.ts:14` | The session is a stateless HMAC token that lasts 7 days (`config/auth.json` `session.maxAgeSeconds` = 604800). Logout only clears the cookie. A session cookie that was copied before logout stays valid until it expires. Membership is still checked in D1 on every request, so removing a member does revoke access to that workspace. (OWASP A07) | Store `sid` in D1 at sign-in, check it in `resolveUser`, and delete it on logout. Or shorten `maxAgeSeconds`. |
| 2 | Low | `src/app/routes/auth.ts:109` | On sign-in failure, the log `reason` is `error.message`. The oauth module throws fixed codes. But an error raised by the runtime (a `fetch` network `TypeError`, or a `SyntaxError` from `response.json()` in `exchangeCodeForIdToken` / `fetchJwks`) puts free runtime text in the log. No token or secret reaches that text today, but it breaks the "fixed codes only" logging rule. (OWASP A09) | Log `failureCodeOf(error)` (already in `src/app/index.tsx`), or map errors outside the known `ID_TOKEN_*` / `GOOGLE_*` codes to a fixed `unknown`. |
| 3 | Low | `.github/workflows/ci.yml:20,21,45,46,58` | Third-party actions are pinned to a moving major tag (`actions/checkout@v4`, `actions/setup-node@v4`, `actions/upload-artifact@v4`), not to a commit SHA. The risk is small because the workflow has `permissions: contents: read`, has no secrets and does not use `pull_request_target`. (OWASP A08) | Pin each action to a full commit SHA and keep the tag in a comment. Let Dependabot update them. |
| 4 | Info | `test/e2e/support.ts:7`, `test/app/lead-draft.test.ts:42` | The test fixtures hold key-shaped strings (a Gemini-style prefix). They are labelled fake sentinels, used to prove that keys never reach HTML or logs. They are not credentials, but secret scanners (such as GitHub secret scanning) may flag them. | No action needed. Optionally, change the fixtures so they do not match the real key pattern. |

No Critical, High or Medium findings.

## Checks run

| Area | Command / method | Result |
|---|---|---|
| Dependency audit (production) | `npm audit --omit=dev` | `found 0 vulnerabilities` (network available) |
| Dependency audit (all) | `npm audit` | `found 0 vulnerabilities` |
| Runtime dependency | `npm ls hono` | `hono@5.0.1`. It is the only runtime dependency. |
| Unit and integration tests | `npm ci && npx vitest run` | 79 files, 1857 tests passed |
| Typecheck | `npm run typecheck` | exit 0 |
| Lint | `npm run lint` | No errors (96 warnings, 22 infos; style only) |
| Static site (QC01) | `npm run test:site` | 7 files, 227 tests passed |
| Secrets in tree | `git grep -nIE '<key patterns: AIza, sk-, ghp_, github_pat_, xox*, AKIA, PRIVATE KEY, GOCSPX-, Turnstile 0x4AAAAAAA, JWT>' HEAD -- . ':!package-lock.json'` | 1 match, `test/e2e/support.ts:7`, a fake sentinel (finding 4) |
| Secrets in history | `git log --all -p \| grep -cE '<same patterns>'` over 132 commits | 2 matching lines: the fake sentinels in `test/app/lead-draft.test.ts` and `test/e2e/support.ts`, plus assertions that look for the `AIza` prefix. No real key. |
| Secret assignments in history | `git log --all -p \| grep -nE '^\+.*(SECRET\|TOKEN\|CLIENT_SECRET\|PASSWORD\|API_KEY)[A-Z_]*\s*=\s*.{16,}'` (values masked) | Only doc placeholders (`CLOUDFLARE_API_TOKEN="paste-..."`) and test constants |
| Secret files in history | `git log --all --name-only \| grep -E '\.env$\|\.dev\.vars$\|credentials\|\.pem$\|\.key$'` | None. `.gitignore` covers `.env*`, `.dev.vars*`, `*.pem`, `*.key`, `ENV/`, `.claude/*`. `.env.example` holds `APP_ENV` only. |
| A01 Access control (app) | Read `src/app/auth/session.ts`, `routes/lead-detail.ts:111` (`resolveAccess`), `routes/lead-flow.ts`, `routes/workspace.ts`, `routes/settings.ts`, `routes/leads.ts`, `routes/weekly-report.ts`, `routes/dashboard.ts` | Every workspace route uses `requireSession`, looks up the active membership in D1, and checks the role (Owner or Rep). A Rep sees only their own leads (`lead.repId !== userSub` gives 404). A lead is scoped by `workspace_id`. An Owner cannot be removed. |
| A01 Access control (admin) | Read `src/admin/index.ts`, `src/admin/access.ts`, `wrangler.admin.toml` | Every request needs `Cf-Access-Jwt-Assertion`. The token is checked as RS256 against the team JWKS, with iss, aud, exp and nbf. The check is skipped only when `APP_ENV === "development"` exactly. Missing config fails closed (500). `workers_dev = false`. The admin Worker has no state-changing routes. |
| A02 Crypto | Read `src/app/auth/token.ts`, `cookies.ts`, `crypto.ts`, `oauth.ts`, `migrations/0004_invitations.sql` | HMAC-SHA256 session and state tokens with a secret of at least 32 characters. Cookies use the `__Host-` prefix, `HttpOnly`, `Secure`, `SameSite=Lax`. Google sign-in uses PKCE S256, state (compared in constant time) and nonce. Only SHA-256 hashes of invitation and opt-out tokens are stored. |
| A03 SQL injection | `grep -rn 'prepare(\`' src/app/adapters/d1` and reading the interpolations | Interpolated parts are fixed column lists, fixed SQL fragments, or `?` placeholder lists (`marks`). All values are bound. |
| A03 XSS | `grep -rn 'raw(\|dangerouslySetInnerHTML\|innerHTML\|insertAdjacentHTML\|eval(\|new Function\|document.write' src` | `dangerouslySetInnerHTML` is used only for constant stylesheets with a nonce. `raw` is used only for `<!DOCTYPE html>`. The browser script uses `textContent` only. JSX escapes all other output. |
| A04/A05 Headers and CSP (app) | Read `src/app/index.tsx` (secureHeaders) and the defaults in `node_modules/hono/dist/middleware/secure-headers` | CSP: `script-src 'self' 'nonce-…'` plus Cloudflare Insights and Turnstile only, `object-src 'none'`, `frame-ancestors 'none'`, `form-action 'self'`. HSTS, X-Frame-Options, COOP and nosniff are on by default. |
| A05 Headers (admin, site) | Read `src/admin/index.ts`, `site/_headers` | Admin: `default-src 'none'`, `no-store`, `noindex`, DENY. Site: strict CSP (no inline script), HSTS, DENY, Permissions-Policy. The Font Awesome CSS has SRI (`integrity` + `crossorigin`). |
| A05 Exposure of backend domain | Read the three wrangler configs | `workers_dev = false` on all three Workers |
| CSRF | `grep -rn '\.post(' src` compared with `grep -rn isSameOriginRequest src` | All 27 authenticated POST routes check that Origin equals the request origin (directly, or through `guardRep` / `prepare` / the settings guard). A missing Origin is refused. The public opt-out POST is protected by Turnstile and a secret token. |
| Open redirect | Read `src/app/routes/shared.ts:100-108` (`safeNext`) | Only relative paths are allowed. `//`, backslash and control characters are refused. |
| A07 Turnstile | Read `src/app/routes/opt-out.ts:92-145`, `src/app/auth/turnstile.ts` | Checked server-side and fails closed. It is skipped only in development with no secret. The answer is the same whether a token exists or not. |
| A09 Logging | Read `src/app/logger.ts`, the log calls (`grep -rn 'log\.\(info\|warn\|error\)(\|console\.' src`) | JSON logs with a request ID and JST time. Sensitive keys are dropped, and email and phone numbers are masked. The query string and the invite token are removed from logged paths. Error codes only (`failureCodeOf`). See finding 2. |
| A10 SSRF | `grep -rn 'fetch(' src` | Outbound destinations are fixed in config: Google OAuth, Google JWKS, Turnstile, the Jev endpoint, and the Gemini `endpointBase` (`https://` is required). The Gemini model name is checked against `^gemini-[a-z0-9][a-z0-9.-]{0,59}$` before it goes into the path. The Access certs URL comes from validated env. The admin Cloudflare API URL uses `CF_ACCOUNT_ID` from env. Admin `requestId` is checked against a pattern. No URL comes from user input. |
| BYOK | Read `src/app/static/byok-client.ts`, `src/app/byok/keys.ts`, `adapters/gemini.ts`, `adapters/jev.ts`, `routes/lead-reply.ts:213`, `routes/lead-draft.ts:363`, `routes/weekly-report.ts:273`. Ran `grep -rni 'key\|token\|secret' migrations/*.sql` | Keys live only in browser `localStorage`. They are sent only in `X-Gemini-Key`/`X-Jev-Key` headers of same-origin POSTs, and on the server they are used only as the upstream `x-goog-api-key`/`Authorization` header. No D1 column holds them. They are never logged. Adapter errors carry codes only. The E2E sentinel tests check that keys never come back in HTML or logs. |
| No fallback | Read the Gemini and Jev adapters, `resolveAppEnv` | No retry on another model or path. An unknown `APP_ENV` throws. |
| CI/CD permissions | Read `.github/workflows/ci.yml` | `permissions: contents: read`. No secrets. No `pull_request_target`. Commands have timeouts. No CD workflow is in the repository (deploys are manual, see `README.md`). See finding 3. |
| Public copy contact (site/) | `grep -rnoE '<email pattern>' site README.md src/app/i18n src/admin/i18n config docs SPEC` and a byline/copyright search; looked at `site/assets/screens/lead-detail.png` and `scripts/screenshot-seed.sql` | The only email is `info@rictaworks.jp`. No `tel:`. No personal names. LICENSE says "RictaWorks". The seed users are "Development user", "Sample Rep 1/2". |
| QC06 Mixed content | `grep -rnoE 'http://…' site src/app/views src/admin/views` | None |
| QC10 Error pages | Read `src/app/index.tsx` (notFound/onError), `site/404.html`, `wrangler.site.toml` | 404 and 500 pages exist. The 500 page shows only the request ID. |

## Not verified

- The live Cloudflare setup: whether the Access application and policy are attached to the admin Worker's custom domain, the values of `CF_ACCESS_TEAM_DOMAIN`/`CF_ACCESS_AUD`, and whether the production secrets (`SESSION_SECRET`, `GOOGLE_CLIENT_*`, `TURNSTILE_SECRET_KEY`, `CF_OBSERVABILITY_API_TOKEN`) are set. Nothing is deployed from this repository, and there is no dashboard access from here. `wrangler.admin.toml` declares no route, so the Access-protected route is set up outside the repository.
- The scope of the Cloudflare API token used for Workers Observability (whether it is read-only).
- CD: there is no release-triggered deploy workflow in the repository, so its permissions could not be reviewed.
- Response headers on the deployed domains (no live `curl` against production).
- E2E (Playwright) was not run in this gate. CI runs it on every PR.
- `ENV/PRODUCTION.md` and `ENV/DEVELOPMENT.md` are gitignored and are not in this worktree. The deploy guidance in `README.md` was checked instead (placeholders only, and it says never to write tokens into files).
- Only `site/assets/screens/lead-detail.png` was opened. The other three screenshots come from the same seed (`scripts/screenshot-seed.sql`), which holds sample names only.
