# 01.02.00 Code review result

Reviewed range: v01.01.00..853ba64 (the code-review skill, effort medium, read-only: no comments posted, no fixes applied). The review covers the whole release diff of 51 files (+3333 / -82).

Later increment: 853ba64..88a4d52 (PR #189, `test/e2e/landing.site.spec.ts` only). The working session read this diff itself. It changes no source file. The assertions are unchanged; the element boxes are read in one browser call, so a web font that loads between reads cannot move one box and not the others. No finding.

## Findings

No important finding. All findings are nit. Each was checked against the source by the working session.

1. `src/app/routes/opt-out.ts:81` (around the GET handler of the stop page). Each language switch on the stop page redirects to `GET /opt-out?token=...`, and that handler records `opt_out_page_viewed` for a valid lead token. A switch is therefore counted as an extra view. Introduced by PR #186 (merged as 853ba64). Known exception for 01.02.00. Not fixed in this release.
2. `src/app/routes/shared.ts:185` (`languageReturnPath`, used by `POST /language`). The function does not remove credential query parameters, while the comment above `returnPathOf` states that such parameters are never carried into a redirect. Exposure is nil today: the route accepts same-origin requests only, and the forms the application builds never put a token into `next`. Known exception for 01.02.00. Issue to fix in the next version.
3. `src/app/routes/shared.ts:111` (`UNSAFE_PATH_CHARS`). The pattern rejects every character from U+007F upward. Since commit 1f0acad this applies to the `next` parameter of sign-in (`safeNext`). A non-ASCII return path is dropped, and sign-in lands on `/workspaces` without an error. The rejection is deliberate: the comment above the pattern says a non-ASCII character in a `Location` header throws (500). Known exception for 01.02.00. Issue to fix in the next version, by percent-encoding the path instead of dropping it.

## Known items carried into this release

- The held items 2 to 6 of the translation fact check, `docs/i18n-factcheck.md` (unresolved items 2 to 6): `history.meeting_scheduled` ("商談設定日"), `leads.detail.header.noLock`, `meeting.contact.hint`, `dashboard.replies.reason.decline`, `leads.detail.observedOn`. The owner accepted them as known exceptions.
- The cheapest-model comparison of the fact-check model was not recorded (`docs/i18n-factcheck.md`, the paragraphs on model selection). Known exception.

## Not covered by the code review

- The merge commits 853ba64 and 88a4d52 were made with GitHub's squash merge. Their author is the owner's personal address. The history is not rewritten. This is a process note, not a code finding.
- One review comment cites 61 paid model calls in the ledger. The repository does not contain that count, and the working-session ledger holds 15 lines. Not checked against the cloud-side ledger, and not a code finding.

## Later reviews

None at the time of writing.
