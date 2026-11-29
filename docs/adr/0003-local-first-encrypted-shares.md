# ADR 0003 — Local-first, client-side-encrypted shares

- **Status:** proposed, 2026-11-29
- **Depends on:** Phase 3 roadmap

## Context

DEADPIXEL promises that project data stays on the machine. The online growth
plan needs share links and a template gallery without turning the project into
an account-and-cloud product.

## Decision

The share service stores ciphertext only:

1. The browser derives an AES-GCM key and encrypts the `.dpx` before upload.
2. The key lives in the URL fragment (`#k=...`) and is never sent to the server.
3. The server stores an opaque blob, an expiry, a size, and a content hash.
4. The view-only page fetches the blob and decrypts in the browser inside a
   sandboxed iframe with its own CSP.
5. No account is required. Uploads are rate-limited and size-capped; TTL and a
   takedown contact are part of the API from day one.

The service is a small Node process on the R630 behind the existing Cloudflare
tunnel. The static app stays on the same origin so share links work offline
once opened.

## Consequences

- The server cannot read user projects; the privacy claim survives.
- Loss of the fragment key means loss of the share. That is acceptable and
  documented.
- Abuse handling is limited to metadata and size because content is opaque.
- Real-time collaboration is explicitly out of scope; it would require a
  different document model.
