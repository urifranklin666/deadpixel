/* DEADPIXEL ui — menus, options bar, panels, dialogs, commands. */

import { BLEND_MODES, Selection, hexToRgb, rgbToHex, hsvToRgb, rgbToHsv, clamp, makeCanvas, setAdjustFilters } from './engine.js';
import { TOOLS, toolById, iconSvg } from './tools.js';
import { BRUSH_PRESETS, renderTip, STAMPS, renderStamp } from './brushes.js';
import { FILTERS, filterById, defaultParams, applyFilterToLayer, applyFilterToLayerAsync, processFilterPixelsAsync, BUILTIN_ACTIONS, seeded, processingStats } from './filters.js';
import { saveDpx, openDpx, downloadBlob } from './io.js';
import { SHARE_MAX_BYTES, SHARE_TTL_HOURS, encryptShare, uploadShare, shareLink, rememberShare, listShares, revokeShare } from './share.js';
import { APP_VERSION, BUILD_ID, INSTALLER_URL, RELEASE_URL, UPDATE_ENDPOINT } from './version.js';
import { buildCommands as buildCommandRegistry, MENU_LAYOUT } from './commands.js';
import { listActions, saveActions, removeAction } from './actions.js';

import { $, el, row, numInput, toast, dialog } from './ui/dom.js';
import { exportDialog, exportLayersDialog } from './ui/export.js';

export { toast, dialog };
export { APP_VERSION } from './version.js';
/* hand the adjustment kernels to the engine (compositor needs them; reverse
   dependency lives in the doc's filter lookup to avoid the import cycle) */
const ADJUSTABLE = FILTERS.filter(f => f.group === 'adjust');
setAdjustFilters(ADJUSTABLE);

export { recipeToHash, recipeFromHash } from './recipe.js';

export async function newDocDialog(app) {
  const res = await dialog('NEW TRANSMISSION', (body) => {
    const name = el('input'); name.type = 'text'; name.value = 'UNTITLED';
    const w = numInput(1280, 1, 8192), h = numInput(720, 1, 8192);
    const preset = el('select');
    [['', 'CUSTOM'], ['1280x720', 'HD 1280×720'], ['1920x1080', 'FULL 1920×1080'],
     ['1080x1080', 'SQUARE 1080'], ['1080x1920', 'STORY 1080×1920'],
     ['800x600', 'CRT 800×600'], ['640x480', 'VGA 640×480'], ['2048x2048', 'TEXTURE 2048'],
    ].forEach(([v, t]) => { const o = el('option', null, t); o.value = v; preset.appendChild(o); });
    preset.addEventListener('change', () => {
      if (!preset.value) return;
      const [pw, ph] = preset.value.split('x').map(Number);
      w.value = pw; h.value = ph;
    });
    const bg = el('select');
    [['transparent', 'TRANSPARENT'], ['#ffffff', 'WHITE'], ['#050505', 'BLACK'], ['fg', 'FOREGROUND COLOR']]
      .forEach(([v, t]) => { const o = el('option', null, t); o.value = v; bg.appendChild(o); });
    body.appendChild(row('Name', name));
    body.appendChild(row('Preset', preset));
    body.appendChild(row('Width px', w));
    body.appendChild(row('Height px', h));
    body.appendChild(row('Background', bg));
    return { name, w, h, bg };
  }, [
    { label: 'Cancel' },
    { label: 'Create', primary: true, value: (c) => {
      const w = clamp(parseInt(c.w.value) || 0, 1, 8192);
      const h = clamp(parseInt(c.h.value) || 0, 1, 8192);
      return { name: (c.name.value || 'UNTITLED').toUpperCase(), w, h, bg: c.bg.value };
    }},
  ]);
  if (res) {
    const bg = res.bg === 'fg' ? app.color.fg : res.bg;
    app.newDoc(res.w, res.h, { name: res.name, bg });
  }
  return res;
}

/* ---- selection radius prompts (feather / expand / contract) ---- */
async function selectRadiusDialog(title, label, def) {
  return dialog(title, (body) => {
    const n = numInput(def, 1, 250);
    body.appendChild(row(label, n));
    return { n };
  }, [
    { label: 'Cancel' },
    { label: 'OK', primary: true, value: (c) => {
      const v = clamp(parseInt(c.n.value) || 0, 1, 250);
      return v > 0 ? v : '__invalid__';
    }},
  ]);
}

/* ---- image / canvas size ---- */
async function imageSizeDialog(app) {
  const D = app.doc;
  const res = await dialog('IMAGE SIZE', (body) => {
    const w = numInput(D.width, 1, 8192), h = numInput(D.height, 1, 8192);
    const lock = el('input'); lock.type = 'checkbox'; lock.checked = true;
    const ratio = D.width / D.height;
    w.addEventListener('input', () => { if (lock.checked) h.value = Math.max(1, Math.round((parseInt(w.value) || 1) / ratio)); });
    h.addEventListener('input', () => { if (lock.checked) w.value = Math.max(1, Math.round((parseInt(h.value) || 1) * ratio)); });
    body.appendChild(row('Width px', w));
    body.appendChild(row('Height px', h));
    const lockRow = el('label', 'opt-check'); lockRow.append(lock, 'KEEP PROPORTIONS');
    body.appendChild(lockRow);
    return { w, h };
  }, [
    { label: 'Cancel' },
    { label: 'Resize', primary: true, value: (c) => ({ w: clamp(parseInt(c.w.value) || 1, 1, 8192), h: clamp(parseInt(c.h.value) || 1, 1, 8192) }) },
  ]);
  if (res) { D.resizeImage(res.w, res.h); app.fitView(); }
}
async function canvasSizeDialog(app) {
  const D = app.doc;
  const res = await dialog('CANVAS SIZE', (body) => {
    const w = numInput(D.width, 1, 8192), h = numInput(D.height, 1, 8192);
    const anchor = el('select');
    ['center', 'top-left', 'top', 'top-right', 'left', 'right', 'bottom-left', 'bottom', 'bottom-right']
      .forEach(v => { const o = el('option', null, v.toUpperCase()); o.value = v; anchor.appendChild(o); });
    body.appendChild(row('Width px', w));
    body.appendChild(row('Height px', h));
    body.appendChild(row('Anchor', anchor));
    return { w, h, anchor };
  }, [
    { label: 'Cancel' },
    { label: 'Apply', primary: true, value: (c) => ({ w: clamp(parseInt(c.w.value) || 1, 1, 8192), h: clamp(parseInt(c.h.value) || 1, 1, 8192), anchor: c.anchor.value }) },
  ]);
  if (res) { D.resizeCanvas(res.w, res.h, res.anchor); app.fitView(); }
}

