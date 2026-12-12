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
| not yet given | Owner | Create the annotated tag v01.01.00 and publish the GitHub release | - |

## Verification performed

| Check | Performed by | Result record |
|---|---|---|
| Automated tests and end-to-end tests | GitHub Actions on main | the CI run of the tagged commit |
| Security review before commits | AI reviewer | pull request descriptions |
| Code review of the released diff | AI reviewer | code-review.md |
| User test on a local development environment | AI tester | user-test.md |
| Audit of origin/main 22b07c5 | AI auditor (release-audit) | audit.md: conditional pass (0 blocker, 0 major, 1 minor). The minor finding, security headers missing from the release notes, was added to them afterwards |
| Security gate on origin/main 22b07c5 | AI auditor (release-security-gate) | security-gate.md: held as unverified. No finding. Check E-7 (HTTPS and certificate) was not performed, so step E remains 'not performed'. Steps F (artifacts) and G (integrity) also remain 'not performed': F found nothing forbidden in what it inspected but the final records did not exist yet, and G needs the tag |

Commits after 22b07c5 change files under docs/ only.

E-7 has no deployment to check. Step F needs the final records in this commit, so it can be run again after the commit and before the tag is created. Step G needs the tag. Releasing while the security gate is held (E-7, F and G) is the Owner's decision and has not been given.

## Deviations from the development rules

- Commits 4e96584, 10661ad and 4793641 were pushed without the security review that is required before a commit. A review made afterwards found no material security issue.
- The main branch CI failed on seven runs from commit 573efd8 to commit 4e96584, because a repository check flagged the release records. The run on commit 4793641 succeeded. The working session did not check CI until commit 4e96584.
- Pull request #158 was merged without running the code-review skill. The skill was run afterwards on 2026-12-13 (code-review.md).
