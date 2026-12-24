# Operations

Production for `deadpixel.deadplug.digital` is a static build served by Caddy
plus one small Node service, both in Docker on a single web VM behind a
Cloudflare tunnel. There is no application server for the editor itself.

This replaced the nginx, systemd, and self-hosted runner setup on 2026-12-23.

## Topology

| Piece | Where (on the web VM) |
|---|---|
| Containers and routes | `~/stack/compose.yaml`, `~/stack/Caddyfile` |
| Editor shell + templates | `~/stack/sites/deadpixel.deadplug.digital` |
| Previous build | `~/stack/sites/.deadpixel.deadplug.digital.old` |
| Share service code | `~/stack/deadpixel-share/{app.mjs,server.mjs}` |
| Share ciphertext | `/srv/deadpixel-shares/data` (own disk, 0700) |
| Share API | `deadpixel-share:8792`, proxied by Caddy at `/v1/` |
| Share viewer | `/s/<id>` → `share.html` |

[`deploy/compose.yaml`](../deploy/compose.yaml) and
[`deploy/Caddyfile`](../deploy/Caddyfile) are reference copies. Change them
together with the server.

TLS, HTTP/2, and DDoS handling are Cloudflare's; the origin only speaks HTTP
inside the Docker network and on loopback.

### Two addresses

The same build is served at `https://deadpixel.deadplug.digital/` (canonical)
and `https://deadplug.digital/deadpixel/`.

- Browser storage is per origin, so recovery snapshots, recent projects, and
  the share ledger do not carry over between the two.
- The app builds `/v1/`, `/s/<id>`, and `/?template=` from the site root. On
  `deadplug.digital`, `/v1/` reaches the same share service, and `/s/` and
  `/?template=` redirect to the subdomain.

## Deploy

Deploys are manual, from the operator's workstation. GitHub has no access to
the server.

```sh
deploy-deadpixel.sh [repo folder]   # default: the local deadpixel clone
```

The script lives with the operator's private host scripts. It clones the
latest local commit to a temporary folder, runs `tools/version.mjs` and
`tools/build.mjs`, uploads `dist/`, swaps it into place, then copies
`server/share/` and restarts the share container. Uncommitted changes are not
included.

Pushing a `vX.Y.Z` tag runs verification, builds the Windows installer, and
publishes the GitHub release. It does **not** update the site; run the script
after the release is published, because the app's update notice links to it.

### Rollback

Deploy an older tag from a separate clone:

```sh
git clone --branch vX.Y.Z https://github.com/urifranklin666/deadpixel /tmp/deadpixel-rollback
deploy-deadpixel.sh /tmp/deadpixel-rollback
```

### Cache rules

Everything is `no-cache`; the build makes each asset URL unique. The share API
sends `no-store`. HTML also sends `no-transform`, which stops Cloudflare
from editing it. Do not send that for other files: it turns off compression.

### Response headers

Caddy sets the CSP, Permissions-Policy, and the other security headers in the
`deadpixel_files` snippet. HSTS is sent only on the subdomain, because
`includeSubDomains` on `deadplug.digital` would cover every other site there.

## Share service

The container runs as an unprivileged user with a read-only filesystem, no
capabilities, no internet access, and write access only to the share disk. It
refuses to start if that disk is not mounted.

| Check | Command (in `~/stack`) |
|---|---|
| Health | `curl -s https://deadpixel.deadplug.digital/v1/healthz` |
| Container | `docker compose ps deadpixel-share` |
| Logs | `docker compose logs --tail 50 deadpixel-share` |
| Restart | `docker compose restart deadpixel-share` |
| Storage | `df -h /srv/deadpixel-shares` |

The service stores ciphertext only. It cannot read projects, and a lost URL
fragment cannot be recovered. Expired blobs are swept every ten minutes and on
startup.

## Monitoring and backups

- There is currently no uptime check or failure alert. The old Discord alerts
  went away with the old host.
- Docker restarts either container if it exits.
- The VM is backed up nightly. The share disk is deliberately excluded: shares
  are ephemeral, and a backup would keep revoked links' data.
- The app, templates, and code are in Git.

## Incident notes

- **Share API down**: existing and new share links fail until the container is
  restarted. The static editor is unaffected.
- **Bad release**: roll back as above.
- **Caddy config change has no effect**: the admin API is off, so apply changes
  with `docker compose up -d --force-recreate caddy`.
- **Cloudflare serves old code**: confirm the URL carries the current
  `?v=<version>-<sha>`; the build makes every asset URL unique. Do not purge
  blindly; check `cf-cache-status` first.
- **Service worker keeps old code**: the update dialog offers RELOAD; the
  registration URL is versioned, so a tab may need one reload.
- **Disk pressure**: shares cap at 20 GiB on a 24 GB disk and expire.

## Secrets

None live in the repo. The Cloudflare tunnel token is on the web VM and the SSH
deploy key is on the operator's workstation. Never commit `.env`, tokens,
recordings, or share blobs.
