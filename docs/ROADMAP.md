# Roadmap

Status as of 2026-12-05. Work is tracked in GitHub Issues; this file records
the intent and the order.

## Phase 0 — Launchpad (done, v2.1.0)

- [x] Single source of version/build metadata
- [x] CI: unit, browser, benchmark, version truth
- [x] Tag release pipeline: Windows installer + GitHub release + atomic deploy
- [x] Isolated self-hosted deploy runner on the R630 (retired 2026-12-23; deploys are now a manual script)
- [x] Offline-safe boot
- [x] Update-safe service worker with an explicit reload prompt
- [x] Crash log in diagnostics

## Phase 1 — Shell and extension points (in progress)

- [x] Command deck (Ctrl+K) over commands, filters, adjustments, tools
- [x] Strict CSP in the local server, Electron, and nginx
- [x] Cache-busted deploy tree
- [x] Command registry and menu layout split into `site/js/commands.js`
- [x] UI primitives and export dialogs split into `site/js/ui/dom.js` and `site/js/ui/export.js`
- [ ] Split the remaining `ui.js`, `tools.js`, and `main.js` into panels, render, and io modules
- [x] Registry + manifests for filters, tools, actions, and commands (#25)
- [x] Exporter/importer manifests (#25)
- [x] `register*` APIs with duplicate-id validation (#25)
- [x] Command registry with `requiresDoc` (#25)
- [x] Basic enablement: `requiresDoc` and undo/redo state (#25)
- [x] Undo transactions and richer enablement (#25)
- [x] Worker RPC with typed messages, progress, and cancellation (#25)
- [x] `.dpx` migration table

Exit: a new filter, tool, and exporter can be added in one file without editing
the shell, and the browser suite still passes.

## Phase 2 — Credibility (next)

- [x] WebGL2 compositor for flat raster/text documents behind a flag; Canvas2D remains the fallback (#26)
- [x] Pass-through, isolated, masked, and semi-transparent group framebuffers in the GPU path (#26)
- [x] GPU sampling for all built-in adjustment filters (#26)
- [x] Per-layer texture cache keyed by revision
- [x] Dirty-rect composition for GPU and Canvas2D brush edits
- [x] 4K dirty-rect edits under 16 ms on both paths
- [x] Canvas2D partial composition with groups, masks, clipping, and adjustments
- [ ] Tiled invalidation beyond a single dirty rectangle; full 4K/8-layer compose under 100 ms
- [x] Flattened PSD import/export (8/16-bit RGB/grayscale in, 8-bit RGBA out)
- [x] Layered PSD import: names, offsets, visibility, opacity, blend, clipping, masks, groups (#27)
- [x] Layered PSD export: raster/text layers, groups, masks, clipping, blend, opacity, visibility (#27)
- [x] TIFF/AVIF/SVG import; TIFF and PDF export
- [ ] 16-bit/float pipeline and ICC color management; CMYK preview (#28)
- [x] Batch export: selection PNG, layer ZIP, copy merged
- [x] Recorded filter rituals saved locally and exposed in the command deck
- [ ] Command-level recorded actions beyond filter chains
- [x] Performance budgets enforced in CI

Exit: 4K/8-layer cached composite under 16 ms, full under 100 ms, and a PSD
round trip that preserves groups, masks, and text.

## Phase 3 — Online (share + templates only)

- [x] Client-side-encrypted share links (AES-GCM key in the URL fragment)
- [x] Sandboxed view-only share page
- [x] Local share ledger with copy and revoke
- [x] Template gallery with six public starters
- [x] Share viewer handoff into the editor (remix without a download)
- [x] Remix deep links for templates (`?template=<id>`)
- [x] TTL, quotas, rate limits, and cleanup for the share service
- [x] Cloudflare Tunnel + cache in front of the R630 origin

Exit: a project can be shared without an account and the server cannot read it.

## Phase 4 — Ecosystem

- [ ] Versioned plugin SDK (filter/tool/exporter/panel/command) (#29)
- [ ] Sandboxed worker plugins and a static marketplace index
- [ ] Scripting console over the command registry
- [ ] OBS and PS/Figma bridges

## Non-goals (for now)

- Accounts, cloud sync, and real-time collaboration. They conflict with the
  local-first promise and would dominate a quarter.
- First-party telemetry. The hosted site may use Cloudflare's cookieless edge
  analytics; project data never leaves the machine.
- Server-side rendering of user projects.

## Measures

- Performance: ms/MP and first preview frame, tracked by `npm run bench`.
- Reliability: cache-busted deploys, crash-free boot, offline start.
- Product: first export per session, share-link opens, template remixes,
  plugin installs (opt-in aggregate counts only).
