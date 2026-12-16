# 01.01.00 Release notes
Date: 2026-12-16 (JST)

## Summary
This is the first release of shop-prospect-diagnosis, a tool that supports diagnosis-based, non-intrusive prospecting for local-store marketing services (MVP). The software is released under the MIT license. It is designed to be self-hosted on Cloudflare Workers, D1, and Turnstile, with the admin Worker protected by Cloudflare Access. A static product page with a user manual is included. Publishing this release does not deploy anything; each operator deploys their own instance by following the instructions in README.md.

## Features
- Google sign-in, workspaces, Owner and Sales rep roles, and invitation links protected by Turnstile.
- Owner settings include service definition (saving it diagnoses leads again and voids unsent drafts), sender profile (required for the email channel), custom banned phrases, member list and member removal.
- Sales reps can register a store from its website URL or Google Maps URL, record an observation checklist, and receive an eligibility and diagnosis result. A store on the stop list, or one already locked by an active lead, cannot be registered.
- Lead management: each lead shows available contact channels (email, contact form, Instagram DM, phone or visit) with reasons; eligibility is shown rule by rule. The lead list includes filters for state, primary issue, due date, and store name.
- Daily automatic jobs handle notices, moving inactive leads to Dormant, and releasing duplicate locks.
- Message drafting: drafts can be written by hand or generated with Gemini using the user's own key. Drafts must be checked before being marked ready. The application does not send messages; sends made outside the application are recorded by hand.
- Recording contacts and outcomes: functionality includes meeting briefs, talking points, phone or visit contacts, closing a lead as lost, starting re-engagement, and lead history. Meetings can be scheduled and their outcome recorded.
- Dashboard with notifications and follow-ups.
- Store replies are classified with Jev using the user's own key or by hand. Stop-contact handling is included, featuring a public page where a store owner can stop contact.
- Signing out ends the session on the server, so a copy of the old session cookie is refused afterwards.
- Weekly reports: the Rep confirms them, the Owner sees confirmed ones only; a Rep can ask Gemini for a text summary with their own key. Measurement events are recorded in the operator database (D1) and feed the weekly report. They hold no names, addresses, phone numbers or reply text, and are linked to a lead by its internal id.
- AI keys are stored only in the browser. In-app pages explain how Gemini and Jev use submitted data, and a public "AI Use" page is part of the static site.
- A developer console Worker provides stop-list audit and incident lookup.
- Three JSON endpoints used by the application pages are described in SPEC/api/openapi.yaml. There is no public token-based API.
- The product page and manual are served under the path /shop-prospect-diagnosis/.
- Security headers: all three Workers (application, admin, static site) send security response headers, including Strict-Transport-Security. The application Worker sends max-age=15552000 with includeSubDomains. The admin Worker and the static site send max-age=31536000 without includeSubDomains.

## Installing and migrations
- A new installation applies all D1 migrations, 0001 to 0012, using the command provided in README.md. A deployment made from pre-release code must apply migration 0012 before deploying the new application Worker.
- SITE_BASE_URL must be the full URL of the product page, including its path. The older setting SITE_APP_ORIGIN is not used (relevant only to deployments made from pre-release code).
- Self-hosters deploying the static pages set siteRouteHost, siteZoneName and siteWorkerName in operator.json (step 10 of README.md), then run npm run deploy:site.

## Known issues
The following open items are tracked as GitHub issues. Each is minor, occurs only in unusual situations, or is a test still to be run:
- #136: The sign-in failure log can contain a free-text error message.
- #138: Some source code comments are out of date or inaccurate.
- #139: The "Copied to clipboard." message can appear off screen, and the draft area mentions buttons that are not shown when a lead has no primary issue.
- #140: If drafts are saved from several browser tabs at the same time, a lead with a sendable draft can return to the Candidate state.
- #145: In the lead history, "Reply recorded" can be listed above its classification when the two are saved across a change of second.
- #150: The weekly report returns a server error instead of a bad request for a date that does not exist typed into the address bar.
- #152: The API description marks the X-Gemini-Model header optional but does not say that leaving it out makes the Gemini steps report an unsupported model, and a test that checks the API description may miss some JSON endpoints.
- #156: Signing in again without signing out does not revoke the previous session cookie, which stays valid until it expires (up to 7 days).
- #160: A user test that checks whether the project can be deployed by following README.md is still open.

## Verification
- The user test was run on a local development environment on main commit 1c2cefc. Changes merged after that commit (PR #164: operator settings moved to operator.json; PR #167: Gemini model-name check, invitation token check, and CI actions pinned to commit SHAs) were not covered by a new user test. They are covered by the automated tests and the end-to-end test in CI. Steps requiring real Gemini or Jev keys were not run, and sign-in with a real Google account was not tested.
- HTTPS and certificates (E-7 of the security gate) are not verified. No deployment with a verifiable https address exists for this release. The security gate is therefore held as unverified; see security-gate.md.
- Production settings, including Cloudflare Access, secrets, and response headers on the deployed site, are not verified from the repository.
- The records of this release are located in docs/releases/01.01.00/ and include code-review.md, audit.md, security-gate.md, user-test.md, approvals.md, and a one-page PDF report. Both audit.md and security-gate.md name the commit they cover.
