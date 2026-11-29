#!/usr/bin/env node
/* DEADPIXEL share service entrypoint. */
import { createShareServer } from './app.mjs';

const port = Number(process.env.PORT || 8791);
const host = process.env.HOST || '127.0.0.1';
const dir = process.env.SHARE_DIR || '/srv/deadpixel-shares';
const maxBytes = Number(process.env.MAX_BYTES || 64 * 1024 * 1024);
const maxTotalBytes = Number(process.env.MAX_TOTAL_BYTES || 20 * 1024 * 1024 * 1024);
const allowedOrigin = process.env.ALLOWED_ORIGIN || 'https://deadpixel.deadplug.digital';

const app = createShareServer({ dir, maxBytes, maxTotalBytes, allowedOrigin });
await app.ready;

app.server.listen(port, host, () => {
  console.log(`DEADPIXEL share service on http://${host}:${port} dir=${dir} max=${maxBytes}B origin=${allowedOrigin}`);
});

const shutdown = (signal) => {
  console.log(`share service ${signal}`);
  app.close().then(() => process.exit(0)).catch(() => process.exit(1));
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
