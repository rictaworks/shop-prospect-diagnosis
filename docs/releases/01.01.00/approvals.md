# 01.01.00 Approval record

Times are JST. "Owner" is the repository owner. No personal names are recorded. The wording in the last column is the owner's message as sent in the working session.

| Date and time | Approver | What was approved or decided | Owner's words |
|---|---|---|---|
| 2026-12-12 16:38 | Owner | The release (tag and GitHub release) is made from the Windows PC; no version tag is created by the working session | instruction message |
| 2026-12-12 18:05 | Owner | Publishing a release does not deploy anything (open-source project) | instruction message |
| 2026-12-12 19:07 | Owner | Correct the commit statement in the release notes and push it to main (commit 4e96584) | "Aで進めて" |
| 2026-12-12 19:14 | Owner | Let one repository check skip the release records, and record that in the release notes (commits 10661ad, 4793641) | "ｙ" |
| 2026-12-12 19:27 | Owner | Proceed under the development rules: user test, code review, fixes through issues and pull requests, audit, security gate, records and report | "開発ルールに従え" |
| 2026-12-12 23:46 | Owner | Fix the sign-out session finding (#135) in this release, record the two dummy test values for the secret scanner, and run the audit and security gate again | chose "今回直す（推奨）" |
| earlier in the session (time not recorded) | Owner | E-7 (HTTPS and certificates) is recorded as unverified in the release notes, because there is no deployment to verify | "E-7（HTTPSと証明書）は検証配備がないので未確認としてリリースノートに書く" |
| 2026-12-16 (time not recorded) | Owner | Candidate 518241b: wait for CI, then proceed without asking through the reviewer and pr-checker, merge, re-running the audit and the security gate, the records commit, the annotated tag v01.01.00, and the GitHub release | "CIを確認して、通っていればそのまま続けて。reviewer・pr-checker→マージ→監査とゲートの取り直し→記録コミット→タグv01.01.00→GitHub Releaseまで聞かずに進めて（「全部直して進めて」どおり）。CI待ちで止まらず、gh pr checks --watch などで自分で待ってから進めて。 |

## Verification performed

| Check | Performed by | Result record |
|---|---|---|
| Automated tests and end-to-end tests | GitHub Actions on main | the CI run of the tagged commit |
| Security review before commits | AI reviewer | pull request descriptions |
| Code review of the released diff | AI reviewer | code-review.md |
| User test on a local development environment | AI tester | user-test.md |
| Code review of 22b07c5..518241b | AI reviewer (code-review, medium) | code-review.md: one important finding (the release notes told self-hosters to edit wrangler.site.toml; the routes moved to operator.json in PR #164). Fixed in the records commit. Nits and one pre-existing item are recorded and not changed |
| Audit of origin/main 518241b | AI auditor (release-audit, full) | audit.md: conditional pass (0 blocker, 1 major, 2 minor). All three findings are in the release notes and were corrected in the records commit (the wrangler instruction, the release date, the closed issue #137). Eight items could not be checked: the attachments (no GitHub release existed yet), dependency licence and vulnerability data, the secret scan result, and the records of this candidate |
| Security gate on origin/main 518241b | AI auditor (release-security-gate, full) | security-gate.md: held as unverified. No finding. Not performed: E-7 (no verifiable https deployment); the checks that need a signed-in session (E-1 to E-3, E-5, E-6, and the signed-in part of E-4); and G, which runs after the tag. Step F was run on the records commit before the tag |

The candidate is 518241b. Compared with 22b07c5, which the earlier records describe, it adds PR #164 (operator settings moved to operator.json, a source and configuration change) and PR #167 (Gemini model-name check, invitation token check, CI actions pinned to commit SHAs; source and test changes). The records commit after 518241b changes files under docs/ only.

E-7 has no deployment to check. Step G runs after the annotated tag. The Owner's instruction above releases the tag and the GitHub release while the security gate is held (E-7, the signed-in checks, and G); that is the Owner's decision and is recorded here.

## Deviations from the development rules

- Commits 4e96584, 10661ad and 4793641 were pushed without the security review that is required before a commit. A review made afterwards found no material security issue.
- The main branch CI failed on seven runs from commit 573efd8 to commit 4e96584, because a repository check flagged the release records. The run on commit 4793641 succeeded. The working session did not check CI until commit 4e96584.
- Pull request #158 was merged without running the code-review skill. The skill was run afterwards on 2026-12-13 (code-review.md).
- The user test (user-test.md) was run on main commit 1c2cefc. Pull requests #164 and #167 were merged after it and have no new user test. The user-test section of pull request #167 was written but not run by the working session. Their coverage is the automated tests and the end-to-end test in CI.

## Change after the release

- After v01.01.00 was published, the repository copy of code-review.md was changed in one sentence, so that the convention test passes on main. The sentence named a path that the test forbids outside CLAUDE.md. The attached asset on the Release is unchanged; its SHA-256 is recorded in security-gate.md, section 8. Tag v01.01.00 still points to ead53de, whose test job failed. This was not reviewed by the Owner before the change; see the failure log.
