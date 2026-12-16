# 01.01.00 Code review result

Reviewed range: 8f35b5b..origin/main (commit e1fc728 at review time). Effort: medium. Read-only; no comments posted, no fixes applied.

## Findings (all nit)

1. Public copy on the product page (site/index.html) was reported as written by Claude. Record of the workflow shows the copy was produced by Gemini and fact-checked by GPT; the match between the record and the HTML is not yet confirmed. Owner decision required.
2. Stale comments describing SITE_BASE_URL as a site origin: src/app/env.ts:18, src/app/views/layout.tsx:26, src/app/views/opt-out.tsx:21. Fix: "product page URL (origin plus optional path)".
3. test/pr-issue-119/user-test.spec.ts:32 asserts the removed hero image (lp-hero.webp, .lp-hero-image). The pr-* Playwright project would fail on this check. Fix: update the assertion or retire the spec.

### Results

| Finding | Result |
|---|---|
| 1. Origin of the public copy | Not confirmed. PR #131 states that a content-writing AI drafted the page text and a second AI fact-checked it. The generation records are not on the PC that prepared this release, so the text was not compared with them |
| 2. Stale SITE_BASE_URL comments | Not fixed in 01.01.00; tracked in issue #138 |
| 3. Test asserting a removed hero image | Fixed: the outdated specs were moved aside (commits fa31c6c and 71edfec) |

## Not covered

- Screenshot script and path-aware URL logic were reviewed only for the comment mismatch above.
- Tests and Playwright were not run in this review; see audit.md for the test counts run at the audited commit.

---

## Later reviews

All reviews were read-only. Each finding is fixed, tracked as a GitHub issue, or closed with the reason given in the Result column.

### Range 604261f..e1fc728

| Finding | Result |
|---|---|
| The HSTS header of the static site used includeSubDomains on the company domain | Fixed by PR #141 |
| README told every deployer to deploy the static site to the maintainer's zone | Fixed by PR #141 |
| The manual said the app is operated by the publisher | Fixed by PR #141 |
| The comment on SITE_BASE_URL in wrangler.toml was wrong | Fixed by PR #141. The same comment in three source files is #138 |
| requirements.md listed removed pages | Fixed by PR #141 |

### Range e1fc728..6cdd163

| Finding | Result |
|---|---|
| "Reply recorded" can be listed above its classification across a change of second | #145 |
| Following README to use another zone made npm test fail | Fixed by PR #148 and PR #151 |
| The release notes were out of date | Rewritten for this release |
| Stale SITE_BASE_URL comments in source files | #138 |
| Origin of the new public text was not visible in the diff | The text was written by Gemini and fact-checked by GPT |

### Range 6cdd163..7fff411

The first finding is existing behaviour. The other three concern files or text that this range added or rewrote.

| Finding | Result |
|---|---|
| A date that does not exist in the week parameter gives a server error (existing behaviour) | #150 |
| The product page refers to releases before the first one is published | Accurate after the release is published. Deploy the static site after publishing |
| The API description test can miss some endpoints | #152 |
| The X-Gemini-Model header is described as optional without saying what happens without it | #152 |

### Range 7fff411..8077bff

This range adds the release records only. No runtime code changed, so no code review was run.

### Range 8077bff..6120359

No important correctness bug found.

| Finding | Result |
|---|---|
| The comments in src/admin/index.ts and test/admin/routes.test.ts give an inaccurate reason for leaving out includeSubDomains | Added to #138 |

Tracked separately: signing in again without signing out does not revoke the replaced session cookie, which stays valid until it expires: #156.

### Range 6120359..1c2cefc

This range has two commits. 0e5190d changes only the release records and docs/RELEASING.md. 1c2cefc (PR #158, issue #157) changes site/_headers and two test files; no file under src/ changed. The pull request was reviewed at edf5c50, whose tree is identical to that of 1c2cefc.

The code-review skill was not run for this range. The rows below come from the pull request review and the security review recorded in the description of PR #158. The review found nothing that had to be fixed, and the security review found no material security issue.

| Finding | Result |
|---|---|
| A comment in test/site/headers.test.ts says `/*` where it means the `/shop-prospect-diagnosis/*` rule | Added to #138 |
| The E2E helper does not assert Permissions-Policy or Cross-Origin-Opener-Policy on responses | Not changed (non-blocking). A unit test checks that the two rules are identical and that Permissions-Policy is present; no automated test checks Cross-Origin-Opener-Policy. The user test of 2026-12-13 checked all seven headers on the responses of a local server |

Noted in the pull request and not tracked as issues: `/shop%2Dprospect%2Ddiagnosis` (percent-encoded hyphens) still returns 307 without the headers, and it has not been checked whether the production route sends the slash-less URL with a query string to this Worker.

### Range 6120359..22b07c5 (code-review skill)

Run on 2026-12-13 at medium effort, after PR #158 was merged. No important bug found. The range was reviewed by reading only.

| Finding | Result |
|---|---|
| In production the slash-less product URL with a query string may not reach the static site Worker, because the route pattern is exact (pre-existing, not verified) | Not changed. To be checked after the static site is deployed |
| approvals.md listed fewer pull requests than had changed after e1fc728 | Fixed: the audit and security gate were run again |
| The one-page report described an earlier candidate | Regenerated |
| docs/RELEASING.md required results "for the released commit" while the tag rule allows later commits under docs/ | Fixed |
| The feature list in the release notes mixed unrelated topics | Fixed |
| Squash merges on GitHub are authored with an address other than the project contact address | Not changed. History is not rewritten without the owner's decision |
| No automated test checks Cross-Origin-Opener-Policy | Not changed (recorded above) |

### Range 22b07c5..518241b (code-review skill, medium effort)

Run on 2026-12-16 at medium effort over the nine commits from 22b07c5 to 518241b. This range includes PR #164 (operator settings moved to operator.json), PR #167 (Gemini model-name check, invitation token check, CI actions pinned to commit SHAs), and the release record commits. The review read the code and records only. It did not run npm test, the type check, or the wrangler dry-run; CI ran them on 518241b (the test job and the e2e job succeeded).

| Finding | Result |
|---|---|
| Important: the release notes told self-hosters to change the route and zone_name in wrangler.site.toml. PR #164 moved them to operator.json | Fixed in the records commit |
| Nit: the comments "fails today" in test/config/wrangler.test.ts and test/conventions/docs.test.ts are out of date; the assertions pass on the current files | Not changed. Tracked in #138 |
| Nit: the header comment of scripts/build-site.mjs says the route comes from operator.json, but the script reads the generated wrangler.site.deploy.toml | Not changed. Tracked in #138 |
| Pre-existing: CLAUDE.md refers to a production setup guide in the git-ignored ENV folder, which the repository does not contain | Not changed in this release |
| Nit: the commit title "export-ignore for dotfiles" overstates the change, which covers .gitignore and .env.example only | Not changed. Commit history is not rewritten |

Checked and not treated as bugs:
- A dry-run without database_id fails: false. The bundled wrangler 4.173.0 accepts a missing id during dry-run only.
- A bare `wrangler deploy` breaks silently: false. Outside a dry-run it throws.
- The three action pins in ci.yml: verified against the tagged versions v4.4.0, v4.4.0 and v4.6.2.

No important correctness bug was found in the operator configuration validation and write order, the shared Gemini model-name pattern, the invitation token length check, or the CI action pins.
