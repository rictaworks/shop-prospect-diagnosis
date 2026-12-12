# Release rules

## Version format

`MM.mm.dd` — major (2 digits), minor (2 digits), debug (2 digits). The first release is `01.01.00`.

| Part | Increment when | Resets |
|---|---|---|
| Major | A breaking change to data (D1 schema migration that is not backward compatible), to the public opt-out URL format, or to a public API contract | minor and debug to `00` (minor starts at `01` for a new major) |
| Minor | A new feature or a user-visible behavior change that is backward compatible | debug to `00` |
| Debug | Bug fixes, security fixes and documentation-only changes | - |

`package.json` keeps the semver form of the same number (`01.01.00` -> `1.1.0`) because npm rejects leading zeros.

## Tag format

- Tags are annotated from the first release: `git tag -a v01.01.00 -m "<summary>"`. Lightweight tags are not allowed.
- The audit and security gate run on the release candidate commit; their records are then committed under docs/; the tag points to a commit on main whose only differences from the audited commit are under docs/.

## Required release assets

Each GitHub release attaches:

1. Release notes (changes, migrations, known issues).
2. The code-review result for the released diff.
3. The audit and security-gate result for the audited release candidate commit.
4. The one-page report (PDF) summarizing code-review to release.

## Verification and approval records

Verification and approval records are kept as versioned files in the repository (under `docs/releases/<version>/`), committed before the tag is created, so that an audit can reproduce who approved what and when (JST).

## Deployment

Publishing a GitHub release does not deploy anything. This is an open source project and each operator deploys their own instance by following README. The audit and the security gate are run on the desktop before the release is published.
