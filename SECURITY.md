# Security policy

## Supported versions

Only the latest tagged release is supported. The hosted build at
<https://deadpixel.deadplug.digital> tracks `master` only through tagged
releases.

## Reporting a vulnerability

Use GitHub's private vulnerability reporting on
`urifranklin666/deadpixel` (Security → Report a vulnerability). Do not open a
public issue for a suspected vulnerability.

Include the version from Help → About (or `version.json`), the platform, and a
minimal reproduction. Do not attach private images or `.dpx` projects; a
synthetic document is enough.

## Scope

In scope:

- `.dpx` ZIP and metadata parsing (`site/js/io.js`)
- image decoding and canvas handling
- the Electron shell: navigation, window-open handling, local server, CSP
- service worker cache poisoning or cross-release mixing
- autosave and IndexedDB handling
- the encrypted share service (`server/share/`): ciphertext handling, TTL,
  rate limits, delete tokens, and the static viewer sandbox

Out of scope: denial of service through deliberately huge local files, browser
zero-days, and the third-party Cloudflare beacon (report those upstream).

## Design guarantees

- No account system, no uploads, no first-party telemetry.
- The Electron renderer runs with `contextIsolation`, no `nodeIntegration`, and
  a strict CSP; external links open in the system browser.
- The desktop server rejects path traversal and sets explicit MIME types.
- `.dpx` input is validated for app marker, version, dimensions, layer count,
  node shape, and total size before document construction.
- Hosted deploys are cache-busted per release and served with a strict CSP.
- Share links are AES-GCM encrypted in the browser; the service stores only
  ciphertext, a hash, an expiry, and a hashed delete token. The key travels in
  the URL fragment and never reaches the server.
- Delete tokens for links created on this browser are stored in local storage so
  they can be revoked; they are never sent anywhere except the delete request.

## Operational notes

The production deploy runner is a separate `deadpixel-deploy` user on
`deadplugdigital` with narrow sudoers rules (`systemctl reload nginx`,
`systemctl restart deadpixel-share`) and group write access to the site and
service directories. The share service runs as `deadpixel-share` with
`ProtectSystem=strict`, `ProtectHome=true`, and write access only to
`/srv/deadpixel-shares`. It runs only tag and manual release jobs.
