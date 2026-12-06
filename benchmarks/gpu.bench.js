import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

/* Hardware-dependent benchmark. Unlike bench:ci this intentionally asks for a
   GPU; on a machine without one Chromium may still report SwiftShader, which
   is exactly why the compositor is opt-in. */
const server = spawn('python3', ['-m', 'http.server', '4175', '--directory', 'site', '--bind', '127.0.0.1'], {
  stdio: 'ignore',
});
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  await wait(500);
  const browser = await chromium.launch({ headless: true, args: ['--enable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => sessionStorage.setItem('dp_booted', '1'));
  await page.goto('http://127.0.0.1:4175');
  const result = await page.evaluate(async () => {
    const { Layer } = await import('/js/engine.js');
    const app = window.deadpixel;
    const probe = document.createElement('canvas').getContext('webgl2');
    const info = probe?.getExtension('WEBGL_debug_renderer_info');
    const renderer = probe && info ? probe.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown';
    const measure = (width, height) => {
      app.newDoc(width, height, { name: 'GPU BENCH', bg: '#050505' });
      const blends = ['multiply', 'screen', 'overlay', 'darken', 'lighten', 'difference', 'soft-light'];
      for (let i = 1; i < 8; i++) {
        const layer = new Layer(width, height, 'Bench ' + i);
        layer.ctx.fillStyle = `rgba(${20 * i},${255 - 20 * i},${30 * i},.18)`;
        layer.ctx.fillRect(i * 30, i * 20, Math.round(width * .84), Math.round(height * .84));
        layer.blend = blends[i - 1];
        app.doc.addLayer(layer);
      }
      app.doc.changed();
      app.doc.setGPU(false);
      const cpuStart = performance.now();
      app.doc.compose();
      const cpu = performance.now() - cpuStart;
      app.doc.setGPU(true);
      const firstStart = performance.now();
      app.doc.compose();
      const first = performance.now() - firstStart;
      app.doc.layers[3].revision++;
      app.doc.changed();
      const warmStart = performance.now();
      app.doc.compose();
      const warm = performance.now() - warmStart;
      return { cpu, first, warm, active: app.doc.gpuActive };
    };
    return { renderer, hd: measure(1920, 1080), uhd: measure(3840, 2160) };
  });
  const line = (label, data) => console.log(
    `${label} Canvas2D ${data.cpu.toFixed(1)} ms  GPU first ${data.first.toFixed(1)} ms  GPU warm ${data.warm.toFixed(1)} ms  ${data.active ? 'active' : 'fallback'}`,
  );
  console.log('GPU: ' + result.renderer);
  line('1080p/8', result.hd);
  line('4K/8   ', result.uhd);
  await browser.close();
} finally {
  server.kill('SIGTERM');
}