/* ---- filter dialog with live preview ---- */
export async function filterDialog(app, filterId) {
  const D = app.doc;
  const layer = D.activeLayer;
  if (!layer) return;
  if (layer.type === 'text') { toast('RASTERIZE TEXT LAYER FIRST (Layer ▸ Rasterize)', true); return; }
  if (layer.type === 'adjust') { toast('ADJUSTMENT LAYER — FILTERS APPLY TO PIXEL LAYERS', true); return; }
  if (layer.locked) { toast('LAYER IS LOCKED', true); return; }
  const f = filterById(filterId);
  if (!f) return;
  const params = { ...defaultParams(filterId) };

  if (!f.params.length) {
    await D.withLayerSnapshotAsync(f.name, layer, () => applyFilterToLayerAsync(D, layer, filterId, params));
    app.noteFilter(filterId, params);
    app.requestRender();
    return;
  }

  const before = makeCanvas(layer.canvas.width, layer.canvas.height);
  before.getContext('2d').drawImage(layer.canvas, 0, 0);
  let previewTimer = null, previewGeneration = 0;
  const preview = () => {
    D.previewing = true;
    clearTimeout(previewTimer);
    const generation = ++previewGeneration;
    previewTimer = setTimeout(async () => {
      layer.ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
      layer.ctx.drawImage(before, 0, 0);
      const previewParams = { ...params };
      const input = layer.ctx.getImageData(0, 0, layer.canvas.width, layer.canvas.height);
      const pixels = await processFilterPixelsAsync(input.data, layer.canvas.width, layer.canvas.height, filterId, previewParams);
      if (generation !== previewGeneration) return;
      const output = layer.ctx.createImageData(layer.canvas.width, layer.canvas.height);
      output.data.set(pixels);
      layer.ctx.putImageData(output, 0, 0);
      if (D.selection) {
        const filtered = makeCanvas(layer.canvas.width, layer.canvas.height);
        filtered.getContext('2d').drawImage(layer.canvas, 0, 0);
        D.selection.maskCanvas(filtered);
        layer.ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
        layer.ctx.drawImage(before, 0, 0);
        layer.ctx.drawImage(filtered, 0, 0);
      }
      D.changed();
      app.requestRender();
    }, 60);
  };
  const restore = () => {
    D.previewing = false;
    previewGeneration++;
    clearTimeout(previewTimer);
    layer.ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
    layer.ctx.drawImage(before, 0, 0);
    D.changed();
    app.requestRender();
  };
  preview();

  const ok = await dialog(f.name.toUpperCase(), (body) => {
    for (const p of f.params) {
      const wrap = el('div', 'dlg-row');
      wrap.appendChild(el('label', null, p.label));
      const slider = el('input'); slider.type = 'range';
      slider.min = p.min; slider.max = p.max; slider.step = p.step; slider.value = params[p.key];
      slider.className = 'grow';
      const val = el('span', 'opt-val', String(params[p.key]));
      slider.addEventListener('input', () => {
        params[p.key] = parseFloat(slider.value);
        val.textContent = slider.value;
        preview();
      });
      wrap.append(slider, val);
      body.appendChild(wrap);
    }
  }, [
    { label: 'Cancel' },
    { label: 'Apply', primary: true, value: () => true },
  ]);

  restore();
  if (ok) {
    await D.withLayerSnapshotAsync(f.name, layer, () => applyFilterToLayerAsync(D, layer, filterId, params));
    app.noteFilter(filterId, params);
  }
  app.requestRender();
}

/* ---- adjustment layers ---------------------------------------------------- */

/* live, non-destructive param editor: slider ticks recompute the composite;
   OK commits through history, Cancel restores the previous params */
async function adjustmentLayerDialog(app, layer) {
  const D = app.doc;
  const f = filterById(layer.filter);
  if (!f || layer.type !== 'adjust') return;
  const before = { ...layer.params };
  let previewTimer = null, generation = 0;
  const applyPreview = () => {
    clearTimeout(previewTimer);
    const gen = ++generation;
    previewTimer = setTimeout(() => {
      if (gen !== generation) return;
      D.changed();
      app.requestRender();
    }, 60);
  };
  const ok = await dialog(f.name.toUpperCase(), (body) => {
    for (const p of f.params) {
      const wrap = el('div', 'dlg-row');
      wrap.appendChild(el('label', null, p.label));
      const slider = el('input'); slider.type = 'range';
      slider.min = p.min; slider.max = p.max; slider.step = p.step;
      slider.value = layer.params[p.key] ?? p.def;
      slider.className = 'grow';
      const val = el('span', 'opt-val', String(slider.value));
      slider.addEventListener('input', () => {
        layer.params[p.key] = parseFloat(slider.value);
        val.textContent = slider.value;
        applyPreview();
      });
      wrap.append(slider, val);
      body.appendChild(wrap);
    }
    body.appendChild(el('div', 'dlg-note', 'Adjusts every layer below this node. Paint its layer mask to limit where it bites.'));
  }, [
    { label: 'Cancel' },
    { label: 'OK', primary: true, value: () => true },
  ]);
  clearTimeout(previewTimer);
  if (ok) D.setAdjustParams(layer.id, { ...layer.params }, f.name);
  else { layer.params = { ...before }; D.changed(); }
  app.refreshLayers?.();
  app.requestRender();
}

