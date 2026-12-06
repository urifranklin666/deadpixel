# Architecture

DEADPIXEL is a static, local-first raster editor. There is no application
server: the browser owns the document, the desktop shell is a local HTTP
wrapper, and the only network calls are the update manifest and the CH.404
network bar.

## Module map

| Module | Lines | Responsibility |
|---|---:|---|
| `site/js/engine.js` | ~1.4k | `Doc`, layer tree, history, selection, geometry, signal-mask ownership |
| `site/js/compositor.js` | ~340 | layer/group/adjustment rendering, clipping, masks, rack staging, preview jobs |
| `site/js/gl-compositor.js` | ~300 | optional WebGL2 path for flat raster/text documents; Canvas2D fallback |
| `site/js/tools.js` | ~1.7k | pointer tools and their overlays (brush, selections, crop, retouch, pen, transform) |
| `site/js/brushes.js` | ~530 | brush tips, stroke interpolation, stamps |
| `site/js/filters.js` | ~790 | filter registry, pixel kernels, signal-rack processing, cancellation |
| `site/js/io.js` | ~620 | `.dpx` read/write, image import, autosave, recent projects |
| `site/js/ui.js` | ~1.1k | menus, options bar, remaining dialogs, command deck |
| `site/js/ui/panels.js` | ~1.0k | color picker, brushes, layers, history, Signal Rack, navigator, histogram |
| `site/js/recipe.js` | ~20 | Signal Rack recipe hashes for URL fragments |
| `site/js/ui/dom.js` | ~80 | `$`, `el`, dialog rows/inputs, toasts, dialog shell |
| `site/js/ui/export.js` | ~100 | single-image and layer-archive export dialogs |
| `site/js/commands.js` | ~320 | command registry, preconditions, menu layout |
| `site/js/main.js` | ~1.1k | app state, viewport, input, boot, autosave timer, service worker |
| `site/js/pixelops.js` | ~220 | pure selection math (feather, exact grow/contract) |
| `site/js/psd.js` | ~760 | PSD reader/writer: flattened and layered trees, masks, groups, PackBits RLE |
| `site/js/tiff.js` | ~470 | TIFF reader/writer: endian, strips/tiles, LZW/DEFLATE/PackBits, RGB/gray/palette/CMYK, alpha |
| `site/js/packbits.js` | ~35 | PackBits coder shared by the PSD and TIFF writers |
| `site/js/lzw.js` | ~55 | TIFF LZW encoder with dictionary reset and early-change widths |
| `site/js/pdf.js` | ~80 | one-page PDF writer with a DCTDecode image XObject |
| `site/js/*-worker.js` | small | processing, zip, PNG encode workers |
| `site/js/actions.js` | ~70 | local filter-ritual storage: validation, caps, quota-safe reads/writes |
| `site/js/worker-rpc.js` | ~260 | typed worker requests, progress, cancellation, main-thread fallback |

| `site/js/share.js` | ~90 | AES-GCM share payloads, upload, link parsing |
| `site/js/share-view.js` | ~110 | read-only viewer: fetch, decrypt, render, download |
| `server/share/app.mjs` | ~300 | ciphertext store: TTL, quota, rate limit, delete tokens |

`engine.js` owns state. `compositor.js` owns pixels. `ui.js` and `main.js` own
the shell. Nothing else should reach into another module's canvases.

## Render and edit flow

```
pointer → tool.onDown/onMove/onUp → layer canvas + history entry
       → doc.changed() → compositor.invalidate()
       → requestAnimationFrame → compositor.composePreview()
       → view canvas (document) + overlays (selection, transform, masks)
```

The compositor caches per-layer content, group renders, and signal-rack
stages. A preview compose runs the rack in a worker at a reduced resolution
when the document is large; superseded jobs are cancelled by generation.
Full-resolution work runs synchronously before save/export.

Documents with a dirty rectangle—typically a brush stroke—clear and redraw only
that region under a 2D clip when the GPU path is unavailable. Groups, masks,
clipping, and adjustment layers are supported in the partial path; documents
with Signal Rack effects still take the full Canvas2D path.

