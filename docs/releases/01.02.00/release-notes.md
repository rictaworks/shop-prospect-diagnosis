# 01.02.00 Release notes
Date: 2026-12-21 (JST)

## Summary
This release adds a language setting to shop-prospect-diagnosis. English is the default; Japanese is also available. It is a minor release on top of 01.01.00. The changes are listed below; the known issues list the behavior that this release does not change. The software is released under the MIT license. Publishing this release does not deploy anything; each operator deploys their own instance by following the instructions in README.md.

## Changes since 01.01.00
- Language setting: the chosen language is stored in the `lang` cookie. The language switch is shown in the sidebar once more than one language is available. A Japanese language pack is included.
- The public stop page has a language switch. The token is kept in the return path only when it is well-formed, so the stop form still works after a change.
- The invitation page has a language switch. After a change, the page returns to the home page.
- A language change keeps the search query of the page it was made on.
- The language switch heading was reworded ("SELECT LANGUAGE" / "言語を選択").
- Invitation tokens are kept out of the return paths of a language change.
- The `/language` route accepts POST only, from the same origin, and sends `Cache-Control: no-store` with its redirect.

## Developer tooling
- The translation fact-check script no longer uses a run-time regular expression.
- The cost ledger of the translation work records billed calls that fail in transit.
- End-to-end test: a landing-page row check no longer depends on the timing of the web font (issue #187, PR #189).

## Installing and migrations
- No new D1 migration. The migrations are unchanged from 01.01.00 (0001 to 0012).
- No new configuration setting. Deployments from 01.01.00 only need to deploy the new code, following README.md.
- The version in package.json is 1.2.0 (the semver form of 01.02.00).

## Known issues
The following items are known exceptions for this release. The owner decided to release with them.

- Stop page: each language change on the stop page redirects to the stop page again, and that visit is recorded as an `opt_out_page_viewed` event. A change of language is therefore counted as an extra view. Source: `src/app/routes/opt-out.ts`. Not fixed in this release.
- Issue #190: `languageReturnPath` does not remove credential parameters from the return path, although the comment says it does. There is no exposure today: the route accepts only same-origin requests, and the forms the application builds never put a token into the return path.
- Issue #191: a sign-in return path that contains a non-ASCII character is dropped, and sign-in then goes to `/workspaces` without an error. The rejection is deliberate (a non-ASCII character in a `Location` header would cause a 500 error).
- Translation fact check, unresolved items 2 to 6 (`docs/i18n-factcheck.md`). The owner accepted the current wording:
  - `history.meeting_scheduled` ("商談設定日")
  - `leads.detail.header.noLock` ("ロックなし")
  - `meeting.contact.hint` ("到達")
  - `dashboard.replies.reason.decline`
  - `leads.detail.observedOn` ("観察日")
- The cheapest-model comparison for the translation fact check was not recorded. The model that was chosen passed the benchmark; two smaller models of the same family were not priced or compared (`docs/i18n-factcheck.md`).
- E-7 (HTTPS and certificates) is unverified: there is no deployment with a verifiable https address for this release. The signed-in dynamic checks of the security gate were not run for the same reason.
- No manual user test was run for 01.02.00 (`docs/releases/01.02.00/user-test.md`). Not checked by hand: the Japanese screens as they look, the invitation flow with a Google sign-in, real Gemini and Jev keys, and the stop page on a deployed instance.
- Records correction: two commits after v01.01.00 corrected the 01.01.00 records (07566cb, 4f3a732). Neither commit changed source code.

## Verification
- CI on the candidate commit 88a4d52: success (run 50615276732).
- Security gate on 88a4d52: no finding in steps B, C, D and F. Step E was not performed (E-7). Step G runs after the tag; its result is added to this release.
- Audit on 88a4d52: conditional pass, no blocker and no major item (`docs/releases/01.02.00/audit.md`).
- Code review of v01.01.00..853ba64: no important finding; three nits, recorded above (`docs/releases/01.02.00/code-review.md`). PR #189 was reviewed by reading its diff.
- The records of this release are in `docs/releases/01.02.00/`: approvals.md, audit.md, code-review.md, security-gate.md, user-test.md, release-notes.md, and the one-page report (report-01.02.00.pdf).
