import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkerRpc, serveWorkerRpc, RPC_VERSION, RPC_TYPE } from '../site/js/worker-rpc.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));

class FakeWorker {
  constructor(onRequest) {
    this.onRequest = onRequest;
    this.onmessage = null;
    this.onerror = null;
    this.onmessageerror = null;
    this.sent = [];
    this.terminated = false;
  }
  postMessage(data, transfer) {
    this.sent.push({ data, transfer });
    queueMicrotask(() => this.onRequest?.(data, this));
  }
  emit(data) { this.onmessage?.({ data }); }
  terminate() { this.terminated = true; }
}

const envelope = (id, type, extra = {}) => ({ rpc: RPC_VERSION, id, type, ...extra });

test('worker rpc resolves results, forwards progress, and carries transfers', async () => {
  const progress = [];
  const rpc = createWorkerRpc({
    name: 'test',
    factory: () => new FakeWorker((data, worker) => {
      worker.emit(envelope(data.id, RPC_TYPE.PROGRESS, { value: { done: 1, total: 2 } }));
      worker.emit(envelope(data.id, RPC_TYPE.PROGRESS, { value: { done: 2, total: 2 } }));
      worker.emit(envelope(data.id, RPC_TYPE.RESULT, { value: data.payload.n * 2 }));
    }),
  });
  const result = await rpc.post('double', { n: 21 }, { transfer: [], onProgress: (value) => progress.push(value) });
  assert.equal(result, 42);
  assert.deepEqual(progress, [{ done: 1, total: 2 }, { done: 2, total: 2 }]);
  assert.equal(rpc.pending, 0);
});

test('worker rpc rejects errors as Error instances', async () => {
  const rpc = createWorkerRpc({
    name: 'test',
    factory: () => new FakeWorker((data, worker) => {
      worker.emit(envelope(data.id, RPC_TYPE.ERROR, { name: 'RangeError', message: 'nope' }));
    }),
  });
  await assert.rejects(rpc.post('bad', {}), (error) => {
    assert.equal(error.name, 'RangeError');
    assert.equal(error.message, 'nope');
    return true;
  });
});

test('worker rpc uses the main-thread fallback when the worker cannot start', async () => {
  const rpc = createWorkerRpc({ name: 'test', factory: () => { throw new Error('blocked'); } });
  const seen = [];
  const result = await rpc.post('double', { n: 4 }, {
    fallback: (request) => { seen.push(request.kind); return request.payload.n * 3; },
  });
  assert.equal(result, 12);
  assert.deepEqual(seen, ['double']);
});

test('worker rpc falls back after a worker error and rebuilds the worker', async () => {
  let built = 0;
  const rpc = createWorkerRpc({
    name: 'test',
    factory: () => {
      built++;
      const worker = new FakeWorker((data, self) => {
        if (data.payload.crash) self.onerror({ message: 'crashed' });
        else self.emit(envelope(data.id, RPC_TYPE.RESULT, { value: 'ok' }));
      });
      return worker;
    },
  });
  const fallback = () => 'fallback';
  assert.equal(await rpc.post('job', { crash: true }, { fallback }), 'fallback');
  assert.equal(rpc.pending, 0);
  assert.equal(await rpc.post('job', {}, { fallback }), 'ok');
  assert.equal(built, 2);
});

test('worker rpc cancellation aborts the job, notifies the worker, and settles once', async () => {
  let worker;
  const statuses = [];
  const rpc = createWorkerRpc({
    name: 'test',
    factory: () => (worker = new FakeWorker(() => { /* never answers */ })),
  });
  const controller = new AbortController();
  const pending = rpc.post('long', {}, {
    signal: controller.signal,
    onSettle: (info) => statuses.push(info.status),
  });
  controller.abort();
  await assert.rejects(pending, (error) => error.name === 'AbortError');
  assert.equal(worker.sent.at(-1).data.type, RPC_TYPE.CANCEL);
  assert.deepEqual(statuses, ['cancelled']);
  assert.equal(rpc.pending, 0);
});

test('worker rpc terminate rejects every pending job and recreates on demand', async () => {
  let built = 0;
  const rpc = createWorkerRpc({
    name: 'test',
    factory: () => {
      built++;
      return new FakeWorker(() => { /* hold */ });
    },
  });
  const first = rpc.post('one', {});
  const second = rpc.post('two', {});
  rpc.terminate();
  await assert.rejects(first, (error) => error.name === 'AbortError');
  await assert.rejects(second, (error) => error.name === 'AbortError');
  assert.equal(rpc.pending, 0);
  assert.equal(built, 1);
});

test('worker rpc cancels only matching jobs', async () => {
  const rpc = createWorkerRpc({ name: 'test', factory: () => new FakeWorker(() => { /* hold */ }) });
  const kept = rpc.post('keep', {});
  const dropped = rpc.post('drop', {});
  assert.equal(rpc.cancelWhere((job) => job.request.kind === 'drop'), 1);
  await assert.rejects(dropped, (error) => error.name === 'AbortError');
  assert.equal(rpc.pending, 1);
  rpc.terminate();
  await assert.rejects(kept, (error) => error.name === 'AbortError');
});

test('worker rpc server dispatches requests, progress, results, and errors', async () => {
  const messages = [];
  const scope = {
    name: 'fake-scope',
    postMessage: (data, transfer) => messages.push({ data, transfer }),
  };
  serveWorkerRpc(scope, {
    double(payload, { progress }) {
      progress({ done: 1, total: 1 });
      return { value: payload.n * 2, transfer: null };
    },
    fail() { throw new Error('kernel exploded'); },
    async wait(payload, { signal }) {
      await new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
      return payload;
    },
  });

  await scope.onmessage({ data: envelope(1, RPC_TYPE.REQUEST, { kind: 'double', payload: { n: 5 } }) });
  assert.deepEqual(messages[0].data, envelope(1, RPC_TYPE.PROGRESS, { value: { done: 1, total: 1 } }));
  assert.deepEqual(messages[1].data, envelope(1, RPC_TYPE.RESULT, { value: 10 }));

  await scope.onmessage({ data: envelope(2, RPC_TYPE.REQUEST, { kind: 'fail', payload: {} }) });
  assert.equal(messages[2].data.type, RPC_TYPE.ERROR);
  assert.equal(messages[2].data.message, 'kernel exploded');

  const waiting = scope.onmessage({ data: envelope(3, RPC_TYPE.REQUEST, { kind: 'wait', payload: {} }) });
  await scope.onmessage({ data: envelope(3, RPC_TYPE.CANCEL) });
  await waiting;
  assert.equal(messages[3].data.type, RPC_TYPE.ERROR);
  assert.equal(messages[3].data.name, 'Error');
});

test('worker rpc server ignores foreign or malformed envelopes', async () => {
  const messages = [];
  const scope = { postMessage: (data) => messages.push(data) };
  serveWorkerRpc(scope, {});
  await scope.onmessage({ data: { hello: 'world' } });
  await scope.onmessage({ data: { rpc: 99, id: 1, type: 'request' } });
  assert.deepEqual(messages, []);
});