`gl-compositor.js` is an optional WebGL2 path for raster/text documents,
layer masks, clipping, groups up to four levels deep, and every built-in
adjustment filter. Brush and mask strokes carry a dirty rectangle: changed
layer/mask pixels upload through `texSubImage2D`, passes run under a scissor
test, and only that region is copied back to the 2D frame. Pass-through groups
render inline; isolated groups render into a pooled framebuffer pair and blend
back with their own opacity, mask, clipping, and blend mode. Clipped adjustment
layers and non-Normal adjustment blends fall back to Canvas2D. The GPU canvas is
copied into the 2D frame. The policy is `auto` until toggled: 4-megapixel-and-up
documents use it when WebGL2 reports a hardware renderer; software renderers and
unsupported documents stay on Canvas2D. `VIEW ▸ Toggle GPU Compositor`,
`deadpixel.gpu`, and `?gpu=1/0` override the choice.

## History

History entries are closures plus a byte cost. Paint and mask strokes clone the
affected canvas; structural edits snapshot the layer topology and restore node
identity; Signal Rack edits record effect arrays, seeds, and touched mask
buffers. The history is capped by entry count and bytes, not time.

## Document format

`.dpx` is a ZIP of `doc.json`, PNG raster layers, and PNG mask coverage.

| Version | Adds |
|---|---|
| 1 | flat layers, document rack |
| 2 | painted signal masks, seeds |
| 3 | layer tree, layer masks, clipping |
| 4 | adjustment layers |

The reader validates the app marker, version, dimensions, layer count, and node
shape, then `migrateMeta` upgrades the metadata one version at a time
(v1 → v2 → v3 → v4). `docFromFiles` only builds a v4 tree; old projects are
normalized first. Older writers still emit v2 when no tree features are used.

## Workers

| Worker | Job |
|---|---|
| `processing-worker.js` | filter kernels and signal-rack stages |
| `io-worker.js` | ZIP compression via vendored fflate |
| `encode-worker.js` | OffscreenCanvas PNG encode |

Jobs use `worker-rpc.js`: `{ rpc: 1, id, type, kind, payload }` envelopes,
progress messages, cooperative cancellation, and a main-thread fallback when
the worker cannot start. Responses are matched against the active generation so
stale results never paint.

## Share links

`FILE ▸ Share Link…` serializes the document, encrypts it in the browser with
AES-GCM, and `POST`s the ciphertext to `/v1/share`. The response is an opaque id
and expiry; the link is `/s/<id>#<key>`. The fragment key is never sent.

`/s/<id>` is served by the static viewer (`share.html`), which fetches
`/v1/share/<id>`, decrypts, calls `openDpx`, and paints the flattened frame. The
`.dpx` download is offered for local editing, and OPEN DEADPIXEL hands the
decrypted bytes to the editor through `/?share=<id>#<key>`; the editor clears the
query and fragment after opening. The server (`server/share/`)
stores only ciphertext, a hash, an expiry, and a hashed delete token; it sweeps
expired blobs every ten minutes and rate-limits uploads by client IP.

The client keeps a local ledger (`deadpixel.shares`) of links it created,
including the delete token, so `FILE ▸ Manage Share Links…` can copy or revoke
them. A link created on another browser cannot be revoked locally; it still
expires.

## Templates

`site/templates/index.json` lists public starters with dimensions, tags, a
preview PNG, and a `.dpx`. `FILE ▸ New From Template…` (and the launch bay)
fetches the archive, renders a card grid, and opens the selected `.dpx` through
the normal validated reader. Templates are ordinary projects, not special
cases.

`tools/make-templates.mjs` drives the editor in Chromium and writes the `.dpx`,
the flattened preview, and the index, so the archive can be regenerated from the
same code users run.

## Delivery

`package.json` is the version source. `tools/version.mjs` writes
`site/js/version.js`, `site/version.json`, the service-worker cache name, and
the desktop manifests. `tools/build.mjs` copies `site/` to `dist/` and appends
`?v=<version>-<sha>` to every local module, stylesheet, worker, and font so an
edge cache cannot mix releases.

Production is nginx on `deadplugdigital` behind a Cloudflare tunnel. Deploys are
atomic release directories with a `current` symlink. The service worker
precaches a versioned shell, waits for the operator to accept an update, and
uses network-first navigation and cache-first immutable assets.

## Extension points

Filters, tools, actions, exporters, and importers register through
`createRegistry()` in `site/js/registry.js`: manifests are validated and
duplicate ids fail at module load. Commands use a keyed registry created per
app; each command carries `requiresDoc`, which the command deck uses instead of
guessing from its id. Export commands and the export dialog read
`exporterRegistry`; the file picker accept list reads `importerRegistry`.

Built-ins still live in `filters.js`, `tools.js`, and the remainder of `ui.js`.
Commands and the menu layout are split into `commands.js`; the rest of the file
split and the sandboxed plugin API remain #25 and #29.
