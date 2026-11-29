# Operations

Production for `deadpixel.deadplug.digital` is a static nginx release plus one
small Node service on the `deadplugdigital` host (a 24-core R630 on the
tailnet), behind a Cloudflare tunnel. There is no application server for the
editor itself.

## Topology

| Piece | Where |
|---|---|
| Editor shell + templates | `/srv/www/deadpixel.deadplug.digital/current` (symlink) |
| Release history | `/srv/www/deadpixel.deadplug.digital/releases/<UTC>` (last 5) |
| Share service code | `/opt/deadpixel-share/{app.mjs,server.mjs}` |
| Share ciphertext | `/srv/deadpixel-shares` (`deadpixel-share:deadpixel-share`, 0700) |
| Share API | `127.0.0.1:8792`, proxied by nginx at `/v1/` |
| Share viewer | `/s/<id>` → `share.html` |
| Tunnel | `cloudflared@deadplug` → `http://127.0.0.1:80` |

`deadpixel.deadplug.digital` is a proxied Cloudflare record. TLS, HTTP/2, and
DDoS handling are Cloudflare's; the origin only speaks HTTP on loopback/the
tailnet.

## Deploy

`npm run build` writes `dist/` with `?v=<version>-<sha>` on every local module,
stylesheet, worker, font, and the service-worker registration. The release
workflow (tag `vX.Y.Z`) runs verification, builds the Windows installer,
publishes the GitHub release, then on the self-hosted `deadpixel` runner:

```sh
node tools/version.mjs          # stamp the tag commit
node tools/build.mjs            # dist/ with release query strings
site-deploy deadpixel.deadplug.digital "$GITHUB_WORKSPACE/dist"
rsync -a --delete --chown=deadpixel-deploy:deadpixel-share --chmod=D750,F640 \
  --exclude README.md server/share/ /opt/deadpixel-share/
sudo -n systemctl restart deadpixel-share
```

`site-deploy` rsyncs into a timestamped release and flips `current` with
`mv -T`, reloads nginx, and prunes to five releases. `site-rollback
deadpixel.deadplug.digital` returns to the previous release.

The deploy runner is the isolated `deadpixel-deploy` user
(`~/actions-runner`, labels `self-hosted`, `Linux`, `X64`, `deadpixel`). It has
narrow sudoers rules for `systemctl reload nginx` and `systemctl restart
deadpixel-share`, group access to `/srv/www/deadpixel.deadplug.digital` and
`/opt/deadpixel-share`, and no other privileges. It runs only tag/manual
release jobs; pull requests use GitHub-hosted runners.

### Cache rules

`/etc/nginx/conf.d/spa-cache-map.conf` defaults to `no-cache`. Only hashed
`/a/` and `/assets/` trees are `immutable`. Do not add `add_header` inside a
location that inherits the site headers; it silently drops the CSP and HSTS.

### Response headers

`/etc/nginx/snippets/deadpixel-csp.conf` (mirrored at
`deploy/nginx-deadpixel-csp.conf`) sets CSP, Permissions-Policy, and HSTS.
`/etc/nginx/snippets/deadpixel-share.conf` proxies `/v1/` and serves
`/s/<id>` from `share.html`.

## Share service

Unit: `deadpixel-share.service` (user `deadpixel-share`, `ProtectSystem=strict`,
`ProtectHome=true`, write access only to `/srv/deadpixel-shares`, `OnFailure`
to the Discord notifier). Health: `deadpixel-share-health.timer` every five
minutes; it alerts once on a transition.

| Check | Command |
|---|---|
| Health | `curl -s https://deadpixel.deadplug.digital/v1/healthz` |
| Unit | `sudo systemctl status deadpixel-share` |
| Timer | `systemctl list-timers deadpixel-share-health.timer` |
| Logs | `sudo journalctl -u deadpixel-share -n 50` |
| Storage | `sudo du -sh /srv/deadpixel-shares; sudo ls /srv/deadpixel-shares | wc -l` |

The service stores ciphertext only. It cannot read projects, and a lost URL
fragment cannot be recovered. Expired blobs are swept every ten minutes and on
startup. Share blobs are deliberately **not** backed up; the service is
ephemeral storage. The app, templates, and code are in Git.

## Monitoring and backups

- `site-uptime-check` (root cron, every 3 min) covers the public sites,
  including deadpixel.
- `discord-failure-notify@<unit>` fires for the share unit; the share health
  timer covers hangs.
- `backup-nightly` restic to the `/backup` mirror then Google Drive. It covers
  server state, not the ephemeral share directory.
- nginx logs rotate daily, 14 kept; journald holds unit logs.

## Incident notes

- **Share API down**: existing and new share links fail until
  `systemctl restart deadpixel-share`. The static editor is unaffected.
- **Bad release**: `site-rollback deadpixel.deadplug.digital`; if the service
  changed, check out the previous tag's `server/share/` and restart the unit.
- **Cloudflare serves old code**: confirm the URL carries the current
  `?v=<version>-<sha>`; the build makes every asset URL unique. Do not purge
  blindly; check `cf-cache-status` first.
- **Service worker keeps old code**: the update dialog offers RELOAD; the
  registration URL is versioned, so a tab may need one reload.
- **Disk pressure**: shares cap at 20 GiB and expire; templates and releases
  are small. `resource-watchdog` alerts at 85%.

## Secrets

None live in the repo. Cloudflare tunnel credentials are under
`/etc/cloudflared` on the host; the GitHub token is in the workstation keyring;
the runner registration is in `~/actions-runner/.runner`. Never commit
`.env`, tokens, recordings, or share blobs.
