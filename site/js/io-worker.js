import './vendor/fflate.js';
import { serveWorkerRpc } from './worker-rpc.js';

serveWorkerRpc(self, {
  zip({ files }) {
    const zipped = fflate.zipSync(files, { level: 6 });
    return { value: zipped.buffer, transfer: [zipped.buffer] };
  },
});
