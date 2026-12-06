# DEADPIXEL

[![CI](https://github.com/urifranklin666/deadpixel/actions/workflows/ci.yml/badge.svg)](https://github.com/urifranklin666/deadpixel/actions/workflows/ci.yml)

DEADPIXEL is a local-first raster editor for the browser and Windows. It includes layers, selections, brushes, text, filters, an optional WebGL2 compositor for layered documents, configurable multi-snapshot crash recovery, offline PWA support, native Save/Save As where supported, managed recent projects, layered PSD import and export with a flattened fallback, TIFF import and export, AVIF import, PDF export, and a nondestructive Signal Rack with painted masks, module-stage caching, and worker-backed document or per-layer processing.

It can also publish a read-only, client-side-encrypted share link: the browser encrypts the project, the server stores ciphertext, and the key never leaves the URL fragment. Links created on a browser are listed in FILE ▸ Manage Share Links… where they can be copied or revoked. Six public starters live in FILE ▸ New From Template….

![DEADPIXEL editor with the command deck open over the Midnight Broadcast starter](docs/assets/editor.png)

## Development

Serve `site/` with production headers (CSP included), or run the Electron shell:

```sh
npm run serve
cd desktop && npm start
```

Run verification from the repository root:

```sh
npm install
npm run verify      # version truth + unit + browser suites
npm run bench       # human-readable benchmarks
npm run bench:gpu   # hardware-dependent WebGL2 compositor comparison
npm run bench:ci    # budgets: fails on an order-of-magnitude regression
```

Build the Windows installer from `desktop/` with `npm run dist`.

## Versioning

`package.json` is the only version you edit. After a version bump or a
`CHANGELOG.md` edit, regenerate the derived surfaces:

```sh
npm run version         # site/js/version.js, site/version.json, SW cache, lockfiles
npm run version:check   # CI gate: fails when anything drifted
```

The deploy job restamps build metadata (`BUILD_ID`, `SW_CACHE`) on the server,
so the cache name always matches the commit that is actually live.

## Deployment

Production is `https://deadpixel.deadplug.digital`, served by nginx on the
`deadplugdigital` host behind a Cloudflare tunnel. GitHub Pages is retired; the
legacy `gh-pages` mirror was removed. `npm run build` writes
`dist/` with a `?v=<version>-<sha>` query on every local module, stylesheet,
worker, and font so the edge cannot pair a new document with stale code.
Releases are atomic: `site-deploy` rsyncs `dist/` into
`/srv/www/deadpixel.deadplug.digital/releases/<UTC>` and flips the `current`
symlink. `site-rollback` reverses it; the last five releases are kept.

Pushing a `vX.Y.Z` tag runs `.github/workflows/release.yml`: verification, the
Windows installer, the GitHub release, and the site deploy on the repo's
self-hosted `deadpixel` runner. The same job syncs `server/share/` into
`/opt/deadpixel-share` and restarts the `deadpixel-share` unit. nginx proxies
`/v1/` to it and serves `/s/<id>` from `share.html`. Pull requests and `master`
run CI only.

Host, runner, header, monitoring, and rollback details live in
[`docs/OPERATIONS.md`](docs/OPERATIONS.md).


## Project format

`.dpx` files are ZIP archives containing `doc.json`, PNG raster layers, and—when used—PNG Signal Rack masks. Format version 2 remains backward-compatible with version 1 projects produced by DEADPIXEL v1.0–v1.5. Unknown future format versions, malformed metadata, oversized canvases, and excessive layer counts are rejected before document construction.

## Privacy

All editing and recovery data stays on the local machine. DEADPIXEL has no
account system and no first-party telemetry. A share link is opt-in: the browser
encrypts the project, the service stores ciphertext it cannot read, and the key
stays in the URL fragment. The hosted site may use Cloudflare's cookieless edge
analytics for page views; project contents are never sent anywhere by default.
