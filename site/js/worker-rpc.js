/* DEADPIXEL worker RPC.
 *
 * One dependency-free protocol for the dedicated workers: processing, PNG
 * encode, and ZIP. Requests, progress, results, errors, and cancellation all
 * carry the same envelope so a worker can be swapped or moved without touching
 * the caller. The client falls back to the main thread when a Worker cannot be
 * created or dies, which keeps the editor usable on locked-down browsers.
 *
 * Envelope: { rpc: 1, id, type: 'request'|'progress'|'result'|'error'|'cancel' }
 *
 * `serveWorkerRpc` is the matching worker-side dispatcher. Handlers receive
 * `{ signal, progress }`; return a value, or `{ value, transfer }` for buffers.
 */

export const RPC_VERSION = 1;

export const RPC_TYPE = Object.freeze({
  REQUEST: 'request',
  PROGRESS: 'progress',
  RESULT: 'result',
  ERROR: 'error',
  CANCEL: 'cancel',
});

function abortError(message = 'Superseded worker job') {
  if (typeof DOMException !== 'undefined') return new DOMException(message, 'AbortError');
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

function isRpcEnvelope(data) {
  return !!data && typeof data === 'object' &&
    data.rpc === RPC_VERSION && typeof data.id === 'number';
}

/* Create a client bound to one worker URL. The worker is constructed lazily on
   the first request and rebuilt after termination or an `error` event. */
export function createWorkerRpc({
  name,
  url = null,
  type = 'module',
  factory = null,
} = {}) {
  if (!name) throw new Error('worker rpc: name is required');
  if (!url && !factory) throw new Error('worker rpc: url or factory is required');

  const jobs = new Map();
  let worker = null;
  let sequence = 0;

  const makeWorker = () => {
    if (factory) {
      try { return factory(); } catch (_) { return null; }
    }
    if (typeof Worker === 'undefined') return null;
    try { return new Worker(url, { type }); } catch (_) { return null; }
  };

  const settle = (job, method, value) => {
    if (!jobs.has(job.id)) return false;
    jobs.delete(job.id);
    job.cleanup?.();
    job.onSettle?.({
      status: method === 'resolve' ? 'resolved' : 'rejected',
      value,
      error: method === 'reject' ? value : null,
      request: job.request,
      ms: performance.now() - job.started,
    });
    job[method](value);
    return true;
  };

  const rejectCancelled = (job) => {
    if (!jobs.has(job.id)) return false;
    jobs.delete(job.id);
    job.cleanup?.();
    const error = abortError();
    job.onSettle?.({
      status: 'cancelled',
      value: null,
      error,
      request: job.request,
      ms: performance.now() - job.started,
    });
    job.reject(error);
    return true;
  };

  const fallBack = (job, error) => {
    if (!jobs.has(job.id)) return;
    jobs.delete(job.id);
    job.cleanup?.();
    const started = job.started;
    Promise.resolve()
      .then(() => job.fallback(job.request))
      .then(
        (value) => {
          job.onSettle?.({
            status: 'fallback',
            value,
            error: null,
            request: job.request,
            ms: performance.now() - started,
          });
          job.resolve(value);
        },
        (fallbackError) => {
          job.onSettle?.({
            status: 'rejected',
            value: null,
            error: fallbackError,
            request: job.request,
            ms: performance.now() - started,
          });
          job.reject(fallbackError || error);
        },
      );
  };

  const dispatch = (event) => {
    const data = event?.data ?? event;
    if (!isRpcEnvelope(data)) return;
    const job = jobs.get(data.id);
    if (!job) return;
    if (data.type === RPC_TYPE.PROGRESS) {
      job.onProgress?.(data.value);
      return;
    }
    if (data.type === RPC_TYPE.RESULT) {
      settle(job, 'resolve', data.value);
      return;
    }
    if (data.type === RPC_TYPE.ERROR) {
      const error = new Error(data.message || `${name}: worker job failed`);
      error.name = data.name || 'Error';
      if (job.fallback) fallBack(job, error);
      else settle(job, 'reject', error);
    }
  };

  const failAll = (error) => {
    for (const job of [...jobs.values()]) {
      if (job.fallback) fallBack(job, error);
      else settle(job, 'reject', error);
    }
  };

  const ensureWorker = () => {
    if (worker) return worker;
    const created = makeWorker();
    if (!created) return null;
    created.onmessage = dispatch;
    created.onerror = (event) => {
      const error = new Error(event?.message || `${name}: worker failed`);
      failAll(error);
      created.terminate?.();
      if (worker === created) worker = null;
    };
    created.onmessageerror = () => {
      failAll(new Error(`${name}: worker message could not be decoded`));
    };
    worker = created;
    return worker;
  };

  /* Post one job. `fallback(request)` runs on the main thread when the worker
     is unavailable or fails. `signal` rejects the job and tells the worker to
     stop; synchronous kernels that cannot stop are terminated by the caller. */
  const post = (kind, payload, options = {}) => {
    const { transfer = [], signal = null, onProgress = null, fallback = null, onSettle = null } = options;
    if (signal?.aborted) return Promise.reject(abortError());
    const request = {
      rpc: RPC_VERSION,
      id: ++sequence,
      type: RPC_TYPE.REQUEST,
      kind,
      payload,
    };
    const target = ensureWorker();
    if (!target) {
      if (!fallback) return Promise.reject(new Error(`${name}: worker unavailable`));
      return Promise.resolve().then(() => fallback(request));
    }
    return new Promise((resolve, reject) => {
      const job = {
        id: request.id, request, resolve, reject, fallback, onProgress, onSettle,
        started: performance.now(), cleanup: null,
      };
      if (signal) {
        const onAbort = () => {
          try { target.postMessage({ rpc: RPC_VERSION, id: request.id, type: RPC_TYPE.CANCEL }); } catch (_) { /* dead worker */ }
          rejectCancelled(job);
        };
        signal.addEventListener('abort', onAbort, { once: true });
        job.cleanup = () => signal.removeEventListener('abort', onAbort);
      }
      jobs.set(request.id, job);
      try { target.postMessage(request, transfer); }
      catch (error) { fallBack(job, error); }
    });
  };

  const cancelWhere = (predicate) => {
    let count = 0;
    for (const job of [...jobs.values()]) {
      if (!predicate || predicate(job)) count += rejectCancelled(job) ? 1 : 0;
    }
    return count;
  };

  const terminate = () => {
    const current = worker;
    worker = null;
    cancelWhere();
    current?.terminate?.();
  };

  return {
    name,
    version: RPC_VERSION,
    post,
    cancelWhere,
    terminate,
    get worker() { return worker; },
    get pending() { return jobs.size; },
  };
}

/* Worker-side dispatcher. `scope` is the worker global (`self`). */
export function serveWorkerRpc(scope, handlers) {
  if (!scope || typeof scope.postMessage !== 'function') throw new Error('worker rpc: scope is required');
  if (!handlers || typeof handlers !== 'object') throw new Error('worker rpc: handlers are required');
  const inflight = new Map();

  const send = (id, type, value, transfer) => {
    if (transfer) scope.postMessage({ rpc: RPC_VERSION, id, type, value }, transfer);
    else scope.postMessage({ rpc: RPC_VERSION, id, type, value });
  };

  scope.onmessage = async (event) => {
    const data = event?.data ?? event;
    if (!isRpcEnvelope(data)) return;
    if (data.type === RPC_TYPE.CANCEL) {
      inflight.get(data.id)?.abort();
      return;
    }
    if (data.type !== RPC_TYPE.REQUEST) return;
    const controller = new AbortController();
    inflight.set(data.id, controller);
    const progress = (value) => send(data.id, RPC_TYPE.PROGRESS, value);
    try {
      const handler = handlers[data.kind];
      if (typeof handler !== 'function') throw new Error(`${scope.name || 'worker'}: unknown job "${data.kind}"`);
      const result = await handler(data.payload, { signal: controller.signal, progress });
      if (controller.signal.aborted) throw abortError();
      if (result && typeof result === 'object' && 'value' in result) {
        send(data.id, RPC_TYPE.RESULT, result.value, result.transfer);
      } else {
        send(data.id, RPC_TYPE.RESULT, result);
      }
    } catch (error) {
      scope.postMessage({
        rpc: RPC_VERSION,
        id: data.id,
        type: RPC_TYPE.ERROR,
        name: error?.name || 'Error',
        message: error?.message || String(error),
      });
    } finally {
      inflight.delete(data.id);
    }
  };

  return { inflight };
}
