# ADR 0001 — Single source of version truth

- **Status:** accepted, 2026-11-29
- **Supersedes:** the hand-maintained `APP_VERSION`, boot line, cache name, and installer link

## Context

Before v2.1.0 the app version lived in at least six places: `ui.js`, the boot
splash, `sw.js`, `version.json`, the Windows dialog, and two lockfiles. They had
already drifted (the boot screen said v1.8 while the About box said 2.0.0 and
the installer link pointed at 1.7.0). The deploy pipeline needed a build id that
could be stamped on the server without making committed files stale.

## Decision

`package.json` is the only editable version. `tools/version.mjs` derives:

- `site/js/version.js` — runtime constants: app version, build id/date, release
  and installer URLs, update endpoint, service-worker cache name
- `site/version.json` — the update manifest, with notes parsed from the matching
  `CHANGELOG.md` section
- the service-worker cache marker
- `desktop/package.json` and both lockfile root versions

`npm run version:check` validates version-derived values and ignores the build
stamp, so a committed tree passes CI. The release deploy job re-runs the script
before building, so the live build id always names the commit that is live.

## Consequences

- Version drift is a failed check, not a code review habit.
- The update dialog is populated from the changelog automatically.
- Generated files are committed; CI catches an un-regenerated tree.
- Build-specific values are only trustworthy after a deploy/build step.
