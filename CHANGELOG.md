# Changelog

## 2.40.0

### Removed

- The network bar is gone. The editor no longer loads it, its fonts, or anything else from another site, and the content policy no longer allows it.

### Changed

- The interface drops the channel and transmission wording. New canvases, shared projects, and recent projects are called what they are.
- Two starters and their rituals have new names: AFTER MIDNIGHT and DEAD PIXELS. Links to the old ones still open.
- The intake line no longer runs into the headline on the start screen.

## 2.39.0

### Changed

- Panels moved to `site/js/ui/panels.js`: color picker, brushes, layers, history,
  Signal Rack, navigator, and histogram. `ui.js` is now ~1.1k lines of menus,
  options, dialogs, and command-deck wiring.

### Internal

- Recipe hash helpers moved to `site/js/recipe.js`.
- The service worker shell includes the new modules.

## 2.38.0

### Changed

- UI primitives moved to `site/js/ui/dom.js`: element lookup/creation, dialog rows, number inputs, toasts, and the dialog shell.
- Export dialogs moved to `site/js/ui/export.js`. `ui.js` now imports them and the shared primitives instead of carrying both implementations.
- `ui.js` dropped to ~2.1k lines; `commands.js`, `ui/dom.js`, and `ui/export.js` are the first `ui/` split.

## 2.37.0

### Changed

- Canvas2D partial composition now covers groups, layer masks, clipping, and adjustment layers. Only documents with document- or layer-level Signal Rack effects keep the full redraw path.
- Complex dirty renders are verified against a full redraw in the browser suite.

## 2.36.0

### Added

- Canvas2D dirty-rect composition for flat documents. When no groups, masks, clipping, adjustment layers, or Signal Rack effects are present, `compose()` clears and redraws only the reported dirty rectangle instead of the whole canvas.
- This makes brush edits fast on systems without a GPU and covers the Canvas2D fallback path.

### Measured

- 4K/9-layer Canvas2D partial compose measured ~6 ms versus ~136 ms for a full Canvas2D compose. The GPU path remains unchanged.

## 2.35.1

### Fixed

- `compose()` no longer discards the dirty rectangle while resetting the frame. Brush and mask strokes now actually take the scissored GPU path instead of silently doing a full compose.

### Measured

- 4K/9-layer dirty-rect composition now measures ~4–5 ms on the GTX 1660, versus ~297 ms for the initial full compose. This meets the 16 ms cached-edit target; full compose is still above the 100 ms target.

## 2.35.0

### Added

- Dirty-rect GPU composition for brush and mask strokes. `Stroke` tracks the affected rectangle, `withLayerSnapshot`/`withMaskSnapshot` forward it, and the compositor recomposes only that region with a scissor test.
- Changed layer and mask textures upload only the dirty sub-rectangle; the GL output and the 2D frame copy are limited to the same area.

### Changed

- Structural edits, filter runs, and tools that do not report bounds still take the full compose path.
- Groups and adjustment layers remain correct inside a partial compose.

### Measured

- 4K/9-layer partial compose measured ~36 ms versus ~292 ms for a full GPU compose on the GTX 1660. The dirty-rect path is a large improvement but still above the 16 ms roadmap target.

## 2.34.0

### Added

- CMYK TIFF import: photometric 5 files are converted to RGB with the standard `(1 - C)(1 - K)` style formula. Alpha samples still map to transparency; Lab, floating-point, and BigTIFF remain explicit rejections.

## 2.33.0

### Added

- The WebGL2 adjustment shader now covers every built-in adjustment filter: Brightness/Contrast, Hue/Saturation, Levels, Invert, Desaturate, Posterize, Threshold, Colorize, Vibrance, Photo Filter, and Exposure.
- HSL, levels, and colorize use shader equivalents of the CPU kernels; layer masks, opacity, and group context still work.

### Changed

- Clipped adjustment layers, adjustment layers with non-Normal blends, and adjustment layers used as a clip base still fall back to Canvas2D.

