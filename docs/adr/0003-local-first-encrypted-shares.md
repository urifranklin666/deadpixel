# ADR 0003 — Local-first, client-side-encrypted shares

- **Status:** accepted, 2026-11-29
- **Implemented by:** `site/js/share.js`, `site/js/share-view.js`, `server/share/`

## Context

DEADPIXEL promises that project data stays on the machine. The online growth
plan needs share links and a template gallery without turning the project into
an account-and-cloud product.

## Decision

The share service stores ciphertext only:

1. The browser generates an AES-GCM key and encrypts the `.dpx` before upload.
   The payload is `12-byte IV || ciphertext`.
2. The key lives in the URL fragment (`/s/<id>#<key>`) and is never sent.
3. The server stores an opaque 128-bit id, a SHA-256, an expiry, a size, and a
   hashed delete token. It cannot read the content.
4. `/s/<id>` serves a static viewer that decrypts in the browser, renders the
   flattened project, and offers the `.dpx` for download.
5. No account is required. Uploads are rate-limited, size-capped, and expire
   after 1–720 hours. Expired blobs are swept every ten minutes.
6. The service is a small Node process on the R630 behind the existing
   Cloudflare tunnel. The static app stays on the same origin.

## Consequences

- The server cannot read user projects; the privacy claim survives.
- Loss of the fragment key means loss of the share. That is documented in the
  viewer.
- Abuse handling is limited to metadata, size, and rate because content is
  opaque.
- Real-time collaboration is explicitly out of scope; it would require a
  different document model.