/* ---- export ---- */
/* ---- templates ---- */
async function openTemplate(app, template) {
  try {
    toast('PULLING ' + template.name + '…');
    const response = await fetch('templates/' + template.file, { cache: 'no-store' });
    if (!response.ok) throw new Error('TEMPLATE UNAVAILABLE');
    const doc = await openDpx(await response.arrayBuffer());
    doc.name = template.name;
    app.attachDoc(doc);
    app.toast('TEMPLATE LOADED · ' + template.width + '×' + template.height);
  } catch (error) {
    toast(error?.message || 'TEMPLATE FAILED', true);
  }
}

async function templateGalleryDialog(app) {
  let archive;
  try {
    const response = await fetch('templates/index.json', { cache: 'no-store' });
    if (!response.ok) throw new Error('archive unavailable');
    archive = await response.json();
  } catch (_) {
    toast('TEMPLATE ARCHIVE UNREACHABLE', true);
    return;
  }
  const templates = Array.isArray(archive?.templates) ? archive.templates : [];
  const state = { chosen: null };
  const picked = await dialog('CONTAMINATED ARCHIVE', (body) => {
    body.appendChild(el('div', 'dlg-note',
      'Public starters from the CH.404 archive. Opening one replaces the current document; save first if the session matters.'));
    if (!templates.length) {
      body.appendChild(el('div', 'dlg-note', 'The archive is empty. Someone probably unplugged it.'));
      return state;
    }
    const grid = el('div', 'template-grid');
    for (const template of templates) {
      const cell = el('div', 'template-cell');
      const card = el('button', 'template-card');
      card.type = 'button';
      const image = el('img');
      image.src = 'templates/' + template.preview;
      image.alt = '';
      image.loading = 'lazy';
      const name = el('b');
      name.textContent = template.name;
      const meta = el('small');
      meta.textContent = `${template.width}×${template.height} · ${(template.tags || []).join(' / ')}`;
      const note = el('span', 'template-note');
      note.textContent = template.description;
      card.append(image, name, meta, note);
      card.addEventListener('click', () => {
        state.chosen = template;
        document.querySelector('#dialogs .dlg-foot .btn.primary')?.click();
      });
      const copy = el('button', 'template-link', 'COPY LINK');
      copy.type = 'button';
      copy.addEventListener('click', async () => {
        const link = `${location.origin}/?template=${template.id}`;
        try {
          await navigator.clipboard.writeText(link);
          copy.textContent = 'LINK COPIED';
        } catch (_) {
          copy.textContent = link;
        }
      });
      cell.append(card, copy);
      grid.appendChild(cell);
    }
    body.appendChild(grid);
    return state;
  }, [
    { label: 'Cancel' },
    { label: 'Open Selected', primary: true, value: (controls) => controls.chosen },
  ]);
  if (picked) openTemplate(app, picked);
}

/* ---- share ---- */
async function shareDialog(app) {
  const D = app.doc;
  if (!navigator.onLine) {
    toast('SHARING NEEDS A NETWORK — THE PROJECT STAYS LOCAL', true);
    return;
  }
  const ttlHours = await dialog('SHARE TRANSMISSION', (body) => {
    body.appendChild(el('div', 'dlg-note',
      'Encrypts this project in the browser, uploads ciphertext, and returns a link. ' +
      'The key stays in the URL fragment and never reaches the server. Anyone with the link ' +
      'can open a read-only copy until it expires.'));
    const ttl = el('select');
    for (const hours of SHARE_TTL_HOURS) {
      const option = el('option', null, hours === 24 ? '24 hours' : hours === 168 ? '7 days' : '30 days');
      option.value = String(hours);
      ttl.appendChild(option);
    }
    ttl.value = '168';
    body.appendChild(row('Expires', ttl));
    body.appendChild(el('div', 'dlg-note',
      `Payload limit ${Math.round(SHARE_MAX_BYTES / 1024 / 1024)} MB. Documents with many painted masks may not fit.`));
    return { ttl };
  }, [
    { label: 'Cancel' },
    { label: 'Create Link', primary: true, value: (controls) => parseInt(controls.ttl.value, 10) },
  ]);
  if (!ttlHours) return;

  try {
    toast('PACKING PROJECT…');
    const blob = await saveDpx(D);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes.length > SHARE_MAX_BYTES) throw new Error('PROJECT TOO LARGE FOR A SHARE LINK');
    const { payload, keyText } = await encryptShare(bytes);
    const result = await uploadShare(payload, { ttlHours });
    const link = shareLink(result.id, keyText);
    rememberShare({
      id: result.id,
      keyText,
      expires: result.expires,
      deleteToken: result.deleteToken,
      name: D.name,
      created: Date.now(),
    });
    await dialog('LINK ARMED', (body) => {
      body.appendChild(el('div', 'dlg-note',
        `Read-only copy available until ${new Date(result.expires).toLocaleString()}. The server stores ciphertext only.`));
      const input = el('input');
      input.type = 'text';
      input.id = 'share-link';
      input.className = 'grow';
      input.readOnly = true;
      input.value = link;
      input.addEventListener('focus', () => input.select());
      body.appendChild(input);
      const copy = el('button', 'btn primary', 'COPY LINK');
      copy.type = 'button';
      copy.addEventListener('click', async () => {
        try {
          if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(link);
          else { input.select(); document.execCommand('copy'); }
          copy.textContent = 'COPIED';
        } catch (_) {
          input.select();
          copy.textContent = 'SELECTED — CTRL+C';
        }
      });
      body.appendChild(copy);
    }, [{ label: 'Close', primary: true, value: () => true }]);
  } catch (error) {
    toast(error?.message || 'SHARE FAILED', true);
  }
}

