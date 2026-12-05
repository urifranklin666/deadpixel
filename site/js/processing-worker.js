import { processFilterPixels, processSignalPixels } from './filters.js';
import { serveWorkerRpc } from './worker-rpc.js';

serveWorkerRpc(self, {
  filter({ buffer, w, h, filterId, params }) {
    const pixels = processFilterPixels(buffer, w, h, filterId, params);
    return { value: pixels.buffer, transfer: [pixels.buffer] };
  },
  signal({ buffer, w, h, effects, seed }, { signal, progress }) {
    const pixels = processSignalPixels(buffer, w, h, effects, seed, { signal, progress });
    return { value: pixels.buffer, transfer: [pixels.buffer] };
  },
});
