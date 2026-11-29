/* DEADPIXEL shared-transmission viewer — decrypts in the browser and renders
   the flattened project. Read-only: download the .dpx to edit it locally. */
import { openDpx } from './io.js';
import { decryptShare, shareIdFromPath } from './share.js';

const $ = (selector) => document.querySelector(selector);

function setStatus(title, detail, isError = false) {
  const titleEl = $('#share-title');
  const metaEl = $('#share-meta');
  if (titleEl) titleEl.textContent = title;
  if (metaEl) {
    metaEl.textContent = detail;
    metaEl.classList.toggle('err', isError);
  }
  document.body.classList.toggle('share-error', isError);
}

function fitCanvas(source) {
  const host = $('#share-stage');
  const canvas = $('#share-view');
  if (!host || !canvas || !source) return;
  const rect = host.getBoundingClientRect();
  const scale = Math.min(rect.width / source.width, rect.height / source.height, 1);
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(source.width * scale * dpr));
  canvas.height = Math.max(1, Math.round(source.height * scale * dpr));
  canvas.style.width = Math.round(source.width * scale) + 'px';
  canvas.style.height = Math.round(source.height * scale) + 'px';
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = scale < 1;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
}

async function boot() {
  const id = shareIdFromPath();
  const keyText = location.hash.replace(/^#/, '');
  if (!id) { setStatus('NO TRANSMISSION ID', 'This link is malformed.', true); return; }
  if (!keyText) { setStatus('KEY MISSING', 'The fragment with the decryption key is not in this link.', true); return; }

  setStatus('DECRYPTING…', 'The server only ever saw ciphertext.');
  let response;
  try {
    response = await fetch('/v1/share/' + id + '?t=' + Date.now(), { cache: 'no-store' });
  } catch (_) {
    setStatus('SIGNAL LOST', 'The share service is unreachable.', true);
    return;
  }
  if (!response.ok) {
    setStatus(response.status === 410 ? 'TRANSMISSION EXPIRED' : 'TRANSMISSION GONE',
      response.status === 410 ? 'The link passed its expiry and the ciphertext was destroyed.' : 'This share does not exist or was deleted.', true);
    return;
  }

  const expires = response.headers.get('x-share-expires');
  const payload = new Uint8Array(await response.arrayBuffer());
  let bytes;
  try {
    bytes = await decryptShare(payload, keyText);
  } catch (_) {
    setStatus('KEY REJECTED', 'The fragment does not decrypt this transmission.', true);
    return;
  }

  let doc;
  try {
    doc = await openDpx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  } catch (_) {
    setStatus('CORRUPT TRANSMISSION', 'The decrypted payload is not a valid .dpx project.', true);
    return;
  }

  const frame = doc.flattenedCanvas();
  setStatus(doc.name, `${doc.width}×${doc.height} · ${doc.flatLayers.filter((layer) => layer.type !== 'group').length} layers${expires ? ' · expires ' + new Date(expires).toLocaleString() : ''}`);
  fitCanvas(frame);
  window.addEventListener('resize', () => fitCanvas(frame));

  const editor = document.querySelector('#share-actions a');
  if (editor) editor.href = '/?share=' + id + location.hash;

  const download = $('#share-download');
  if (download) {
    download.hidden = false;
    download.addEventListener('click', () => {
      const blob = new Blob([bytes], { type: 'application/zip' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = (doc.name || 'deadpixel').toLowerCase().replace(/[^a-z0-9_-]+/g, '-') + '.dpx';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    });
  }
}

boot();