/* ---- share ledger ---- */
async function shareLedgerDialog(app) {
  await dialog('SHARE LEDGER', (body) => {
    const shares = listShares();
    if (!shares.length) {
      body.appendChild(el('div', 'dlg-note',
        'No links created on this browser. Links created elsewhere cannot be copied or revoked here; expiry still applies everywhere.'));
      return;
    }
    for (const share of shares) {
      const rowEl = el('div', 'share-row');
      const info = el('div', 'share-info');
      const name = el('b');
      name.textContent = share.name || 'UNTITLED';
      const sub = el('small');
      sub.textContent = `${new Date(share.expires).toLocaleString()} · /s/${share.id.slice(0, 10)}…`;
      info.append(name, sub);
      const actions = el('div', 'share-actions');
      const copy = el('button', 'btn', 'COPY');
      copy.type = 'button';
      copy.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(shareLink(share.id, share.keyText));
          copy.textContent = 'COPIED';
        } catch (_) { toast('CLIPBOARD REFUSED', true); }
      });
      const revoke = el('button', 'btn', 'REVOKE');
      revoke.type = 'button';
      revoke.addEventListener('click', async () => {
        try {
          await revokeShare(share.id, share.deleteToken);
          revoke.textContent = 'REVOKED';
          revoke.disabled = true;
          copy.disabled = true;
          toast('SHARE REVOKED');
        } catch (error) { toast(error?.message || 'REVOKE FAILED', true); }
      });
      actions.append(copy, revoke);
      rowEl.append(info, actions);
      body.appendChild(rowEl);
    }
    body.appendChild(el('div', 'dlg-note',
      'Only links created on this browser carry a delete token. Expiry still applies everywhere.'));
  }, [{ label: 'Close', primary: true, value: () => true }]);
}

/* ---- about / shortcuts / windows ---- */
function aboutDialog() {
  dialog('ABOUT', (body) => {
    body.appendChild(el('div', 'about-hero', 'DEAD<em>PIXEL</em>'));
    body.appendChild(el('div', 'about-osd', 'LOCAL-FIRST IMAGE EDITOR · v' + APP_VERSION + ' · BUILD ' + BUILD_ID));
    body.appendChild(el('div', 'dlg-note',
      'A full-blooded editor running entirely in your browser — layer groups, masks, clipping masks and blend modes included. Nothing you make here leaves your machine unless you deliberately create an encrypted share link; even then the server only stores ciphertext. No accounts, no telemetry. Just you and the pixels.<br><br>' +
      'By <a href="https://deadplug.digital" target="_blank" rel="noopener">deadplug.digital</a> · CH.404'));
  }, [{ label: 'Close', primary: true, value: () => true }]);
}
function shortcutsDialog() {
  const rows = [
    ['Ctrl+K', 'Command deck — tools, filters, every command'],
    ['V', 'Move'], ['M', 'Marquee'], ['L', 'Lasso'], ['W', 'Magic wand'], ['Q', 'Quick mask'], ['C', 'Crop'],
    ['I', 'Eyedropper'], ['B', 'Brush'], ['N', 'Pencil'], ['E', 'Eraser'], ['S', 'Clone stamp'],
    ['U', 'Smudge'], ['J', 'Healing brush'], ['O', 'Dodge / Burn / Sponge'], ['G', 'Fill / Gradient'], ['K', 'Stamp'], ['T', 'Text'],
    ['P', 'Pen'], ['H', 'Hand'], ['Z', 'Zoom'], ['X', 'Swap colors / mask fg'], ['[ ]', 'Brush size'],
    ['Space+drag', 'Pan'], ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / Redo'],
    ['Ctrl+T', 'Free transform'], ['Ctrl+A / Ctrl+D', 'Select all / Deselect'],
    ['Ctrl+Shift+I', 'Invert selection'], ['Ctrl+J', 'Duplicate layer'],
    ['Ctrl+E', 'Merge down / merge group'], ['Ctrl+F', 'Repeat last filter'],
    ['Ctrl+G', 'Group layers'], ['Ctrl+Alt+G', 'Create / release clipping mask'],
    ['Ctrl+S', 'Save .dpx'], ['Ctrl+Shift+S', 'Save as'], ['Ctrl+O', 'Open'], ['Ctrl+Shift+E', 'Export PNG'],
    ['Ctrl+Shift+C', 'Copy merged frame'],
    ['Ctrl+= / Ctrl+-', 'Zoom in / out'], ['Ctrl+0 / Ctrl+1', 'Fit / 100%'],
    ['Del', 'Clear selection'], ['Ctrl+V', 'Paste image'],
  ];
  dialog('KEYBOARD SHORTCUTS', (body) => {
    const g = el('div', 'short-grid');
    rows.forEach(([k, d]) => {
      g.appendChild(el('div', 'k', `<kbd>${k}</kbd>`));
      g.appendChild(el('div', null, d));
    });
    body.appendChild(g);
  }, [{ label: 'Close', primary: true, value: () => true }]);
}
function windowsDialog(app) {
  dialog('DEADPIXEL FOR WINDOWS', (body) => {
    body.appendChild(el('div', 'dlg-note',
      'Two ways to put DEADPIXEL on the desk:<br><br>' +
      '<b>1 · INSTALL AS APP (recommended)</b><br>' +
      'In Chrome or Edge: menu ▸ <i>Cast, save and share</i> ▸ <i>Install page as app</i>. ' +
      'You get a windowed app with its own icon that works offline and updates itself.<br><br>' +
      '<b>2 · WINDOWS INSTALLER (.exe)</b><br>' +
      'A classic installer with Start-menu entry, offline forever:<br>' +
      `<a href="${INSTALLER_URL}">⭳ DeadPixel-Setup-${APP_VERSION}.exe</a><br>` +
      `<a href="${RELEASE_URL}">release notes ↗</a>`));
    const btnRow = el('div', 'dlg-row');
    if (app.installPrompt) {
      const b = el('button', 'btn primary', 'INSTALL AS APP NOW');
      b.addEventListener('click', async () => {
        app.installPrompt.prompt();
        await app.installPrompt.userChoice;
        app.installPrompt = null;
        b.disabled = true;
      });
      btnRow.appendChild(b);
    }
    body.appendChild(btnRow);
  }, [{ label: 'Close', primary: true, value: () => true }]);
}

