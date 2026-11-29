# ADR 0006 — Share routes bypass the service worker and edge caches

- **Status:** accepted, 2026-11-29
- **Context:** encrypted share links, service worker, Cloudflare edge

## Context

The service worker cached every same-origin GET, including
`/v1/share/<id>` ciphertext and the `/s/<id>` viewer document. A revoked or
expired share could therefore be replayed from Cache Storage. The deploy build
also left the `sw.js` registration unversioned, so an edge-cached worker could
survive a release and keep the old caching behavior.

## Decision

1. The fetch handler returns early for `/v1/` and `/s/`; those routes are never
   written to Cache Storage and are never served from it.
2. The viewer and editor handoff fetch ciphertext with a per-request nonce and
   `cache: 'no-store'`, so an edge cache cannot resurrect deleted content.
3. `sw.js` is included in the release-query rewrite; the registration URL is
   `sw.js?v=<version>-<sha>` and CI asserts it.
4. The share service is the source of truth for expiry and deletion; a cached
   positive response must not outlive a `DELETE` or `410`.

## Consequences

- Shared links require a network connection; the viewer is not an offline app.
- Revocation is immediate for the next fetch, regardless of worker or edge
  state.
- A tab controlled by an old worker may need one update/reload to pick up the
  new bypass, but the new registration URL guarantees the upgrade.
- Ciphertext remains in the browser only as the decrypted in-memory document
  the recipient chose to open.
