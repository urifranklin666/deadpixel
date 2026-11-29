# Contributing

DEADPIXEL is a local-first raster editor. Keep it offline-capable, keep project
data on the machine, and keep the operator-cult tone in user-facing copy.

## Setup

```sh
npm install
npx playwright install chromium
npm run serve        # http://127.0.0.1:4173 with production CSP
```

Run everything:

```sh
npm run verify       # version truth + unit + browser suites
npm run build        # dist/ with ?v=<version>-<sha> asset URLs
npm run bench
```

## Changing the version

1. Edit `version` in `package.json`.
2. Add a `## X.Y.Z` section to `CHANGELOG.md`; its bullets become the in-app
   update notes.
3. Run `npm run version` and commit the generated files.
4. `npm run version:check` must pass.

The release workflow re-stamps build metadata on the server, so committed
build ids are allowed to lag.

## Tests

- Unit tests are `tests/*.test.js` using `node:test`; name files and methods
  `test_*`.
- Browser tests are `tests/e2e/editor.spec.js`; they run against
  `tools/serve.mjs` with the production CSP and fail on CSP violations or
  uncaught page errors.
- Add a hardware-free regression test for changed logic. Report hardware or
  desktop validation separately with device and platform.
- Benchmarks are not a merge gate yet; record large regressions in the PR.

## Style

- Four spaces in new Python, two spaces in the existing JS/HTML/CSS.
- `snake_case` functions, `PascalCase` classes, `UPPER_CASE` constants in
  Python; existing JS uses camelCase and PascalCase classes.
- Match the surrounding file. Do not reformat vendored code or the font pack.
- User-facing strings sound like the boot lines: terse, technical, a little
  hostile. No SaaS cheer.

## Commits and PRs

- Short imperative subject, e.g. `Add command deck`.
- One repository per commit; keep unrelated edits out.
- Explain behavior changes, link issues, list validation commands and results.
- UI changes need a screenshot or a short recording.
- `master` must stay releasable. PRs run CI; tags run the release pipeline.

## Architecture

Read `docs/ARCHITECTURE.md` and the ADRs in `docs/adr/` before touching the
document model, compositor, history, or deploy path. If a proposal conflicts
with an accepted ADR, cite it and explain why it should be reopened.

## Secrets

Never commit tokens, `.env` files, recordings, local profiles, or build output.
The repo is public.
