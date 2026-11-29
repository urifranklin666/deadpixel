/* DEADPIXEL share service — opaque ciphertext blobs with a TTL.
   No accounts, no plaintext, no directory listing. */
import { createServer } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const HOUR = 60 * 60 * 1000;
const ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function sendJson(response, status, body, headers = {}) {
  const payload = Buffer.from(JSON.stringify(body));
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    ...headers,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
  });
  response.end(payload);
}

function readBody(request, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    const fail = (status, message) => {
      if (settled) return;
      settled = true;
      reject(Object.assign(new Error(message), { status }));
      request.destroy();
    };
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) { fail(413, 'payload too large'); return; }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    request.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

export function createShareServer({
  dir,
  maxBytes = 64 * 1024 * 1024,
  maxTotalBytes = 20 * 1024 * 1024 * 1024,
  allowedOrigin = 'https://deadpixel.deadplug.digital',
  defaultTtlHours = 168,
  maxTtlHours = 720,
  rateLimitPerHour = 30,
  now = () => Date.now(),
  logger = console,
} = {}) {
  if (!dir) throw new Error('SHARE_DIR is required');

  const state = { totalBytes: 0, shares: 0, started: now() };
  const rate = new Map();
  let timer = null;
  let closed = false;

  const metaPath = (id) => join(dir, id + '.json');
  const dataPath = (id) => join(dir, id + '.enc');

  async function readMeta(id) {
    try {
      const meta = JSON.parse(await readFile(metaPath(id), 'utf8'));
      if (!meta || typeof meta.bytes !== 'number' || typeof meta.expires !== 'number') return null;
      return meta;
    } catch { return null; }
  }

  async function deleteFiles(id) {
    await unlink(metaPath(id)).catch(() => {});
    await unlink(dataPath(id)).catch(() => {});
  }

  async function removeShare(id) {
    const meta = await readMeta(id);
    await deleteFiles(id);
    if (meta) {
      state.totalBytes = Math.max(0, state.totalBytes - (meta.bytes || 0));
      state.shares = Math.max(0, state.shares - 1);
    }
  }

  async function scan() {
    let total = 0;
    let shares = 0;
    for (const name of await readdir(dir)) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -5);
      if (!ID_RE.test(id)) continue;
      const meta = await readMeta(id);
      if (!meta || meta.expires <= now()) { await deleteFiles(id); continue; }
      total += meta.bytes || 0;
      shares++;
    }
    state.totalBytes = total;
    state.shares = shares;
  }

  const ready = (async () => {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await scan();
    timer = setInterval(() => {
      if (closed) return;
      scan().catch((error) => logger.error('share cleanup failed', error));
    }, 10 * 60 * 1000);
    timer.unref?.();
  })();

  function clientIp(request) {
    const forwarded = String(request.headers['cf-connecting-ip'] || '').trim()
      || String(request.headers['x-forwarded-for'] || '').split(',')[0].trim()
      || request.socket.remoteAddress
      || 'unknown';
    return forwarded;
  }

  function allowRate(ip) {
    const stamp = now();
    let entry = rate.get(ip);
    if (!entry || entry.reset <= stamp) {
      entry = { count: 0, reset: stamp + HOUR };
      rate.set(ip, entry);
    }
    entry.count++;
    if (rate.size > 4096) {
      for (const [key, value] of rate) if (value.reset <= stamp) rate.delete(key);
    }
    return entry.count <= rateLimitPerHour;
  }

  function cors(request) {
    const origin = request.headers.origin;
    if (!allowedOrigin || origin !== allowedOrigin) return {};
    return {
      'Access-Control-Allow-Origin': origin,
      'Vary': 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Share-TTL, X-Delete-Token',
      'Access-Control-Max-Age': '600',
    };
  }

  async function create(request, response, headers) {
    if (!allowRate(clientIp(request))) {
      sendJson(response, 429, { error: 'rate limit reached — try again later' }, { ...headers, 'Retry-After': '3600' });
      return;
    }
    const type = String(request.headers['content-type'] || '').split(';')[0].trim();
    if (type !== 'application/octet-stream') {
      sendJson(response, 415, { error: 'content-type must be application/octet-stream' }, headers);
      return;
    }
    const declared = Number(request.headers['content-length'] || 0);
    if (declared > maxBytes) {
      sendJson(response, 413, { error: 'payload too large' }, headers);
      return;
    }

    let body;
    try {
      body = await readBody(request, maxBytes);
    } catch (error) {
      sendJson(response, error.status || 400, { error: error.message || 'bad request' }, headers);
      return;
    }
    if (!body.length) { sendJson(response, 400, { error: 'empty payload' }, headers); return; }
    if (state.totalBytes + body.length > maxTotalBytes) {
      sendJson(response, 507, { error: 'share storage is full' }, headers);
      return;
    }

    const requested = parseInt(String(request.headers['x-share-ttl'] || ''), 10);
    const ttlHours = Math.min(maxTtlHours, Math.max(1, Number.isFinite(requested) ? requested : defaultTtlHours));
    const createdAt = now();
    const expires = createdAt + ttlHours * HOUR;
    const id = randomBytes(16).toString('base64url');
    const deleteToken = randomBytes(24).toString('base64url');

    const meta = {
      id,
      created: new Date(createdAt).toISOString(),
      expires,
      bytes: body.length,
      sha256: sha256(body),
      deleteTokenHash: sha256(deleteToken),
    };
    const temp = dataPath(id) + '.tmp';
    await writeFile(temp, body, { mode: 0o600 });
    await writeFile(metaPath(id), JSON.stringify(meta), { mode: 0o600 });
    await rename(temp, dataPath(id));
    state.totalBytes += body.length;
    state.shares++;

    logger.log(`share created ${id} ${body.length}B ttl=${ttlHours}h`);
    sendJson(response, 201, {
      id,
      bytes: body.length,
      expires: new Date(expires).toISOString(),
      deleteToken,
    }, { ...headers, Location: '/v1/share/' + id });
  }

  async function get(id, response, headers) {
    const meta = await readMeta(id);
    if (!meta) { sendJson(response, 404, { error: 'share not found' }, headers); return; }
    if (meta.expires <= now()) {
      await removeShare(id);
      sendJson(response, 410, { error: 'share expired' }, headers);
      return;
    }
    let data;
    try { data = await readFile(dataPath(id)); } catch {
      await removeShare(id);
      sendJson(response, 404, { error: 'share not found' }, headers);
      return;
    }
    response.writeHead(200, {
      ...SECURITY_HEADERS,
      ...headers,
      'Content-Type': 'application/octet-stream',
      'Content-Length': data.length,
      'Content-Disposition': `attachment; filename="deadpixel-${id}.dpx.enc"`,
      'X-Share-Expires': new Date(meta.expires).toISOString(),
    });
    response.end(data);
  }

  async function remove(request, response, id, headers) {
    const meta = await readMeta(id);
    if (!meta) { sendJson(response, 404, { error: 'share not found' }, headers); return; }
    const token = String(request.headers['x-delete-token'] || '');
    const actual = Buffer.from(sha256(token));
    const expected = Buffer.from(String(meta.deleteTokenHash || ''));
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      sendJson(response, 403, { error: 'delete token rejected' }, headers);
      return;
    }
    await removeShare(id);
    logger.log(`share deleted ${id}`);
    response.writeHead(204, { ...SECURITY_HEADERS, ...headers });
    response.end();
  }

  const server = createServer(async (request, response) => {
    const headers = cors(request);
    const url = new URL(request.url || '/', 'http://share.local');
    try {
      if (request.method === 'OPTIONS') {
        response.writeHead(204, { ...SECURITY_HEADERS, ...headers });
        response.end();
        return;
      }
      if (url.pathname === '/v1/healthz' && request.method === 'GET') {
        sendJson(response, 200, {
          ok: true,
          shares: state.shares,
          bytes: state.totalBytes,
          uptimeSeconds: Math.floor((now() - state.started) / 1000),
        }, headers);
        return;
      }
      if (url.pathname === '/v1/share' && request.method === 'POST') {
        await create(request, response, headers);
        return;
      }
      const match = url.pathname.match(/^\/v1\/share\/([A-Za-z0-9_-]{16,64})$/);
      if (match && request.method === 'GET') { await get(match[1], response, headers); return; }
      if (match && request.method === 'DELETE') { await remove(request, response, match[1], headers); return; }
      sendJson(response, 404, { error: 'not found' }, headers);
    } catch (error) {
      logger.error('share request failed', error);
      if (!response.headersSent) sendJson(response, 500, { error: 'internal error' }, headers);
      else response.destroy();
    }
  });

  async function close() {
    closed = true;
    if (timer) clearInterval(timer);
    await new Promise((resolve) => server.close(resolve));
  }

  return { server, ready, close, state };
}
