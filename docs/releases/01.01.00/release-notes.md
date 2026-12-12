# 01.01.00 Release notes

Date: 2026-12-12 (JST)
Commit: this release commit (the tagged commit). Runtime code is identical to e1fc728 (audited). Commits after e1fc728 add release records (573efd8, a1f9278, 9e9580c, 25b4318, 4e96584 and this commit), retire two user-test specs (fa31c6c, 71edfec), and make one repository check skip the release records (10661ad); no runtime code changed.

## Summary

First release of shop-prospect-diagnosis: a self-hosted, MIT-licensed prospect diagnosis app on Cloudflare Workers, D1 and Turnstile, with a static product page.

## Changes since the pre-release history

- Static product page served at rictaworks.jp/shop-prospect-diagnosis/, with the manual and the AI use page (#119, #124, #127).
- Static site served under the base path; legal pages and the sign-in link removed from the site (#125).
- SITE_BASE_URL accepts a path (origin plus optional path); app footer links point only to the product page and the manual (#126).
- Screenshot script for the product page with fictional sample data (#124).
- README: Windows setup and production deployment steps (#117, #120).
- Retired the pr-issue-112 and pr-issue-119 user-test specs and their screenshots; they were superseded by the product page (fa31c6c, 71edfec). Not covered by audit.md or security-gate.md, which cover e1fc728.

## Migrations

- No new D1 migration is part of this release relative to the code audited; see audit.md section 5 for data-dependent risks.

## Known issues

- Sessions are stateless HMAC tokens valid for 7 days and cannot be revoked; logout only clears the cookie (security-gate.md, Low 1).
- Sign-in failure logs can contain free-text error messages (security-gate.md, Low 2).
- GitHub Actions are referenced by tag, not by commit SHA (security-gate.md, Low 3).
- requirements.md section 11.1 still lists the removed legal pages (audit.md, deduction).
- Production settings (Cloudflare Access, secrets, headers under the new path) are not verified from the repository (audit.md, section 5).

## Upgrade notes

- Set SITE_BASE_URL to the full product page URL including the path, for example https://rictaworks.jp/shop-prospect-diagnosis. SITE_APP_ORIGIN is no longer used.