function diagnostics(app) {
  const D = app.doc;
  const flat = D?.flatLayers || [];
  return {
    generatedAt: new Date().toISOString(), app: 'DEADPIXEL', version: APP_VERSION, build: BUILD_ID,
    runtime: { userAgent: navigator.userAgent, language: navigator.language, online: navigator.onLine, deviceMemory: navigator.deviceMemory || null, hardwareConcurrency: navigator.hardwareConcurrency || null },
    capabilities: { workers: typeof Worker !== 'undefined', fileSystemAccess: 'showOpenFilePicker' in globalThis, offscreenCanvas: typeof OffscreenCanvas !== 'undefined', webGL2: !!document.createElement('canvas').getContext('webgl2') },
    document: D ? {
      width: D.width, height: D.height,
      layers: flat.filter(l => l.type !== 'group').length,
      groups: flat.filter(l => l.type === 'group').length,
      documentModules: D.effects.length,
      layerModules: flat.reduce((n, layer) => n + (layer.effects?.length || 0), 0),
      layerMasks: flat.filter(l => l.mask).length,
      signalMasks: D.signalMasks.size,
      historyEntries: D.history.entries.length, historyBytes: D.history.bytes,
    } : null,
    processing: { ...processingStats },
    crashes: typeof window.DEADPIXEL_CRASH_LOG === 'function' ? window.DEADPIXEL_CRASH_LOG() : [],
  };
}

function exportDiagnostics(app) {
  downloadBlob(new Blob([JSON.stringify(diagnostics(app), null, 2)], { type: 'application/json' }), 'deadpixel-diagnostics.json');
  toast('DIAGNOSTICS EXPORTED · NO PIXELS OR FILENAMES INCLUDED');
}

function reportIssue(app) {
  const report = diagnostics(app);
  const body = `Describe what happened:\n\n\nDiagnostics (no image pixels or filenames):\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\``;
  window.open('https://github.com/urifranklin666/deadpixel/issues/new?title=' + encodeURIComponent('[Bug] ') + '&body=' + encodeURIComponent(body), '_blank', 'noopener');
}

function projectSettingsDialog() {
  dialog('LOCAL PROJECT SETTINGS', body => {
    const autosave = el('input'); autosave.type = 'checkbox'; autosave.checked = localStorage.getItem('deadpixel.autosave') !== 'off';
    const count = numInput(parseInt(localStorage.getItem('deadpixel.recoveryCount') || '3'), 1, 10);
    const updates = el('input'); updates.type = 'checkbox'; updates.checked = localStorage.getItem('deadpixel.updateChecks') !== 'off';
    body.append(row('Autosave recovery', autosave), row('Recovery snapshots', count), row('Check for updates', updates), el('div', 'dlg-note', 'Project and recovery data remains on this device. Update checks request only the public DEADPIXEL version file.'));
    return { save: () => { localStorage.setItem('deadpixel.autosave', autosave.checked ? 'on' : 'off'); localStorage.setItem('deadpixel.recoveryCount', String(Math.max(1, Math.min(10, parseInt(count.value) || 3)))); localStorage.setItem('deadpixel.updateChecks', updates.checked ? 'on' : 'off'); } };
  }, [{ label: 'Cancel' }, { label: 'Save', primary: true, value: ctl => { ctl.save(); return true; } }]);
}

const versionParts = value => String(value).split('.').map(x => parseInt(x) || 0);
const newerVersion = (remote, local) => {
  const a = versionParts(remote), b = versionParts(local);
  for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] > b[i]; }
  return false;
};

export async function checkForUpdates(silent = false) {
  try {
    const desktop = location.protocol === 'file:' || location.hostname === '127.0.0.1';
    const endpoint = desktop ? UPDATE_ENDPOINT : new URL('version.json', location.href).href;
    const response = await fetch(endpoint + '?t=' + Date.now(), { cache: 'no-store' });
    if (!response.ok) throw new Error('update endpoint unavailable');
    const release = await response.json();
    if (!newerVersion(release.version, APP_VERSION)) { if (!silent) toast('DEADPIXEL IS CURRENT · v' + APP_VERSION); return false; }
    dialog('NEW TRANSMISSION · v' + release.version, body => body.append(el('div', 'dlg-note', (release.notes || []).map(note => '• ' + note).join('<br>'))), [
      { label: 'Later' }, { label: 'Open Release', primary: true, value: () => { window.open(release.url, '_blank', 'noopener'); return true; } },
    ]);
    return true;
  } catch (_) { if (!silent) toast('UPDATE CHECK FAILED', true); return false; }
}

/* Apply a saved filter ritual to the document rack. */
function applyRitual(app, action) {
  const D = app.doc;
  if (!D || !action?.steps?.length) return;
  const target = action.scope === 'layer' ? D.activeLayer : D;
  if (!target) { toast('NO ACTIVE LAYER FOR THIS RITUAL', true); return; }
  const next = [...(target.effects || []), ...action.steps.map((step, index) => ({
    id: 'fx_' + Date.now().toString(36) + '_' + index,
    filter: step.filter,
    params: { ...defaultParams(step.filter), ...(step.params || {}) },
    enabled: step.enabled !== false,
    locked: !!step.locked,
    paramLocks: step.paramLocks || {},
    mix: step.mix == null ? 1 : step.mix,
  }))];
  if (target === D) D.replaceEffects(next, 'Ritual: ' + action.name, D.signalSeed);
  else D.replaceLayerEffects(target, next, 'Ritual: ' + action.name, target.signalSeed);
  app.requestRender();
  toast('RITUAL PATCHED IN: ' + action.name);
}

