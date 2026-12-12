# 01.01.00 Code review result

Reviewed range: 8f35b5b..origin/main (commit e1fc728 at review time). Effort: medium. Read-only; no comments posted, no fixes applied.

## Findings (all nit)

1. Public copy on the product page (site/index.html) was reported as written by Claude. Record of the workflow shows the copy was produced by Gemini and fact-checked by GPT; the match between the record and the HTML is not yet confirmed. Owner decision required.
2. Stale comments describing SITE_BASE_URL as a site origin: src/app/env.ts:18, src/app/views/layout.tsx:26, src/app/views/opt-out.tsx:21. Fix: "product page URL (origin plus optional path)".
3. test/pr-issue-119/user-test.spec.ts:32 asserts the removed hero image (lp-hero.webp, .lp-hero-image). The pr-* Playwright project would fail on this check. Fix: update the assertion or retire the spec.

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
