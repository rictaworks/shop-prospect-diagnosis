# Security Policy

## Supported versions

The latest release is supported. Earlier releases do not receive fixes, so upgrade to the latest release first.

## Reporting a vulnerability

Send the report by email to `info@rictaworks.jp` with `Security` in the subject line. Include:

- the release or commit you tested,
- the steps to reproduce the problem,
- the impact you expect, and
- any workaround you know of.

Do not open a public issue, pull request, or discussion about a vulnerability until a fix has been released.

We will reply as soon as we can. This is a small project, so we cannot promise a fixed response time.

## Scope

This policy covers the code in this repository. Each operator runs their own instance and is responsible for its Cloudflare account, domain, Google OAuth client, Turnstile keys, and secrets. Keep `operator.json`, `.dev.vars`, and any deploy configuration out of the repository; these files are git-ignored.
