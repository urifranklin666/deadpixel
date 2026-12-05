import { serveWorkerRpc } from './worker-rpc.js';

serveWorkerRpc(self, {
  async png({ bitmap }) {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    bitmap.close();
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    const buffer = await blob.arrayBuffer();
    return { value: buffer, transfer: [buffer] };
  },
});