/* ============================ commands ============================ */
export function buildCommands(app) {
  return buildCommandRegistry(app, {
    newDocDialog, templateGalleryDialog, shareDialog, shareLedgerDialog,
    exportDialog, exportLayersDialog, windowsDialog, imageSizeDialog,
    canvasSizeDialog, filterDialog, adjustmentLayerDialog, shortcutsDialog,
    exportDiagnostics, reportIssue, projectSettingsDialog, checkForUpdates,
    aboutDialog, selectRadiusDialog, toast,
  });
}

export function buildMenus(app) {
  const nav = $('#menus');
  nav.innerHTML = '';
  let openRoot = null;
  const closeAll = () => { nav.querySelectorAll('.menu-root.open').forEach(r => r.classList.remove('open')); openRoot = null; };
  document.addEventListener('pointerdown', (e) => { if (!nav.contains(e.target)) closeAll(); });

  const commandState = (cmd) => {
    const locked = !app.doc && cmd.requiresDoc;
    const unavailable = !locked && cmd.enabled && !cmd.enabled();
    return {
      off: locked || unavailable,
      reason: locked ? 'OPEN A DOCUMENT FIRST' : unavailable ? (cmd.enabled?.reason || 'UNAVAILABLE') : '',
    };
  };
  const sync = () => {
    nav.querySelectorAll('.menu-item[data-command]').forEach((item) => {
      const cmd = app.cmd[item.dataset.command];
      if (!cmd) return;
      const { off, reason } = commandState(cmd);
      item.classList.toggle('disabled', off);
      item.setAttribute('aria-disabled', String(off));
      item.title = reason;
    });
  };

  const buildItems = (drop, ids) => {
    for (const id of ids) {
      if (id === null) { drop.appendChild(el('div', 'menu-sep')); continue; }
      if (typeof id === 'object' && id.sub) {
        const sub = el('div', 'menu-item menu-sub');
        sub.appendChild(el('span', 'mi-label', id.sub));
        sub.appendChild(el('span', 'mi-key', ''));
        const subDrop = el('div', 'menu-drop');
        buildItems(subDrop, typeof id.items === 'function' ? id.items() : id.items);
        sub.appendChild(subDrop);
        drop.appendChild(sub);
        continue;
      }
      const cmd = app.cmd[id];
      if (!cmd) continue;
      const item = el('button', 'menu-item');
      item.dataset.command = id;
      item.appendChild(el('span', 'mi-label', cmd.label));
      item.appendChild(el('span', 'mi-key', cmd.key || ''));
      item.addEventListener('click', () => {
        const { off, reason } = commandState(cmd);
        if (off) { closeAll(); if (reason) toast(reason, true); return; }
        closeAll();
        cmd.run();
      });
      drop.appendChild(item);
    }
  };

  for (const [title, ids] of MENU_LAYOUT) {
    const root = el('div', 'menu-root');
    const btn = el('button', null, title);
    const drop = el('div', 'menu-drop');
    buildItems(drop, ids);
    btn.addEventListener('click', () => {
      const was = root.classList.contains('open');
      closeAll();
      if (!was) { root.classList.add('open'); openRoot = root; }
    });
    btn.addEventListener('pointerenter', () => {
      if (openRoot && openRoot !== root) { closeAll(); root.classList.add('open'); openRoot = root; }
    });
    root.append(btn, drop);
    nav.appendChild(root);
  }
  app.refreshMenus = sync;
  sync();
}

/* ============================ toolbar ============================ */
export function buildToolbar(app) {
  const bar = $('#toolbar');
  bar.innerHTML = '';
  const groupBreaks = new Set(['crop', 'heal', 'fill', 'text', 'hand']);
  for (const t of TOOLS) {
    if (groupBreaks.has(t.id)) bar.appendChild(el('div', 'tool-sep'));
    const b = el('button', 'tool-btn', iconSvg(t.icon));
    b.title = t.key ? `${t.name} (${t.key.toUpperCase()})` : t.name;
    b.dataset.tool = t.id;
    b.addEventListener('click', () => app.setTool(t.id));
    bar.appendChild(b);
  }
  // fg/bg swatches
  const fgbg = el('div', 'tool-fgbg');
  fgbg.title = 'foreground / background · X swaps';
  const bg = el('div', 'sw bg'), fg = el('div', 'sw fg');
  fgbg.append(bg, fg);
  fgbg.addEventListener('click', () => app.swapColors());
  bar.appendChild(fgbg);
  app._fgSw = fg; app._bgSw = bg;
}

