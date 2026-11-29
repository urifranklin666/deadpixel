#!/usr/bin/env node
/* Regenerate the public template archive and its previews.
   Run from the repo root: node tools/make-templates.mjs */
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const PORT = 4180;
const OUT = 'site/templates';

const templates = [
  {
    id: 'midnight-broadcast',
    name: 'MIDNIGHT BROADCAST',
    description: 'The flagship bumper: condensed type, a red rule, and a watch instruction.',
    tags: ['broadcast', 'bumper', 'type'],
    sample: 'broadcast',
  },
  {
    id: 'xerox-gospel',
    name: 'XEROX GOSPEL',
    description: 'A photocopied sermon with a red gutter. High contrast, low mercy.',
    tags: ['print', 'xerox', 'type'],
    sample: 'xerox',
  },
  {
    id: 'signal-lost',
    name: 'SIGNAL LOST',
    description: 'Corrupted transmission card. Use it for outage stings and dead-air slates.',
    tags: ['broadcast', 'glitch', 'slate'],
    sample: 'signal',
  },
  {
    id: 'poster-18x24',
    name: 'POSTER 18×24',
    description: '3600×5400 print canvas with trim-safe red rails and a baseline grid.',
    tags: ['print', 'poster', 'canvas'],
    kind: 'poster',
    width: 3600,
    height: 5400,
  },
  {
    id: 'story-1080x1920',
    name: 'STORY 1080×1920',
    description: 'Vertical social canvas with a lower-third safe zone and red tick marks.',
    tags: ['social', 'vertical', 'canvas'],
    kind: 'story',
    width: 1080,
    height: 1920,
  },
  {
    id: 'sticker-sheet',
    name: 'STICKER SHEET',
    description: '2048×2048 cut grid for stamps, patches, and other merch crimes.',
    tags: ['print', 'sheet', 'canvas'],
    kind: 'sticker',
    width: 2048,
    height: 2048,
  },
];

const server = spawn(process.execPath, ['tools/serve.mjs'], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: 'ignore',
});
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  await wait(700);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => sessionStorage.setItem('dp_booted', '1'));
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.waitForSelector('#app:not([hidden])');
  await mkdir(OUT, { recursive: true });

  const index = [];
  for (const template of templates) {
    const result = await page.evaluate(async (def) => {
      const app = window.deadpixel;
      if (def.sample) {
        app.openSample(def.sample);
      } else {
        app.newDoc(def.width, def.height, { name: def.name, bg: '#050505' });
        const ctx = app.doc.activeLayer.ctx;
        const w = app.doc.width, h = app.doc.height;
        if (def.kind === 'poster') {
          ctx.fillStyle = '#ff2233';
          ctx.fillRect(0, 0, w, 28); ctx.fillRect(0, h - 28, w, 28);
          ctx.strokeStyle = 'rgba(234,234,234,.16)'; ctx.lineWidth = 2;
          for (let y = 120; y < h - 120; y += 120) { ctx.beginPath(); ctx.moveTo(120, y); ctx.lineTo(w - 120, y); ctx.stroke(); }
          ctx.strokeStyle = 'rgba(234,234,234,.28)'; ctx.strokeRect(120, 120, w - 240, h - 240);
          ctx.fillStyle = '#eaeaea'; ctx.font = '900 300px "Big Shoulders"'; ctx.textBaseline = 'top';
          ctx.fillText('DEAD', 180, 240); ctx.fillText('PIXEL', 180, 560);
          ctx.fillStyle = '#ff2233'; ctx.fillRect(180, 930, 520, 18);
          ctx.fillStyle = '#9b9b9b'; ctx.font = '64px VT323';
          ctx.fillText('TRIM SAFE / CH.404', 180, 1000);
        } else if (def.kind === 'story') {
          ctx.fillStyle = '#eaeaea'; ctx.font = '900 180px "Big Shoulders"'; ctx.textBaseline = 'top';
          ctx.fillText('NO', 90, 160); ctx.fillText('SIGNAL', 90, 330);
          ctx.fillStyle = '#ff2233'; ctx.fillRect(0, h - 320, w, 320);
          ctx.fillStyle = '#050505'; ctx.font = '56px VT323';
          ctx.fillText('VERTICAL TRANSMISSION / CH.404', 90, h - 240);
          ctx.strokeStyle = 'rgba(234,234,234,.25)'; ctx.lineWidth = 2;
          for (let y = 720; y < h - 360; y += 60) { ctx.beginPath(); ctx.moveTo(90, y); ctx.lineTo(90 + (y % 180 ? 24 : 48), y); ctx.stroke(); }
        } else if (def.kind === 'sticker') {
          ctx.strokeStyle = 'rgba(234,234,234,.22)'; ctx.lineWidth = 2;
          for (let i = 0; i <= 4; i++) {
            const p = (w / 4) * i;
            ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, h); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(w, p); ctx.stroke();
          }
          ctx.fillStyle = '#ff2233';
          for (let i = 1; i < 4; i++) for (let j = 1; j < 4; j++) ctx.fillRect((w / 4) * i - 4, (h / 4) * j - 4, 8, 8);
          ctx.fillStyle = '#eaeaea'; ctx.font = '900 120px "Big Shoulders"'; ctx.textBaseline = 'top';
          ctx.fillText('CUT', 40, 40);
        }
        app.doc.changed();
      }

      const { saveDpx } = await import('/js/io.js');
      const dpxBlob = await saveDpx(app.doc);
      const dpx = new Uint8Array(await dpxBlob.arrayBuffer());
      const previewBlob = await new Promise((resolve) => app.doc.flattenedCanvas().toBlob(resolve, 'image/png'));
      const preview = new Uint8Array(await previewBlob.arrayBuffer());
      const toBase64 = (bytes) => {
        let binary = '';
        for (const byte of bytes) binary += String.fromCharCode(byte);
        return btoa(binary);
      };
      return {
        dpx: toBase64(dpx),
        preview: toBase64(preview),
        width: app.doc.width,
        height: app.doc.height,
      };
    }, template);

    await writeFile(join(OUT, template.id + '.dpx'), Buffer.from(result.dpx, 'base64'));
    await writeFile(join(OUT, template.id + '.png'), Buffer.from(result.preview, 'base64'));
    index.push({
      id: template.id,
      name: template.name,
      description: template.description,
      tags: template.tags,
      width: result.width,
      height: result.height,
      file: template.id + '.dpx',
      preview: template.id + '.png',
    });
    console.log(`template ${template.id} ${result.width}x${result.height}`);
  }

  await writeFile(join(OUT, 'index.json'), JSON.stringify({ templates: index }, null, 2) + '\n');
  await browser.close();
} finally {
  server.kill('SIGTERM');
}
