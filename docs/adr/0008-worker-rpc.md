# ADR 0008 — One worker RPC protocol

- **Status:** accepted
- **Depends on:** Phase 1 roadmap

## Context

The processing, PNG-encode, and ZIP workers each grew their own message shape:
a bare `id`, ad-hoc payload fields, and a per-worker job map. Cancellation was
a terminated worker, progress was invisible, and a new worker meant copying the
same dispatch and fallback code. This is the worker half of the manifest
boundary: an extension should be able to define a job without re-implementing
transport.

## Decision

All dedicated workers use `site/js/worker-rpc.js`:

- Requests are `{ rpc: 1, id, type: 'request', kind, payload }`.
- Workers may emit `progress` messages, return a `result`, or return an `error`.
- `cancel` asks a cooperative handler to stop; the client can also terminate a
  worker when a synchronous kernel must be interrupted.
- A request may carry a main-thread `fallback` that runs when a Worker cannot be
  created or dies.
- `serveWorkerRpc` dispatches by `kind` and gives handlers `{ signal, progress }`.

The envelope version is part of the contract. A worker with an unknown version
is ignored rather than guessed at.

## Consequences

- New workers and future plugin jobs share transport, cancellation, and
  fallback behavior.
- Progress is available without a second channel; the Signal Rack reports
  per-module completion.
- Synchronous kernels still cannot be interrupted from inside the worker, so
  cancellation is cooperative between stages and termination is the escape
  hatch.