## 2.32.0

### Added

- The WebGL2 compositor now applies supported adjustment layers in shader: Brightness/Contrast, Invert, Desaturate, Posterize, Threshold, Vibrance, Photo Filter, and Exposure. Layer masks, opacity, and groups work with them.
- Adjustment layers using Hue/Saturation, Levels, or Colorize, clipped adjustment layers, and non-Normal adjustment blends fall back to Canvas2D.

### Internal

- Browser parity coverage stacks all supported adjustment filters over a gradient and checks the unsupported-filter fallback path.

## 2.31.0

### Changed

- Command definitions, precondition helpers, Signal presets, and the menu layout moved from `ui.js` into `site/js/commands.js`. Dialogs arrive through a small UI service object, so adding a command no longer means editing the 2.2k-line shell.
- The command deck and menus read the same command registry and menu layout as before; behavior and shortcuts are unchanged.

### Internal

- `commands.js` joins the service-worker shell; the full unit and browser suites still pass.

## 2.30.0

### Changed

- Recorded rituals remember whether they were captured against the document or the active layer. Running one from the command deck appends its chain to the matching Signal Rack.
- Older rituals without a scope keep applying to the document.

## 2.29.0

### Added

- Layer archive export now offers PNG, JPEG, WebP, flattened PSD, and TIFF from one format selector. Masks are applied to every file; JPEG layers composite on white, and the other formats keep alpha.
- Exporters declare `layerExport` in the registry, so the layer dialog and encoder use the same manifests as the single-image export path.
- The dialog exposes the quality slider only for formats that use it.

### Internal

- Browser coverage opens the TIFF archive and checks every entry name and the TIFF header.

## 2.28.0

### Changed

- The GPU compositor is now `auto` until the operator chooses otherwise: documents at or above 4 megapixels use it when WebGL2 reports a hardware renderer. Software renderers such as SwiftShader, smaller documents, and unsupported trees stay on Canvas2D.
- `VIEW ▸ Toggle GPU Compositor`, `deadpixel.gpu=on/off`, and `?gpu=1/0` still override the automatic choice.

## 2.27.0

### Added

- Export Selection now covers every registry format: PNG, JPEG, WebP, flattened PSD, PDF, and TIFF. `FILE ▸ EXPORT SELECTION` lists the available formats, and each command carries the same `NEEDS A SELECTION` precondition as the existing PNG action.
- Layered PSD is intentionally absent from the selection submenu because it writes the editable tree, not a crop.

### Internal

- Selection exporters are generated from `exporterRegistry`, so a new raster exporter gains the crop command automatically.

## 2.26.0

### Changed

- TIFF export now writes LZW-compressed strips instead of raw pixels. Flat colors, transparency, and repeated patterns shrink substantially; the file remains a standard 8-bit RGBA TIFF.
- PSD and TIFF writers share the PackBits and LZW coders through `site/js/packbits.js` and `site/js/lzw.js`.

### Fixed

- The TIFF LZW reader now applies TIFF's early-change rule when the code width grows from 9 to 10, 10 to 11, or 11 to 12 bits. Streams that crossed a boundary previously failed or decoded incorrectly.

## 2.25.0

### Added

- Tiled TIFF import: `TileWidth`, `TileLength`, `TileOffsets`, and `TileByteCounts` are decoded for chunky and planar files, including edge padding. Uncompressed, PackBits, LZW, and DEFLATE tiles work; strips remain the default path.

### Internal

- TIFF fixture generation covers tiles, and unit coverage compares tiled output against the equivalent strip decode for chunky, planar, PackBits, and LZW cases.

## 2.24.0

### Added

- The WebGL2 compositor now renders isolated, masked, semi-transparent, and nested groups up to four levels deep using a pooled framebuffer pair. Pass-through groups still render inline against the parent backdrop.
- Group results blend back with their own opacity, mask, clipping, and blend mode; clipping bases can be raster layers or group results.

