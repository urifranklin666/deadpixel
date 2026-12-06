# Architecture decisions

| ADR | Status | Decision |
|---|---|---|
| [0001](0001-single-version-source.md) | accepted | `package.json` is the only version source; generated surfaces are checked |
| [0002](0002-cache-busted-deploys-and-csp.md) | accepted | release-versioned asset URLs, `no-cache` for unhashed files, strict CSP |
| [0003](0003-local-first-encrypted-shares.md) | accepted | share links store AES-GCM ciphertext; key stays in the URL fragment |
| [0004](0004-manifest-registries.md) | proposed | filters/tools/exporters/commands become manifests behind a plugin API |
| [0005](0005-gpu-compositor.md) | accepted (partial) | WebGL2 flat-layer compositor; Canvas2D fallback; groups and dirty tiles remain |
| [0006](0006-share-cache-isolation.md) | accepted | share routes bypass the service worker/edge caches; versioned `sw.js` |
| [0007](0007-flattened-psd-first.md) | accepted | flattened PSD first; layered PSD is the follow-up |
| [0008](0008-worker-rpc.md) | accepted | one envelope, progress, cancellation, and fallback for every dedicated worker |
| [0009](0009-layered-psd-import.md) | accepted | layered PSD import/export with the flattened composite as the fallback |

Proposed ADRs are direction, not shipped behavior. Accepted ADRs describe code
that exists and tests that enforce it.
