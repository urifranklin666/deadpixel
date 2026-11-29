#!/usr/bin/env node
/* Generate the 1200×630 Open Graph card in the CH.404 palette. */
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const font = await readFile('site/fonts/big-shoulders-var.woff2');
const fontData = font.toString('base64');

const html = `<!doctype html>
<html><head><meta charset="utf-8"><style>
@font-face { font-family: "Big Shoulders"; src: url(data:font/woff2;base64,${fontData}) format("woff2"); font-weight: 100 900; }
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body { width: 1200px; height: 630px; }
body {
  position: relative; overflow: hidden; background: #050505; color: #eaeaea;
  font-family: "Big Shoulders", "Arial Narrow", sans-serif;
}
.grid {
  position: absolute; inset: 0;
  background:
    repeating-linear-gradient(0deg, rgba(255,52,40,.055) 0 1px, transparent 1px 46px),
    repeating-linear-gradient(90deg, rgba(255,255,255,.035) 0 1px, transparent 1px 46px);
}
.top { position: absolute; inset: 0 0 auto 0; height: 14px; background: #ff3428; }
.kicker {
  position: absolute; top: 52px; left: 64px;
  font: 700 16px/1 ui-monospace, Menlo, Consolas, monospace;
  letter-spacing: .28em; color: #b9b9b9;
}
.brand {
  position: absolute; top: 92px; left: 58px;
  font-size: 196px; font-weight: 900; line-height: .82; letter-spacing: -.015em;
  text-transform: uppercase; white-space: nowrap;
}
.brand em { color: #ff3428; font-style: normal; }
.deck {
  position: absolute; left: 64px; top: 420px; width: 660px;
  font: 500 30px/1.18 ui-monospace, Menlo, Consolas, monospace;
  letter-spacing: .02em; color: #d8d8d8;
}
.deck b { color: #ff3428; font-weight: 700; }
.tags {
  position: absolute; left: 64px; bottom: 54px;
  font: 700 14px/1 ui-monospace, Menlo, Consolas, monospace;
  letter-spacing: .18em; color: #8f8f8f;
}
.panel {
  position: absolute; right: 64px; top: 122px; width: 344px; height: 386px;
  border: 1px solid #3a3a3a; background: #0d0d0d;
  box-shadow: 16px 16px 0 rgba(255,52,40,.14);
}
.panel .bar { height: 10px; background: #ff3428; }
.panel .rows { padding: 22px 24px; display: grid; gap: 18px; }
.panel .row { border-bottom: 1px solid rgba(255,255,255,.12); padding-bottom: 12px; }
.panel .row span {
  display: block; font: 700 11px/1 ui-monospace, Menlo, Consolas, monospace;
  letter-spacing: .2em; color: #8d8d8d;
}
.panel .row b {
  display: block; margin-top: 8px; font-size: 40px; line-height: .9;
  letter-spacing: .01em; color: #eaeaea;
}
.panel .row:last-child { border-bottom: 0; }
.panel .row:last-child b { color: #ff3428; }
.checker {
  position: absolute; left: 0; right: 0; bottom: 0; height: 26px;
  background:
    repeating-conic-gradient(#1b1b1b 0 25%, #0a0a0a 0 50%) 0 0 / 26px 26px;
  border-top: 1px solid #2a2a2a;
}
</style></head><body>
<div class="grid"></div>
<div class="top"></div>
<div class="kicker">CH.404 // DEADPLUG.DIGITAL // TRANSMISSION</div>
<div class="brand">DEAD<em>PIXEL</em></div>
<div class="deck">RASTER SURGERY SUITE.<br><b>LAYERS · PSD · SIGNAL RACK · ENCRYPTED SHARE LINKS.</b></div>
<div class="tags">LOCAL-FIRST · NOTHING LEAVES YOUR MACHINE</div>
<div class="panel">
  <div class="bar"></div>
  <div class="rows">
    <div class="row"><span>01 / EDIT</span><b>LAYER TREE<br>+ MASKS</b></div>
    <div class="row"><span>02 / DAMAGE</span><b>SIGNAL<br>RACK</b></div>
    <div class="row"><span>03 / EXPORT</span><b>PNG · PSD<br>DPX</b></div>
  </div>
</div>
<div class="checker"></div>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.setContent(html, { waitUntil: 'load' });
await page.screenshot({ path: 'site/icons/og.png' });
await browser.close();
console.log('wrote site/icons/og.png');
