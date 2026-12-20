# Contributing

Thank you for your interest in this project. The code is published under the MIT License (see `LICENSE`), and contributions are accepted under the same license.

Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## Set up

Use Node.js 22.19 or later in the 22 line, or Node.js 24 (see the Requirements section of `README.md`). Then install the dependencies:

```
npm ci
```

For local development, follow the "Local development" section of `README.md`.

## Check your change

Run these commands before you open a pull request:

```
npm run typecheck
npm run lint
npm test
npm run test:site
npm run build
```

The end-to-end tests start local servers and use a browser. Run them with:

```
npx playwright test test/e2e --trace off
```

On Windows, the end-to-end tests need WSL (see `README.md`).

## Pull requests

- Keep one change in each pull request, and describe what changed and how you checked it.
- Add or update tests for any change in behavior. Write the test first when you can.
- Do not commit secrets, `operator.json`, `.dev.vars`, or deploy configuration. These files are git-ignored; keep them that way.
- The CI checks (test, e2e, and secrets) must pass before a pull request is merged.