### Internal

- Browser parity coverage adds pass-through versus isolated groups and a masked, semi-transparent, nested group case.

## 2.23.0

### Changed

- PSD export now writes PackBits RLE image data instead of raw pixels. Flattened exports and per-layer channels both compress, so flat or masked areas shrink substantially without changing what Photoshop or the DEADPIXEL reader sees.

### Internal

- The PSD writer shares the row packer with layered channel export; unit coverage checks the round trip and that a flat-color image is much smaller than its raw payload.

## 2.22.0

### Added

- Saved filter rituals appear in the command deck under `ACTION`. Running one appends its filter chain to the document Signal Rack as a single undo step.
- `site/js/actions.js` owns the ritual store: malformed records are dropped, duplicates are replaced, private-mode or quota failures are ignored, and the list is capped.

### Changed

- The command deck rebuilds its catalog each time it opens, so newly saved or deleted rituals appear without reloading.
- The Signal panel reads and writes the same validated ritual store.

## 2.21.0

### Added

- Optional WebGL2 compositor for raster/text documents, layer masks, clipping, and pass-through groups. Every blend mode in `BLEND_MODES` renders in one shader, layers cache as revision-keyed textures, and the result is copied into the existing 2D frame so readback, navigator, export, and tests are unchanged.
- `VIEW ▸ Toggle GPU Compositor` (also in the command deck) persists the choice in `deadpixel.gpu`; `?gpu=1` and `?gpu=0` override it per session. The path is off by default.
- GPU parity coverage compares all blend modes against Canvas2D, and the toggle/session behavior is covered in the browser suite.

### Changed

- Documents with isolated groups (masks, opacity, non-pass-through blend), adjustment layers, or Signal Rack effects stay on Canvas2D; context loss and unsupported documents fall back automatically.
- On a hardware-accelerated GTX 1660, 1080p/8 flat layers measured ~9 ms warm versus ~16 ms Canvas2D; 4K measured ~39 ms warm versus ~110 ms. Software WebGL (SwiftShader) is slower, which is why the flag is opt-in.

## 2.20.0

### Added

- Layered PSD import: layer names, offsets, visibility, opacity, blend modes, clipping, layer masks, and groups open as editable DEADPIXEL layers instead of one flattened bitmap.
- Layered PSD export (`FILE ▸ EXPORT ▸ Export Layered PSD…`): the document tree is written with raster/text layers, groups, masks, clipping, blend, opacity, and visibility. Adjustment layers must be flattened first; text is rasterized. No crop or scale is offered.
- PSD files whose layers carry effects, vector masks, or adjustment payloads fall back to the validated flattened composite rather than showing a visually different document. The toast says which path was taken.

### Internal

- The PSD reader keeps the flattened parser as the fallback and adds a descriptor pass over layer records and channel data. Unit fixtures cover offsets, masks, hidden layers, groups, clipping, and unsupported payloads; browser coverage opens layered and fallback files.

## 2.19.0

### Added

- TIFF import: classic little- or big-endian files with 8/16-bit unsigned samples, chunky or planar strips, RGB, grayscale, palette, and alpha. Uncompressed, LZW, DEFLATE, and PackBits strips decode; tiles, CMYK/Lab, floating-point samples, and BigTIFF are rejected with explicit messages.
- TIFF export: a flattened 8-bit RGBA file in one uncompressed strip.
- PDF export: a single-page file with the flattened frame embedded as a JPEG (`DCTDecode`), including selection crops and 1×/2×/4× scale.
- AVIF import through the existing image importer path.
- Command availability now names the missing precondition — `NEEDS A SELECTION`, `NO LAYER MASK`, `RASTER LAYER ONLY`, and so on — in the command deck, the menus, and shortcut handling.
- `History.transaction()` groups several edits into one undo step; Crop To Selection now records one entry instead of two.

### Changed

