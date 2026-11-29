# ADR 0002 — Cache-busted deploys and a strict CSP

- **Status:** accepted, 2026-11-29
- **Context:** production on `deadpixel.deadplug.digital`

## Context

The site is served from unhashed paths (`js/main.js`, `css/ui.css`) through
nginx behind Cloudflare. nginx sent no `Cache-Control` for JavaScript, so
Cloudflare applied its default edge TTL. After the 2.1.0 deploy, the edge served
the 2.0.0 `main.js` with the 2.1.0 `index.html`, which silently produced a build
without the new boot stamp.

The app is also a high-value place for a strict CSP: no inline scripts, no
`eval`, no third-party scripts beyond the network bar, and blobs only for
generated images.

## Decision

1. `tools/build.mjs` writes `dist/` with `?v=<version>-<sha>` on every local
   module, stylesheet, worker, and font reference. New releases get new URLs;
   an old cached object can never be paired with a new document.
2. The shared nginx cache map defaults to `no-cache` for unhashed assets.
   Hashed `/a/` and `/assets/` trees keep `immutable`.
3. Production sends a strict CSP from nginx and the Electron shell:
   `default-src 'self'`, no inline script, `worker-src 'self' blob:`,
   `object-src 'none'`, `frame-ancestors 'none'`.
4. The hosted origin allows the Cloudflare edge beacon explicitly
   (`static.cloudflareinsights.com` script, `cloudflareinsights.com` connect).
   The beacon is cookieless page-view analytics; project data never leaves the
   machine.
5. `tools/serve.mjs` serves the same CSP locally, and the browser suite fails on
   any CSP violation.

## Consequences

- Deploys are safe to make while editors are open.
- Unchanged modules are downloaded again per release. Acceptable for ~10 small
  modules; a content-hashed build can restore long-term caching later.
- A CSP regression is a test failure, not a production surprise.
- Future share pages must use their own, even stricter, policy.
