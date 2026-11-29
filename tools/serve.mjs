#!/usr/bin/env node
/* DEADPIXEL local static server with production headers.
 *
 * Playwright and `npm run serve` both use this so the browser suite exercises
 * the same Content-Security-Policy the nginx vhost sends. */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const site = resolve(root, process.env.SITE_DIR || 'site');
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

const CSP = [
  "default-src 'self'",
  "script-src 'self' https://static.cloudflareinsights.com",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'self' https://deadplug.digital https://deadpixel.deadplug.digital https://cloudflareinsights.com",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const HEADERS = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  'Cache-Control': 'no-cache',
};

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';
    /* Mirror the nginx share route: /s/<id> serves the viewer shell. */
    if (/^\/s\/[A-Za-z0-9_-]{16,64}\/?$/.test(pathname)) pathname = '/share.html';
    const file = resolve(site, '.' + pathname);
    if (file !== site && !file.startsWith(site + sep)) {
      response.writeHead(403, HEADERS).end('forbidden');
      return;
    }
    const info = await stat(file).catch(() => null);
    const target = info?.isDirectory() ? resolve(file, 'index.html') : file;
    const body = await readFile(target).catch(() => null);
    if (!body) {
      response.writeHead(404, { ...HEADERS, 'Content-Type': 'text/plain' }).end('not found');
      return;
    }
    response.writeHead(200, {
      ...HEADERS,
      'Content-Type': MIME[extname(target)] || 'application/octet-stream',
      'Content-Length': body.length,
    });
    response.end(body);
  } catch (error) {
    response.writeHead(500, { ...HEADERS, 'Content-Type': 'text/plain' }).end('server error');
    console.error(error);
  }
});

server.listen(port, host, () => {
  console.log(`DEADPIXEL serving ${site} on http://${host}:${port} (production CSP)`);
});
