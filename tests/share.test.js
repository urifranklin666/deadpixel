import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createShareServer } from '../server/share/app.mjs';
import { encryptShare, decryptShare, shareIdFromPath } from '../site/js/share.js';

const quiet = { log() {}, error() {} };

async function boot(options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dp-share-'));
  const app = createShareServer({
    dir,
    allowedOrigin: 'https://example.test',
    logger: quiet,
    ...options,
  });
  await app.ready;
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  return {
    app,
    dir,
    base,
    async close() {
      await app.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test('share crypto round-trips and rejects the wrong key', async () => {
  const plain = new TextEncoder().encode('DEADPIXEL // TRANSMISSION');
  const { payload, keyText } = await encryptShare(plain);
  assert.ok(payload.length > plain.length);
  assert.ok(!Buffer.from(payload).includes(Buffer.from('TRANSMISSION')));
  assert.deepEqual(await decryptShare(payload, keyText), plain);

  const other = await encryptShare(plain);
  await assert.rejects(() => decryptShare(payload, other.keyText));
});

test('share paths expose only a valid id', () => {
  const id = 'A'.repeat(22);
  assert.equal(shareIdFromPath('/s/' + id), id);
  assert.equal(shareIdFromPath('/s/' + id + '/'), id);
  assert.equal(shareIdFromPath('/s/short'), null);
  assert.equal(shareIdFromPath('/js/main.js'), null);
});

test('share service stores, serves, and deletes opaque ciphertext', async () => {
  const share = await boot();
  try {
    const body = Buffer.alloc(256, 7);
    const created = await fetch(share.base + '/v1/share', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'x-share-ttl': '1' },
      body,
    });
    assert.equal(created.status, 201);
    const meta = await created.json();
    assert.match(meta.id, /^[A-Za-z0-9_-]{16,64}$/);
    assert.equal(meta.bytes, body.length);
    assert.ok(meta.deleteToken);
    assert.ok(Date.parse(meta.expires) > Date.now());

    const fetched = await fetch(share.base + '/v1/share/' + meta.id);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.headers.get('content-type'), 'application/octet-stream');
    assert.equal(fetched.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Buffer.from(await fetched.arrayBuffer()), body);

    const denied = await fetch(share.base + '/v1/share/' + meta.id, {
      method: 'DELETE',
      headers: { 'x-delete-token': 'wrong' },
    });
    assert.equal(denied.status, 403);

    const deleted = await fetch(share.base + '/v1/share/' + meta.id, {
      method: 'DELETE',
      headers: { 'x-delete-token': meta.deleteToken },
    });
    assert.equal(deleted.status, 204);
    assert.equal((await fetch(share.base + '/v1/share/' + meta.id)).status, 404);
  } finally {
    await share.close();
  }
});

test('share service enforces the size cap, expiry, CORS, and health', async () => {
  let clock = Date.now();
  const share = await boot({ maxBytes: 64, now: () => clock });
  try {
    const oversized = await fetch(share.base + '/v1/share', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.alloc(65),
    });
    assert.equal(oversized.status, 413);

    const created = await fetch(share.base + '/v1/share', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'x-share-ttl': '1' },
      body: Buffer.alloc(16, 1),
    });
    const meta = await created.json();
    clock += 2 * 60 * 60 * 1000;
    assert.equal((await fetch(share.base + '/v1/share/' + meta.id)).status, 410);

    const preflight = await fetch(share.base + '/v1/share', {
      method: 'OPTIONS',
      headers: { origin: 'https://example.test' },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://example.test');

    const health = await fetch(share.base + '/v1/healthz');
    assert.equal(health.status, 200);
    assert.equal((await health.json()).ok, true);
  } finally {
    await share.close();
  }
});

test('rate limit and total storage quota are enforced', async () => {
  const limited = await boot({ rateLimitPerHour: 2 });
  try {
    for (let index = 0; index < 2; index++) {
      const response = await fetch(limited.base + '/v1/share', {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: Buffer.alloc(8, index),
      });
      assert.equal(response.status, 201);
    }
    const blocked = await fetch(limited.base + '/v1/share', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.alloc(8, 9),
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers.get('retry-after'), '3600');
  } finally {
    await limited.close();
  }

  const full = await boot({ maxTotalBytes: 20 });
  try {
    const first = await fetch(full.base + '/v1/share', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.alloc(12, 1),
    });
    assert.equal(first.status, 201);
    const overflow = await fetch(full.base + '/v1/share', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.alloc(12, 2),
    });
    assert.equal(overflow.status, 507);
  } finally {
    await full.close();
  }
});