- The processing, PNG-encode, and ZIP workers share one typed RPC protocol with request ids, progress messages, cancellation, and a main-thread fallback. Signal Rack processing reports per-module progress.
- The native file picker derives its types from the importer registry, so a new importer reaches the desktop picker without a shell edit.

### Internal

- Unit coverage for the worker protocol, history transactions, PDF structure, TIFF decoding variants, and generated picker types; browser coverage for TIFF opening, PDF export, precondition labels, menu refresh, and single-step crop undo.

## 2.18.0

### Changed

- The `.dpx` reader normalizes v1, v2, and v3 metadata through a migration table to v4, then runs a single tree builder. The flat-layer branch is gone.
- Migration coverage checks active-layer selection, text layers, clipping defaults, and preserved seeds.
- Undo and redo commands expose enablement; the command deck marks them UNAVAILABLE when history cannot move.

### Fixed

- Older `.dpx` metadata that omitted visibility, opacity, or blend now opens with sane defaults instead of hidden or zero-opacity layers.

## 2.17.0

### Changed

- Exporters and importers are manifests in `site/js/formats.js`. Export commands, the export dialog (quality, extension, note), and the file-picker accept list now derive from those registries instead of hardcoded lists.
- `formats.js` joins the service-worker shell.

### Internal

- Unit coverage for exporter encoders, importer extension resolution, and the generated accept list.

## 2.16.0

### Changed

- Filters, tools, and actions now register through validated manifests (`site/js/registry.js`). Duplicate or malformed manifests fail at module load instead of shadowing a feature.
- Commands are registered per app with metadata; `requiresDoc` is part of the command manifest, so the command deck no longer guesses from id prefixes.
- `registry.js` joins the service-worker shell.

### Internal

- Unit coverage for duplicate ids, null-prototype command maps, and the built-in filter/tool/action inventories.

## 2.15.0

### Changed

- The command deck marks document-only directives as NEEDS DOCUMENT when no file is open and refuses to run them with an explicit toast instead of silently doing nothing. Help, open, template, and share-ledger commands stay available.

## 2.14.1

### Changed

- The share API sends `Retry-After: 3600` on a rate-limit response, and the unit test asserts it.
- `package.json` declares Node >= 22 and `.nvmrc` pins 22 for local and CI work.

### Docs

- ADRs 0006 (share cache isolation) and 0007 (flattened PSD first) record the last two irreversible decisions.

## 2.14.0

### Added

- Template cards expose COPY LINK, producing a `?template=<id>` remix deep link without needing the gallery.
- `npm run check:syntax` parses every first-party JavaScript module; CI runs it and `npm run verify` includes it. This catches syntax errors in generators, fixtures, and tools that the test suites never import.

## 2.13.0

### Added

- Built-in Signal Rack presets are now commands: they appear in the command deck as SIGNAL PRESET and under FILTER ▸ SIGNAL PRESETS. Applying one replaces the target rack in a single undo step.
- `/.well-known/security.txt` points researchers at the private advisory form.
- README carries the CI badge.

## 2.12.1

### Fixed

- The deploy build now versions the service-worker registration URL (`sw.js?v=<release>`). An unversioned `/sw.js` could be served from an old edge cache, leaving the previous worker active after an upgrade and silently keeping that worker's `/v1` caching behavior. CI asserts the versioned registration.

## 2.12.0

### Fixed

- The service worker no longer stores `/v1/` responses or `/s/` documents, so a revoked share cannot be replayed from Cache Storage and the viewer never serves a stale shell.
- Share fetches carry a per-request nonce and `cache: no-store`, so an edge cache cannot resurrect expired or deleted ciphertext.
- GitHub Pages is retired: the legacy `gh-pages` branch and Pages site are gone, and `master` now requires the CI checks with squash-only merges.

## 2.11.0

### Added

- Open Graph and Twitter card metadata with a generated 1200×630 transmission card (`site/icons/og.png`), so share links and search results stop looking like a blank tab.
- `?template=<id>` deep links open a starter from the archive and clear the query, enabling remix links without an account.
- `tools/make-og.mjs` regenerates the social card from the brand font and palette.

