# Vendored CH.404 network bar

Upstream: `https://deadplug.digital/signal/v1/`

| File | Upstream |
|---|---|
| `signal.css` | `/signal/v1/signal.css` |
| `signal.js` | `/signal/v1/signal.js` |
| `fonts/archivo-400.woff2` | `/signal/v1/fonts/archivo-400.woff2` |
| `fonts/archivo-900.woff2` | `/signal/v1/fonts/archivo-900.woff2` |
| `fonts/jetbrains-mono-400.woff2` | `/signal/v1/fonts/jetbrains-mono-400.woff2` |
| `fonts/vt323.woff2` | `/signal/v1/fonts/vt323.woff2` |

Pinned to signal bar `1.0.0`, fetched 2026-11-29.

Vendored so the editor is self-contained: the Electron shell ships a
`default-src 'self'` CSP that blocked the cross-origin tag, and the PWA cannot
precache assets it does not control. The bar still calls
`https://deadplug.digital/status.json` and `channels.json` at runtime for live
status; offline it degrades to "unknown" without blocking boot.

Update by re-fetching the six files and bumping this note; keep `signal.css`
and its `fonts/` directory siblings so the relative `@font-face` URLs resolve.
