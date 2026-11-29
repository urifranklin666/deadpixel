# Status

As of 2026-11-29.

## Release

- Version **2.18.0** (`package.json`), tagged and deployed.
- Windows installer asset published with each tag.
- Live: <https://deadpixel.deadplug.digital>
- Update manifest: <https://deadpixel.deadplug.digital/version.json>

## What shipped

| Area | State |
|---|---|
| Version/build truth | `package.json` → generated runtime, manifest, SW cache, lockfiles; CI gate |
| Delivery | cache-busted `dist/`, atomic release dirs, tag deploy on the R630 runner, rollback |
| Shell | command deck, document-only state, accurate shortcuts, command palette over presets |
| Offline | versioned SW, update prompt, flatline screen, crash log in diagnostics |
| Security | strict CSP, HSTS, `noindex`/robots guards, security.txt, isolated deploy user |
| Export | PNG/JPEG/WebP/PSD, 1×/2×/4×, selection crop, layer ZIP, copy merged |
| PSD | flattened import (8/16-bit RGB/grayscale, raw/RLE) and flattened export |
| Sharing | AES-GCM links, ciphertext-only service, TTL/quota/rate limits, revoke ledger, viewer, editor handoff |
| Templates | six public starters, previews, gallery, `?template=<id>` links |
| Extension points | validated registries for filters/tools/actions/exporters/importers; command metadata; v1→v4 `.dpx` migrations |
| Ops | share health timer, Discord failure alerts, operations runbook, monitoring |
| Quality | 72 unit tests, 57 browser tests, syntax gate, performance budgets |

## Known limits

- PSD is **flattened only**; layer trees, masks, groups, and CMYK/PSB/ZIP data
  are rejected with explicit messages (#27).
- Working space is 8-bit sRGB; no ICC profiles, soft proof, or CMYK (#28).
- The compositor is Canvas2D; no GPU path yet (#26).
- Extension points are validated registries but still code-defined; no public plugin API (#25, #29).
- Template deep links open local starters; there is no server-side template
  registry.
- Share blobs are ephemeral and deliberately not backed up; a lost fragment key
  cannot be recovered.

## Next epics

- #25 Phase 1: manifest registries and a plugin boundary
- #26 Phase 2: WebGL2 compositor with dirty tiles
- #27 Phase 2: layered PSD import and export
- #28 Phase 2: color management and a 16-bit pipeline
- #29 Phase 4: plugin SDK and marketplace

## Verification

```sh
npm run verify        # version truth + syntax + unit + browser
npm run build         # dist/ with release-versioned asset URLs
npm run bench:ci      # performance budgets
```

Live checks:

```sh
curl -s https://deadpixel.deadplug.digital/version.json
curl -s https://deadpixel.deadplug.digital/v1/healthz
```

Operational detail: [`docs/OPERATIONS.md`](OPERATIONS.md). Architecture:
[`docs/ARCHITECTURE.md`](ARCHITECTURE.md). Decisions: [`docs/adr/`](adr/).