### Changed

- File-open failures now surface the parser message (for example the exact PSD limitation) instead of a generic toast.
- README carries an editor screenshot.

## 2.10.0

### Added

- Export scale: the export dialog offers 1×, 2×, and 4× for PNG, JPEG, WebP, and PSD, including selection crops. 2×/4× resample with high-quality smoothing and the dialog reports the output size.
- `site/robots.txt` disallows `/s/` and `/v1/` so shared transmissions and the API are not crawled.

### Changed

- PSD export uses the same crop/scale pipeline as the raster formats.
- The share service unit has a five-minute health timer that alerts Discord once on a transition, and the release deploy already restarts the unit.

## 2.9.0

### Added

- The shared-transmission viewer's OPEN DEADPIXEL action now hands the decrypted project straight to the editor, clears the `?share=` query and key fragment from the address bar, and prompts for a local save. Recipients can remix without downloading first.

### Changed

- The share viewer's editor link is built from the current share id and key instead of pointing at the bare app.
- CI now enforces benchmark budgets through `npm run bench:ci`; the bench job installs Chromium and fails on an order-of-magnitude regression.

## 2.8.0

### Added

- PSD export: a flattened 8-bit RGBA Photoshop file (version 1, raw image data), including the cropped region when exporting a selection. `FILE ▸ Export PSD…`.
- `encodePsd` in `site/js/psd.js`; the unit suite round-trips encoded pixels through the reader.

### Changed

- The export dialog omits the quality slider for PSD and states that it writes a flattened composite rather than a layer tree.

## 2.7.0

### Added

- Flattened PSD import: 8- and 16-bit RGB or grayscale Photoshop files, raw or PackBits RLE, opened as a document or placed as a layer. PSB, CMYK, indexed, Lab, and ZIP-compressed image data are rejected with explicit messages.
- `site/js/psd.js` reads the header, skips color/resources/layer sections, decodes channel planes, and composites RGBA without external dependencies.
- Unit fixtures cover raw, RLE, grayscale, 16-bit, and malformed files; e2e opens a 2×2 PSD and checks the first pixel.

### Changed

- File pickers, drag-and-drop, and the launch bay accept `.psd`; the parser is part of the service-worker shell.
- The import path explains that PSD opens as a flattened composite, not a layer tree.

## 2.6.0

### Added

- Contaminated archive: six public `.dpx` starters with previews — Midnight Broadcast, Xerox Gospel, Signal Lost, Poster 18×24, Story 1080×1920, and Sticker Sheet.
- FILE ▸ New From Template… and a TEMPLATES launch-bay action open the archive grid; selecting a card replaces the document with the starter.
- `tools/make-templates.mjs` regenerates the `.dpx` files, previews, and `index.json` from the editor itself.

### Changed

- The launch-bay primary actions wrap so the third action fits narrower screens.
- The template archive is served from `site/templates/` and cached on demand; it is not precached into the service worker shell.

## 2.5.0

### Added

- Share ledger: FILE ▸ Manage Share Links… lists links created on this browser with copy and revoke actions. Delete tokens stay in local storage; links created elsewhere still expire but cannot be revoked here.
- Share revocation uses the `X-Delete-Token` returned at creation; revoked ids are removed from the ledger and the ciphertext is deleted server-side.

### Fixed

- The local development server's CSP now allows the update endpoint, so `127.0.0.1` sessions no longer log a blocked `version.json` request.
- The share service unit alerts through `discord-failure-notify@` on failure, and the deploy runner was restarted after gaining the `deadpixel-share` group so synced files stay readable by the service.

## 2.4.0

### Added

