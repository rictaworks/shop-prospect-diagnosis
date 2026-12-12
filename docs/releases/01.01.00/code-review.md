# 01.01.00 Code review result

Reviewed range: 8f35b5b..origin/main (commit e1fc728 at review time). Effort: medium. Read-only; no comments posted, no fixes applied.

## Findings (all nit)

1. Public copy on the product page (site/index.html) was reported as written by Claude. Record of the workflow shows the copy was produced by Gemini and fact-checked by GPT; the match between the record and the HTML is not yet confirmed. Owner decision required.
2. Stale comments describing SITE_BASE_URL as a site origin: src/app/env.ts:18, src/app/views/layout.tsx:26, src/app/views/opt-out.tsx:21. Fix: "product page URL (origin plus optional path)".
3. test/pr-issue-119/user-test.spec.ts:32 asserts the removed hero image (lp-hero.webp, .lp-hero-image). The pr-* Playwright project would fail on this check. Fix: update the assertion or retire the spec.

## Not covered

- Screenshot script and path-aware URL logic were reviewed only for the comment mismatch above.
- Tests and Playwright were not run in this review; see audit.md for the test counts run at the audited commit.