/* ============================ command deck ============================ */
export function buildPalette(app) {
  const root = $('#palette');
  if (!root) return;
  const input = $('#palette-input');
  const list = $('#palette-list');
  const openBtn = $('#palette-open');

  const readRecents = () => {
    try {
      const stored = JSON.parse(localStorage.getItem('deadpixel.paletteRecent') || '[]');
      return Array.isArray(stored) ? stored : [];
    } catch { return []; }
  };
  const remember = (id) => {
    try {
      const next = [id, ...readRecents().filter((entry) => entry !== id)].slice(0, 8);
      localStorage.setItem('deadpixel.paletteRecent', JSON.stringify(next));
    } catch { /* private mode */ }
  };

  const catalog = () => {
    const out = [];
    for (const [id, command] of Object.entries(app.cmd)) {
      out.push({
        id,
        label: command.label.replace(/…$/, ''),
        group: id.split('.')[0].toUpperCase(),
        key: command.key || '',
        run: command.run,
        requiresDoc: !!command.requiresDoc,
        enabled: typeof command.enabled === 'function' ? command.enabled : null,
      });
    }
    for (const tool of TOOLS) {
      out.push({
        id: 'tool.' + tool.id,
        label: tool.name,
        group: 'TOOL',
        key: tool.key ? tool.key.toUpperCase() : '',
        run: () => app.setTool(tool.id),
      });
    }
    for (const action of listActions()) {
      out.push({
        id: 'ritual.' + action.id,
        label: action.name,
        group: 'ACTION',
        key: '',
        run: () => applyRitual(app, action),
        requiresDoc: true,
      });
    }
    return out;
  };

  let all = catalog();
  let items = [];
  let selected = 0;
  let rows = [];

  const score = (text, query) => {
    const hay = text.toLowerCase();
    const q = query.toLowerCase();
    if (!q) return 1;
    if (hay === q) return 120;
    if (hay.startsWith(q)) return 100;
    if (hay.split(/[^a-z0-9]+/).some((word) => word.startsWith(q))) return 78;
    const at = hay.indexOf(q);
    if (at >= 0) return 55 - Math.min(30, at);
    let cursor = 0;
    for (const ch of hay) if (ch === q[cursor]) cursor++;
    return cursor === q.length ? 12 : 0;
  };

  const rank = (query) => {
    const recents = readRecents();
    return all
      .map((item) => {
        const base = Math.max(score(item.label, query), score(item.group + ' ' + item.label, query) - 4);
        const boost = recents.includes(item.id) ? (query ? 8 : 45) : 0;
        return { item, score: base + boost };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label))
      .slice(0, 40)
      .map((entry) => entry.item);
  };

  const paint = () => {
    rows.forEach((row, index) => {
      const on = index === selected;
      row.classList.toggle('on', on);
      row.setAttribute('aria-selected', String(on));
    });
    rows[selected]?.scrollIntoView({ block: 'nearest' });
  };

  const render = () => {
    list.textContent = '';
    rows = [];
    if (!items.length) {
      list.appendChild(el('div', 'palette-empty',
        'NO DIRECTIVE MATCHES. TRY "EXPORT", "BLUR", OR "LAYER MASK".'));
      return;
    }
    items.forEach((item, index) => {
      const locked = !app.doc && item.requiresDoc;
      const unavailable = !locked && item.enabled && !item.enabled();
      const off = locked || unavailable;
      const reason = unavailable ? (item.enabled?.reason || 'UNAVAILABLE') : '';
      const row = el('button', 'palette-item' + (off ? ' off' : ''));
      row.type = 'button';
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(index === selected));
      row.setAttribute('aria-disabled', String(off));
      row.append(
        el('span', 'p-label', item.label),
        el('span', 'p-group', locked ? 'NEEDS DOCUMENT' : unavailable ? reason : item.group),
        el('span', 'p-key', item.key),
      );
      row.addEventListener('pointerenter', () => { selected = index; paint(); });
      row.addEventListener('click', () => execute(item));
      list.appendChild(row);
      rows.push(row);
    });
    paint();
  };

  const refresh = () => {
    items = rank(input.value.trim());
    selected = 0;
    render();
  };

  const close = () => { root.hidden = true; input.value = ''; };
  const open = () => {
    root.hidden = false;
    input.value = '';
    all = catalog();
    refresh();
    requestAnimationFrame(() => input.focus());
  };

  const execute = (item) => {
    if (!item) return;
    if (!app.doc && item.requiresDoc) {
      close();
      toast('OPEN A DOCUMENT FIRST', true);
      return;
    }
    if (item.enabled && !item.enabled()) {
      close();
      toast(item.enabled.reason || 'DIRECTIVE UNAVAILABLE', true);
      return;
    }
    remember(item.id);
    close();
    setTimeout(() => {
      try { item.run(); } catch (error) { console.error(error); toast('DIRECTIVE FAILED — SEE CONSOLE', true); }
    }, 0);
  };

  app.openPalette = open;
  app.closePalette = close;

  input.addEventListener('input', refresh);
  root.querySelector('[data-palette-close]')?.addEventListener('click', close);
  openBtn?.addEventListener('click', () => (root.hidden ? open() : close()));

  document.addEventListener('keydown', (event) => {
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && !event.altKey && key === 'k') {
      if (root.hidden && document.querySelector('#dialogs .dlg-scrim')) return;
      event.preventDefault();
      event.stopPropagation();
      root.hidden ? open() : close();
      return;
    }
    if (root.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); close();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault(); event.stopPropagation();
      if (rows.length) { selected = (selected + 1) % rows.length; paint(); }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault(); event.stopPropagation();
      if (rows.length) { selected = (selected - 1 + rows.length) % rows.length; paint(); }
    } else if (event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation(); execute(items[selected]);
    }
  }, true);
}

export function bindLaunchBay(app) {
  const bay = $('#launch-bay');
  if (!bay) return;
  bay.querySelector('[data-launch="open"]').addEventListener('click', () => app.openFilePicker(false));
  bay.querySelector('[data-launch="new"]').addEventListener('click', () => newDocDialog(app));
  bay.querySelector('[data-launch="templates"]').addEventListener('click', () => { templateGalleryDialog(app); });
  bay.querySelectorAll('[data-sample]').forEach(b => b.addEventListener('click', () => app.openSample(b.dataset.sample)));
}
export function reflectTool(app) {
  document.querySelectorAll('.tool-btn').forEach(b =>
    b.classList.toggle('on', b.dataset.tool === app.tool?.id));
  $('#st-hint').textContent = app.tool ? (app.tool.name + ' — ' + (app.tool.hint || '')) : '';
  $('#viewport').classList.toggle('tool-hand', app.tool?.id === 'hand');
}