- Share links: FILE ▸ Share Link… encrypts the project in the browser with AES-GCM and uploads only ciphertext. The result is a read-only transmission at `/s/<id>#<key>` with a 24-hour, 7-day, or 30-day expiry, a 64 MB cap, and no account.
- Shared-transmission viewer: decrypts in the browser, renders the flattened frame, shows dimensions and expiry, and downloads the `.dpx` for local editing.
- `server/share/`: a dependency-free Node service with TTL sweeps, per-IP rate limiting, a total-storage quota, opaque ids, hashed delete tokens, and no listing.
- Unit coverage for the crypto round trip, wrong-key rejection, size cap, expiry, CORS, health, and delete flow; e2e coverage for the encrypted upload and the viewer.

### Changed

- The About box and README now say plainly that nothing leaves the machine unless you create an encrypted share link.
- Release deploys sync and restart the share service next to the static site.

### Security

- The server stores ciphertext, a SHA-256, an expiry, and a hashed delete token. The fragment key never reaches the server.
- Share pages are `noindex`, same-origin, and covered by the strict CSP.

## 2.3.0

### Added

- EXPORT SELECTION (PNG): crops the flattened document to the active selection instead of exporting the whole canvas.
- EXPORT LAYERS AS ZIP: every visible raster/text layer becomes an individual PNG inside one archive, with masks applied. Blend modes, opacity, clipping, and document effects are called out in the dialog because they need Flatten/Export PNG to bake.
- Copy Merged (Ctrl+Shift+C): puts the composited frame on the clipboard as PNG.

### Changed

- Electron 45.5 and electron-builder 26.18 (Chromium 156) for the Windows shell; Playwright 1.65 for the browser suite.
- GitHub Actions moved to checkout/setup-node 7, upload-artifact 7, and download-artifact 8.

## 2.2.0

### Added

- Command deck (Ctrl+K or the ⌘K button in the menu bar): searchable access to every menu command, filter, adjustment, and tool, with arrow-key selection, Enter to execute, Esc to abort, and a recent-directives list.
- Diagnostics now export the capped local crash log written by the boot guard.

### Changed

- The hosted app sends a strict Content-Security-Policy from nginx and the Electron shell: no inline script, no eval, workers and blobs limited to the app origin.
- A cache-busted deploy tree (`dist/`) stamps every local module, stylesheet, worker, and font with the release id, so an edge cache can no longer mix a new document with stale code.
- The shortcuts dialog now matches the 2.0 bindings (Q is Quick Mask, P is Pen, J heals, O cycles Dodge/Burn/Sponge).

### Fixed

- Cloudflare served `js/main.js` from the previous release after a deploy because unhashed assets had no `Cache-Control`; the shared nginx cache map now defaults to `no-cache` and the deploy build versions every asset URL.
- The version stamp and About box no longer disagree after a deploy.
- Primary dialog buttons hover in signal red instead of leftover Photoshop blue.

## 2.1.0

### Added

- Single-source version and build metadata: `package.json` now drives the About box, boot line, update endpoint, service-worker cache name, `.dpx` diagnostics, and Windows installer link through the generated `site/js/version.js` and `site/version.json`.
- `npm run version:check` fails the build when any generated version surface has drifted.

### Changed

- The CH.404 network bar is now served from the DEADPIXEL origin instead of `deadplug.digital`, so it loads inside the desktop shell and survives offline startup.
- The service worker updates in the background and offers an explicit reload instead of mixing assets across releases.

## 2.0.0

### Added

- Selection refinement: SELECT ▸ Feather… (gaussian-style blur of the selection mask), Expand… and Contract… (exact Euclidean distance transform, rounded corners, soft 1px rims via the new pure-math `pixelops.js` module).
- Quick Mask (SELECT ▸ Quick Mask or Q): paint the selection with the brush, pencil, or eraser over a red rubylith preview — light fg adds coverage, dark fg or the eraser carves it away; exiting bakes the working mask into the document selection as one history entry.
- Transform modes (Ctrl+T options bar): SCALE (as before), SKEW (corner drag shears the quad, ±45° clamp), and DISTORT (four free corners mapped per-triangle for true perspective).
- Retouch tools: Healing Brush (J — per-dab median blending for blemish removal), Dodge, Burn, and Sponge (O cycles — live color-dodge / color-burn / saturation stroke dabs with exposure/flow control).
- Pen tool (P; SHAPE is now keyless): click anchors, drag for curve handles, click the first anchor to close; buttons convert the path to a selection, stroke it with the current brush, or delete it.

