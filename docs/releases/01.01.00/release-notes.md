# 01.01.00 Release notes
Date: 2026-12-12 (JST)

## Summary
This is the first release of shop-prospect-diagnosis, a tool that supports diagnosis-based, non-intrusive prospecting for local-store marketing services (MVP). The software is released under the MIT license. It is designed to be self-hosted on Cloudflare Workers, D1, and Turnstile, with the admin Worker protected by Cloudflare Access. A static product page with a user manual is included. Publishing this release does not deploy anything; each operator deploys their own instance by following the instructions in README.md.

## Features
- Google sign-in, workspaces, Owner and Sales rep roles, and invitation links protected by Turnstile.
- Sales reps can register a store from its website URL or Google Maps URL, record an observation checklist, and receive an eligibility and diagnosis result.
- Message drafts can be written by hand or generated with Gemini using the user's own key. Drafts must be checked before being marked ready. The application does not send messages; sends made outside the application are recorded by hand.
- Store replies are classified with Jev using the user's own key or by hand. Stop-contact handling is included, featuring a public page where a store owner can stop contact.
- Functionality includes meetings, follow-ups, lead history, a dashboard with notifications, and weekly reports.
- AI keys are stored only in the browser.
- A developer console Worker provides stop-list audit and incident lookup.
- Three JSON endpoints used by the application pages are described in SPEC/api/openapi.yaml. There is no public token-based API.
- The product page and manual are served under the path /shop-prospect-diagnosis/.

## Installing and migrations
- A new installation applies all D1 migrations, 0001 to 0011, using the command provided in README.md.
- SITE_BASE_URL must be the full URL of the product page, including its path. The older setting SITE_APP_ORIGIN is not used (relevant only to deployments made from pre-release code).
- Self-hosters deploying the static pages must first change the route and zone_name in wrangler.site.toml to their own zone.

## Known issues
The following issues are all minor or occur only in unusual situations, and they are tracked as GitHub issues:
- #135: Sign-in sessions are valid for 7 days and cannot be revoked on the server; signing out only clears the cookie.
- #136: The sign-in failure log can contain a free-text error message.
- #137: GitHub Actions in CI are referenced by tag, not by commit SHA.
- #138: Some source code comments about SITE_BASE_URL are out of date.
- #139: The "Copied to clipboard." message can appear off screen, and the draft area mentions buttons that are not shown when a lead has no primary issue.
- #140: If drafts are saved from several browser tabs at the same time, a lead with a sendable draft can return to the Candidate state.
- #145: In the lead history, "Reply recorded" can be listed above its classification when the two are saved across a change of second.
- #150: The weekly report returns a server error instead of a bad request for a date that does not exist typed into the address bar.
- #152: The API description fails to document that the X-Gemini-Model header is required for AI steps, and an automated test may overlook certain undocumented JSON endpoints.

## Verification
- The user test was run on a local development environment. Steps requiring real Gemini or Jev keys were not run.
- Production settings, including Cloudflare Access, secrets, and response headers on the deployed site, are not verified from the repository.
- The records of this release are located in docs/releases/01.01.00/ and include code-review.md, audit.md, security-gate.md, user-test.md, approvals.md, and a one-page PDF report.