/* ============================ options bar ============================ */
export function buildOptionsBar(app) {
  const bar = $('#optionsbar');
  bar.innerHTML = '';
  const tool = app.tool;
  if (!tool) return;

  if (app.maskTarget) {
    bar.appendChild(el('span', 'opt-chip',
      '⬒ LAYER MASK · light fg / brush REVEALS · dark fg or eraser HIDES · click the layer thumbnail to leave'));
  }

  if (app.quickMask) {
    bar.appendChild(el('span', 'opt-chip',
      '◐ QUICK MASK · brush/pencil ADD TO THE MASK · dark fg or eraser CARVES · Q exits and turns the mask into a selection'));
  }

  const title = el('span', 'opt-label', tool.name);
  title.style.color = 'var(--red)';
  bar.appendChild(title);

  const getStore = (opt) => {
    if (opt.scope === 'brush') return app.brush;
    if (opt.scope === 'text') return app.text;
    tool.state = tool.state || {};
    if (opt.def !== undefined && tool.state[opt.key] === undefined) tool.state[opt.key] = opt.def;
    return tool.state;
  };

  for (const opt of (tool.options || [])) {
    const store = getStore(opt);
    const g = el('div', 'opt-group');
    if (opt.type === 'slider') {
      g.appendChild(el('span', 'opt-label', opt.label));
      const s = el('input'); s.type = 'range';
      s.min = opt.min; s.max = opt.max; s.step = opt.step || 1;
      s.value = store[opt.key] ?? opt.def ?? opt.min;
      const v = el('span', 'opt-val', s.value + (opt.pct ? '%' : ''));
      s.addEventListener('input', () => {
        store[opt.key] = parseFloat(s.value);
        v.textContent = s.value + (opt.pct ? '%' : '');
        app.requestRender();
      });
      g.append(s, v);
    } else if (opt.type === 'check') {
      const lab = el('label', 'opt-check');
      const c = el('input'); c.type = 'checkbox';
      c.checked = !!(store[opt.key] ?? opt.def);
      store[opt.key] = c.checked;
      c.addEventListener('change', () => { store[opt.key] = c.checked; });
      lab.append(c, opt.label);
      g.appendChild(lab);
    } else if (opt.type === 'seg') {
      g.appendChild(el('span', 'opt-label', opt.label));
      const seg = el('div', 'seg');
      const cur = String(store[opt.key] ?? opt.def);
      store[opt.key] = isNaN(+cur) || opt.key === 'align' || opt.key === 'mode' || opt.key === 'shape' || opt.key === 'kind' || opt.key === 'blendTo' ? cur : cur;
      for (const [val, label] of opt.values) {
        const b = el('button', null, label);
        b.classList.toggle('on', String(val) === cur);
        b.addEventListener('click', () => {
          store[opt.key] = opt.key === 'weight' ? val : val;
          seg.querySelectorAll('button').forEach(x => x.classList.remove('on'));
          b.classList.add('on');
          app.onTextOptionChanged?.(opt.key);
          tool.optionChanged?.(app, opt.key);
        });
        seg.appendChild(b);
      }
      g.appendChild(seg);
    } else if (opt.type === 'select') {
      g.appendChild(el('span', 'opt-label', opt.label));
      const sel = el('select');
      for (const [val, label] of opt.values) {
        const o = el('option', null, label); o.value = val;
        sel.appendChild(o);
      }
      sel.value = store[opt.key] ?? opt.def;
      store[opt.key] = sel.value;
      sel.addEventListener('change', () => { store[opt.key] = sel.value; buildOptionsBar(app); });
      g.appendChild(sel);
    } else if (opt.type === 'button') {
      const b = el('button', 'pbtn', opt.label);
      b.addEventListener('click', () => tool.doAction?.(app, opt.action));
      g.appendChild(b);
    } else if (opt.type === 'stamp-picker') {
      const cur = store[opt.key] ?? opt.def;
      store[opt.key] = cur;
      const b = el('button', 'pbtn');
      const prev = el('canvas'); prev.width = prev.height = 22;
      prev.style.verticalAlign = 'middle';
      const drawPrev = () => {
        const c = prev.getContext('2d');
        c.clearRect(0, 0, 22, 22);
        c.drawImage(renderStamp(store[opt.key], 22, '#d8d2d3'), 0, 0);
      };
      drawPrev();
      b.append(prev, el('span', null, ' ▾'));
      b.addEventListener('click', () => {
        const pop = el('div', 'popover');
        const grid = el('div', 'stamp-grid');
        for (const st of STAMPS) {
          const cell = el('button', 'stamp-cell' + (st.id === store[opt.key] ? ' on' : ''));
          cell.title = st.name;
          const cv = el('canvas'); cv.width = cv.height = 36;
          cv.getContext('2d').drawImage(renderStamp(st.id, 36, '#d8d2d3'), 0, 0);
          cell.appendChild(cv);
          cell.addEventListener('click', () => { store[opt.key] = st.id; drawPrev(); pop.remove(); });
          grid.appendChild(cell);
        }
        pop.appendChild(grid);
        document.body.appendChild(pop);
        const r = b.getBoundingClientRect();
        pop.style.left = Math.min(r.left, innerWidth - pop.offsetWidth - 10) + 'px';
        pop.style.top = (r.bottom + 6) + 'px';
        const dismiss = (e) => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', dismiss, true); } };
        setTimeout(() => document.addEventListener('pointerdown', dismiss, true));
      });
      g.append(el('span', 'opt-label', 'Design'), b);
    } else if (opt.type === 'font-picker') {
      g.appendChild(el('span', 'opt-label', 'Font'));
      const sel = el('select');
      sel.id = 'font-select';
      const groups = {};
      for (const f of app.fonts) {
        const cat = f.category || 'other';
        if (!groups[cat]) {
          const grp = document.createElement('optgroup');
          grp.label = cat.toUpperCase();
          groups[cat] = grp;
          sel.appendChild(grp);
        }
        const o = el('option', null, f.family);
        o.value = f.family;
        o.style.fontFamily = `"${f.family}"`;
        o.style.fontSize = '15px';
        groups[cat].appendChild(o);
      }
      sel.value = app.text.family;
      sel.addEventListener('change', async () => {
        app.text.family = sel.value;
        await app.ensureFont(sel.value);
        app.onTextOptionChanged?.('family');
      });
      g.appendChild(sel);
    }
    bar.appendChild(g);
  }
}

export { buildPanels } from './ui/panels.js';
