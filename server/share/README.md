# DEADPIXEL share service

Opaque, expiring ciphertext blobs for `FILE ▸ Share Link…`.

The browser encrypts the `.dpx` with AES-GCM and keeps the key in the URL
fragment. This service only stores bytes, a SHA-256, an expiry, and a hashed
delete token. It cannot read a project.

## Run

```sh
SHARE_DIR=/tmp/deadpixel-shares PORT=8792 ALLOWED_ORIGIN=http://127.0.0.1:4173 \
  node server/share/server.mjs
```

| Env | Default | Meaning |
|---|---|---|
| `PORT` | `8792` | listen port |
| `HOST` | `127.0.0.1` | bind address; nginx proxies from localhost |
| `SHARE_DIR` | `/srv/deadpixel-shares` | ciphertext directory |
| `MAX_BYTES` | 64 MiB | per-upload cap (Cloudflare's free limit is 100 MiB) |
| `MAX_TOTAL_BYTES` | 20 GiB | storage quota |
| `ALLOWED_ORIGIN` | `https://deadpixel.deadplug.digital` | CORS origin |

## API

| Method | Path | Notes |
|---|---|---|
| `POST` | `/v1/share` | `application/octet-stream`, `X-Share-TTL` hours (1–720). Returns `{id, bytes, expires, deleteToken}` |
| `GET` | `/v1/share/<id>` | ciphertext, `no-store`, `X-Share-Expires`; `410` when expired |
| `DELETE` | `/v1/share/<id>` | requires `X-Delete-Token`; `204` |
| `GET` | `/v1/healthz` | `{ok, shares, bytes, uptimeSeconds}` |

Ids are 128 random bits, base64url-encoded. Files are `0600`; the directory is
`0700`. Expired shares are swept every 10 minutes and on startup. Uploads are
rate-limited per client IP (30/hour by default) using `CF-Connecting-IP`.

## Deploy

1. `useradd --system --home /srv/deadpixel-shares --shell /usr/sbin/nologin deadpixel-share`
2. `install -d -o deadpixel-deploy -g deadpixel-share -m 0750 /opt/deadpixel-share`
3. copy `app.mjs` and `server.mjs` to `/opt/deadpixel-share`
4. install `deploy/deadpixel-share.service` in `/etc/systemd/system`, then
   `systemctl daemon-reload && systemctl enable --now deadpixel-share`
5. include `deploy/nginx-deadpixel-share.conf` in the site vhost, `nginx -t`,
   `systemctl reload nginx`
6. allow the deploy runner to restart the unit:
   `deadpixel-deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart deadpixel-share`
7. install `deploy/deadpixel-share-health` in `/usr/local/bin` and the
   `.service`/`.timer` in `/etc/systemd/system`, then
   `systemctl enable --now deadpixel-share-health.timer`

The release workflow syncs `server/share/` into `/opt/deadpixel-share` and
restarts the unit after the site deploy.

## Limits

- No accounts, no listing, no content inspection.
- A lost fragment key means a lost share; there is no recovery.
- Abuse handling is metadata-only because the content is opaque.
