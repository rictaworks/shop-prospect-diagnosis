# 01.02.00 Approval record

Times are JST. "Owner" is the repository owner. No personal names are recorded. The wording in the last column is the owner's message as sent in the working session. Where the exact time was not recorded, the entry says so.

| Date and time | Approver | What was approved or decided | Owner's words |
|---|---|---|---|
| 2026-12-17 (session start, time not recorded) | Owner | Release 01.02.00 under the development rules without asking at each step. If a new finding appears in the gate or the audit, stop before the tag and report it | instruction message (paraphrased here) |
| 2026-12-17 (session start, time not recorded) | Owner | E-7 (HTTPS and certificates) is recorded as unverified in the release notes, because there is no deployment to verify | instruction message (paraphrased here) |
| 2026-12-17 (session start, time not recorded) | Owner | The held findings 2 to 6 of the translation fact check are written in the release notes as known exceptions | instruction message (paraphrased here) |
| 2026-12-19 23:19 | Owner | Proceed to the release | "リリースまで進めて" |
| 2026-12-21 07:17 | Owner | The three new nits found on candidate 853ba64 are accepted as known exceptions and the release goes ahead. This answer came through the other chat; the question it answers is not visible to the working session, so the owner confirmed it again in the working session (next row) | "例外でリリース" |
| 2026-12-21 (JST, working session; exact time not recorded) | Owner | Run the development rules again on candidate 88a4d52 (gates and audit). Tag v01.02.00 and publish the GitHub release. Write into the release notes, as known exceptions: the three nits of 853ba64, held findings 2 to 6, and the cheapest-model comparison not recorded. Make issues for nits 2 and 3 to fix in the next version | "88a4d52で開発ルールどおり取り直し（ゲート・監査）をして、タグ01.02.00とGitHub Releaseまで進めて。nit 3件は既知の例外としてリリースノートに書き、前に決めた例外（見送り指摘2〜6、最安モデル比較の未記録）も同じく載せて。nit②（languageReturnPathの認証系パラメータ）と③（非ASCIIの戻り先が/workspacesに戻る）は次の版で直すissueにして。" |

## Messages not counted as approval

| Date and time | Message | Reason it is not counted |
|---|---|---|
| 2026-12-20 09:49 | "それで進めて" | The message it answers is not visible to the working session, so what it approved cannot be confirmed. The owner's later message above replaces it for this release |

## Verification performed

| Check | Performed by | Result record |
|---|---|---|
| Automated tests and end-to-end tests | GitHub Actions on main | CI run 50615276732 (candidate 88a4d52): success. CI for the records commit: recorded in the GitHub release body after the run |
| Code review of the released diff (v01.01.00..853ba64) | AI reviewer (code-review, medium) | code-review.md: no important finding; three nits, recorded as known exceptions |
| Review of PR #189 (853ba64..88a4d52) | Working session, by reading the diff | Test-only change; no finding |
| Audit of origin/main 88a4d52 | Working session (release-audit) | audit.md: conditional pass (0 blocker, 0 major, 14 items not checkable because the release notes and attachments did not exist at audit time, 1 advice A-1) |
| Security gate on origin/main 88a4d52 | Working session (release-security-gate) | security-gate.md: B, C, D and F no finding. E not performed (E-7: no verifiable https deployment). G runs after the tag |
| User test | none | user-test.md: no manual user test was run for 01.02.00. The gap is recorded in the release notes |

## Deviations from the development rules

- No manual user test was run for 01.02.00 (user-test.md). The owner's instruction names the gates and the audit, not the user test. This is recorded as a known gap.
- The stop-page language switch (PR #186, merged as 853ba64) and the test-only change (PR #189, merged as 88a4d52) were merged with GitHub's squash merge. The author of both commits is the owner's personal address. The commits are not rewritten. The owner's rule is to merge by fast-forward push; this is recorded so that the next release follows it.
- The three nits were found after the audit of 853ba64 and before the tag. They are recorded here, and the release was approved with them as known exceptions.
- The ledger entry count quoted by one review comment (61 calls) could not be confirmed from the repository; the working-session ledger holds 15 lines. This does not affect the release.

## Change after the release

Recorded here when it happens. None at the time of writing.