### Changed

- Select By Color lost its Q keybinding to Quick Mask (it stays reachable from the SELECT menu and the toolbar).
- The transform tool gained a MODE segment (Scale / Skew / Distort) in its options bar; switching modes resets the corresponding state.

### Compatibility

- All new features operate on the existing document, selection, and history primitives; .dpx project files are unchanged and fully compatible.

## 1.9.0

### Added

- Adjustment layers: non-destructive filter layers built on the 11 adjust-group kernels (Brightness/Contrast, Hue/Saturation, Levels, Invert, Desaturate, Posterize, Threshold, Colorize), plus three new filters — Vibrance, Photo Filter, and Exposure.
- LAYER ▸ NEW ADJUSTMENT LAYER submenu with live parameter preview, per-layer masking, group support, and parameter history.
- Pass Through group blending: groups with Pass Through render children directly against layers below the group instead of onto the flattened group contents.
- Navigator panel: live composite thumbnail with a draggable viewport box and zoom −/FIT/+ controls.
- Histogram panel: luminance and RGB views with mean/median readout.
- .dpx project format v4 storing adjustment layers with parameters and masks.

### Changed

- Layer panel thumbnails distinguish adjustment layers with an ƒ badge that opens the parameter dialog; blend select offers Pass Through for groups and coerces it on pixel layers.
- Painting, filters, transforming, moving, and nudging guard against adjustment layers, which have no pixel canvas; their masks remain paintable.

### Compatibility

- Documents carrying adjustment layers serialize as v4 bytes and require DEADPIXEL 1.9+ to edit; v1, v2, and v3 projects keep opening, and treeless documents without adjustment layers still serialize as v2.
- Adjustment layers merge onto pixel layers only; flattening bakes them into the flattened result.

## 1.8.0

### Added

- Layer groups: nest, reorder, toggle, move whole subtrees, group blend/opacity/lock.
- Layer masks: reveal-all / hide-all / from selection, brush and eraser mask painting, apply, delete, disable.
- Clipping masks with Photoshop-style clip chains.
- Layer panel rebuilt as a Photoshop-style tree with drag-drop reparenting, mask thumbnails, and a layer-mask popover.
- Arrow-key nudging and free transform for whole groups.
- .dpx project format v3 storing layer trees, layer masks, and clip state.

### Changed

- Neutral Photoshop-style dark UI replaces CRT chrome; menus follow Photoshop naming with a Layer Mask submenu.
- Panels reorganized into stacked tab groups (Color/Brush/Signal Rack above Layers/History).

### Compatibility

- Documents that use no tree features still serialize as v2 bytes, so existing DEADPIXEL versions open new files.
- Format-version-1 and v2 projects keep opening; masks and clipping only appear in v3 files.

## 1.5.0

### Added

- Memory-budgeted undo history.
- Worker-backed filters, Signal Rack processing, PNG encoding, and DPX compression.
- Incremental autosave with three rotating recovery generations and visible status.
- Document-level and active-layer Signal Racks.
- Per-module mix, luminance/alpha masks, mask inversion, and A/B snapshots.
- Reduced-resolution previews for large documents and cancellation of superseded jobs.
- DPX metadata validation and compatibility coverage.
- Unit and Playwright browser test suites, including offline startup.

### Changed

- Desktop shell navigation, local file serving, external URL handling, and response headers are hardened.
- Desktop, PWA cache, boot screen, and About version are aligned at 1.5.

### Compatibility

- Existing format-version-1 projects remain supported.
- New layer-rack metadata is optional and ignored by older project contents when absent.
- No project format version bump was required.
