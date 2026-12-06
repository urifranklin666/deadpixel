/* DEADPIXEL panels: color, brushes, layers, history, signal rack, navigator, histogram. */

import { BLEND_MODES, hexToRgb, rgbToHex, hsvToRgb, rgbToHsv, clamp, makeCanvas } from '../engine.js';
import { BRUSH_PRESETS, renderTip } from '../brushes.js';
import { FILTERS, filterById, defaultParams, applyFilterToLayer, BUILTIN_ACTIONS, seeded } from '../filters.js';
import { listActions, saveActions, removeAction } from '../actions.js';
import { $, el, row, toast, dialog } from './dom.js';
import { recipeToHash } from '../recipe.js';


function panelShell(id, title) {
  const p = el('section', 'panel');
  p.id = 'panel-' + id;
  const h = el('h2', null, title);
  const body = el('div', 'panel-body');
  h.addEventListener('click', () => p.classList.toggle('closed'));
  p.append(h, body);
  return [p, body];
}

/* ---- color panel ---- */
function buildColorPanel(app, host) {
  const [p, body] = panelShell('color', 'COLOR PICKER');
  const sv = el('canvas'); sv.id = 'sv-square'; sv.width = 240; sv.height = 180;
  const hue = el('canvas'); hue.id = 'hue-bar'; hue.width = 240; hue.height = 14;
  const rowEl = el('div', 'color-row');
  const hex = el('input'); hex.id = 'hex-in'; hex.maxLength = 7;
  rowEl.append(hex);
  const sw = el('div', 'swatches');
  const PALETTE = [
    '#ff2233', '#ff4455', '#8a0f18', '#4d060b', '#050505', '#0b0708', '#d8d2d3', '#f3ecec', '#7d7375', '#ffffff',
    '#000000', '#1a1a1a', '#333333', '#666666', '#999999', '#cccccc', '#ff6600', '#ffcc00', '#ccff00', '#66ff33',
    '#00ff99', '#00ffff', '#0099ff', '#0033ff', '#6600ff', '#cc00ff', '#ff00cc', '#ff0066', '#8b4513', '#f5deb3',
  ];
  PALETTE.forEach(c => {
    const s = el('button', 'swatch');
    s.style.background = c;
    s.title = c;
    s.addEventListener('click', (e) => app.setColor(e.altKey ? 'bg' : 'fg', c));
    sw.appendChild(s);
  });
  body.append(sv, hue, rowEl, sw);
  host.appendChild(p);

  const state = { h: 354, s: .87, v: 1 };
  const svCtx = sv.getContext('2d'), hueCtx = hue.getContext('2d');
  const drawHue = () => {
    const g = hueCtx.createLinearGradient(0, 0, hue.width, 0);
    for (let i = 0; i <= 6; i++) g.addColorStop(i / 6, `hsl(${i * 60},100%,50%)`);
    hueCtx.fillStyle = g;
    hueCtx.fillRect(0, 0, hue.width, hue.height);
    const x = state.h / 360 * hue.width;
    hueCtx.fillStyle = '#fff';
    hueCtx.fillRect(x - 1.5, 0, 3, hue.height);
  };
  const drawSV = () => {
    const g1 = svCtx.createLinearGradient(0, 0, sv.width, 0);
    g1.addColorStop(0, '#fff');
    const { r, g, b } = hsvToRgb(state.h, 1, 1);
    g1.addColorStop(1, rgbToHex(r, g, b));
    svCtx.fillStyle = g1;
    svCtx.fillRect(0, 0, sv.width, sv.height);
    const g2 = svCtx.createLinearGradient(0, 0, 0, sv.height);
    g2.addColorStop(0, 'rgba(0,0,0,0)');
    g2.addColorStop(1, '#000');
    svCtx.fillStyle = g2;
    svCtx.fillRect(0, 0, sv.width, sv.height);
    const x = state.s * sv.width, y = (1 - state.v) * sv.height;
    svCtx.strokeStyle = state.v > .5 ? '#000' : '#fff';
    svCtx.beginPath(); svCtx.arc(x, y, 5, 0, Math.PI * 2); svCtx.stroke();
  };
  const commit = () => {
    const { r, g, b } = hsvToRgb(state.h, state.s, state.v);
    app.setColor('fg', rgbToHex(r, g, b), true);
    drawHue(); drawSV();
  };
  const svPick = (e) => {
    const r = sv.getBoundingClientRect();
    state.s = clamp((e.clientX - r.left) / r.width, 0, 1);
    state.v = clamp(1 - (e.clientY - r.top) / r.height, 0, 1);
    commit();
  };
  const huePick = (e) => {
    const r = hue.getBoundingClientRect();
    state.h = clamp((e.clientX - r.left) / r.width, 0, 1) * 360;
    commit();
  };
  const dragify = (cv, fn) => {
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      fn(e);
      const mv = (ev) => fn(ev);
      const up = () => { cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); };
      cv.addEventListener('pointermove', mv);
      cv.addEventListener('pointerup', up);
    });
  };
  dragify(sv, svPick);
  dragify(hue, huePick);
  hex.addEventListener('change', () => {
    const v = hex.value.startsWith('#') ? hex.value : '#' + hex.value;
    if (/^#[0-9a-f]{6}$/i.test(v)) app.setColor('fg', v.toLowerCase());
  });

  app.onColorChanged = () => {
    hex.value = app.color.fg;
    const { r, g, b } = hexToRgb(app.color.fg);
    const hsv = rgbToHsv(r, g, b);
    if (hsv.s > 0.001 && hsv.v > 0.001) state.h = hsv.h;
    state.s = hsv.s; state.v = hsv.v;
    drawHue(); drawSV();
    app._fgSw.style.background = app.color.fg;
    app._bgSw.style.background = app.color.bg;
  };
  app.onColorChanged();
}

/* ---- brushes panel ---- */
function buildBrushPanel(app, host) {
  const [p, body] = panelShell('brushes', 'BRUSHES');
  const grid = el('div', 'brush-grid');
  const name = el('div', 'brush-name');
  for (const preset of BRUSH_PRESETS) {
    const cell = el('button', 'brush-cell');
    cell.title = preset.name;
    const cv = el('canvas');
    cv.width = cv.height = 40;
    cv.getContext('2d').drawImage(renderTip(preset.tip, 36, preset.hardness ?? .8), 2, 2);
    cell.appendChild(cv);
    cell.addEventListener('click', () => {
      app.brush.preset = preset.id;
      grid.querySelectorAll('.brush-cell').forEach(c => c.classList.remove('on'));
      cell.classList.add('on');
      name.textContent = '▸ ' + preset.name;
      if (!['brush', 'eraser'].includes(app.tool?.id)) app.setTool('brush');
    });
    if (preset.id === app.brush.preset) { cell.classList.add('on'); name.textContent = '▸ ' + preset.name; }
    grid.appendChild(cell);
  }
  body.append(grid, name);
  host.appendChild(p);
}

/* ---- layers panel ---- */
function buildLayersPanel(app, host) {
  const [p, body] = panelShell('layers', 'LAYERS');
  const head = el('div', 'layers-head');
  const blend = el('select');
  BLEND_MODES.forEach(([v, label]) => {
    const o = el('option', null, label); o.value = v;
    blend.appendChild(o);
  });
  const op = el('input'); op.type = 'range'; op.id = 'layer-opacity';
  op.min = 0; op.max = 100; op.value = 100;
  const opv = el('span', 'opt-val', '100');
  head.append(blend, op, opv);
  const list = el('div'); list.id = 'layers-list';
  const btns = el('div', 'panel-btns');
  const mkBtn = (label, title, fn) => {
    const b = el('button', 'pbtn', label); b.title = title; b.type = 'button';
    b.addEventListener('click', fn);
    btns.appendChild(b);
    return b;
  };
  mkBtn('+', 'new layer', () => app.doc?.addLayer());
  mkBtn('▦', 'new group', () => {
    if (app.doc && !app.doc.addGroup()) app.toast('LAYER GROUP NESTING LIMIT REACHED', true);
  });
  const maskBtn = mkBtn('◐', 'layer mask menu', () => showMaskMenu(maskBtn));
  mkBtn('⧉', 'duplicate', () => app.doc?.duplicateLayer());
  mkBtn('⇓', 'merge down / merge group contents', () => {
    const command = app.doc?.activeLayer?.type === 'group' ? 'layer.rasterizegroup' : 'layer.merge';
    app.cmd[command].run();
  });
  mkBtn('↳', 'toggle clipping mask', () => app.doc?.setClipped());
  const delBtn = mkBtn('🗑', 'delete layer', () => app.doc?.removeLayer());
  delBtn.classList.add('danger');
  body.append(head, list, btns);
  host.appendChild(p);

  /* layer-mask popover */
  function showMaskMenu(anchor) {
    const D = app.doc;
    if (!D) return;
    const pop = el('div', 'popover mask-pop');
    const add = (label, fn) => {
      const b = el('button', 'mask-pop-item', label); b.type = 'button';
      b.addEventListener('click', () => { pop.remove(); document.removeEventListener('pointerdown', dismiss, true); fn(); });
      pop.appendChild(b);
    };
    add('REVEAL ALL', () => { D.addLayerMask(null, 'reveal-all'); app.setMaskTarget(true); });
    add('HIDE ALL', () => { D.addLayerMask(null, 'hide-all'); app.setMaskTarget(true); });
    add('FROM SELECTION (REVEAL)', () => {
      if (!D.selection) app.toast('NO SELECTION — REVEALING ALL', true);
      D.addLayerMask(null, 'reveal-sel', 'Reveal-selection mask');
      app.setMaskTarget(true);
    });
    pop.appendChild(el('div', 'menu-sep'));
    const l = D.activeLayer;
    if (l?.mask) {
      add(l.maskEnabled ? 'DISABLE MASK' : 'ENABLE MASK', () => { D.toggleLayerMaskEnabled(); app.setMaskTarget(false); });
      add('APPLY MASK', () => { D.deleteLayerMask(null, true, 'Apply mask'); app.setMaskTarget(false); });
      add('DELETE MASK', () => { D.deleteLayerMask(null, false); app.setMaskTarget(false); });
    } else {
      pop.appendChild(el('div', 'mask-pop-item dim', 'no mask on the active layer'));
    }
    document.body.appendChild(pop);
    const r = anchor.getBoundingClientRect();
    pop.style.left = Math.min(r.left, innerWidth - pop.offsetWidth - 10) + 'px';
    pop.style.top = (r.bottom + 6) + 'px';
    const dismiss = (e) => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', dismiss, true); } };
    setTimeout(() => document.addEventListener('pointerdown', dismiss, true));
  }

  blend.addEventListener('change', () => {
    const l = app.doc?.activeLayer;
    if (!l) return;
    l.blend = blend.value;
    app.doc.changed();
  });
  op.addEventListener('input', () => {
    const l = app.doc?.activeLayer;
    if (!l) return;
    l.opacity = parseInt(op.value) / 100;
    opv.textContent = op.value;
    app.doc.changed();
  });

  /* ---------- tree rendering (top of stack first) ---------- */
  let dragId = null;

  const selectNode = (node) => {
    const D = app.doc;
    D.activeIndex = D.flatLayers.findIndex(x => x.id === node.id);
    app.setMaskTarget(false);
    D.changed();
  };

  const drawCanvasThumb = (tc, source) => {
    const D = app.doc;
    const tctx = tc.getContext('2d');
    tctx.clearRect(0, 0, tc.width, tc.height);
    const scale = Math.min(tc.width / D.width, tc.height / D.height);
    tctx.imageSmoothingQuality = 'low';
    tctx.drawImage(source, (tc.width - D.width * scale) / 2, (tc.height - D.height * scale) / 2, D.width * scale, D.height * scale);
  };

  /* reparent on drop: above/below a sibling, or into a group (middle zone) */
  const reparentDrop = (dragId, target, zone) => {
    const result = app.doc.moveLayerRelative(dragId, target.id, zone);
    if (result === 'cycle') app.toast("CAN'T NEST A GROUP INSIDE ITSELF", true);
    if (result === 'depth') app.toast('LAYER GROUP NESTING LIMIT REACHED', true);
  };

  const renderRow = (node, depth) => {
    const D = app.doc;
    const isGroup = node.type === 'group';
    const active = D.activeLayer === node;
    const rowE = el('div', 'layer-row' + (active ? ' on' : '') + (isGroup ? ' group' : ''));
    rowE.draggable = true;
    rowE.dataset.id = node.id;
    rowE.style.setProperty('--depth', depth);

    if (isGroup) {
      const disc = el('button', 'layer-disc' + (node.expanded ? ' open' : ''), node.expanded ? '▾' : '▸');
      disc.type = 'button'; disc.title = node.expanded ? 'collapse group' : 'expand group';
      disc.addEventListener('click', (e) => { e.stopPropagation(); node.expanded = !node.expanded; D.changed(); });
      rowE.appendChild(disc);
    }
    const eye = el('button', 'layer-eye' + (node.visible ? '' : ' off'), node.visible ? '👁' : '—');
    eye.type = 'button'; eye.title = 'toggle visibility';
    eye.addEventListener('click', (e) => { e.stopPropagation(); node.visible = !node.visible; D.changed(); });
    rowE.appendChild(eye);

    const thumb = el('button', 'layer-thumb' + (isGroup ? ' folder' : '') + (node.type === 'adjust' ? ' adjust' : '')); thumb.type = 'button';
    if (isGroup) {
      thumb.title = `${node.children.length} layer${node.children.length === 1 ? '' : 's'} in group — drop layers here`;
      thumb.textContent = '▦';
    } else if (node.type === 'adjust') {
      const f = filterById(node.filter);
      thumb.title = (f?.name || 'adjustment') + ' — click to edit parameters';
      thumb.textContent = 'ƒ';
      thumb.addEventListener('click', (e) => { e.stopPropagation(); adjustmentLayerDialog(app, node); });
    } else {
      const tc = el('canvas'); tc.width = 40; tc.height = 30;
      drawCanvasThumb(tc, node.canvas);
      thumb.title = 'click to edit layer pixels';
      thumb.appendChild(tc);
      thumb.addEventListener('click', (e) => { e.stopPropagation(); selectNode(node); });
    }
    rowE.appendChild(thumb);

    if (node.mask) {
      const mt = el('button', 'mask-thumb' + (app.maskTarget && active ? ' on' : '') + (node.maskEnabled ? '' : ' off'));
      mt.type = 'button';
      mt.title = node.maskEnabled ? 'click to paint this layer mask' : 'mask disabled — click thumbnail to enable editing';
      const mc = el('canvas'); mc.width = 20; mc.height = 15;
      const mctx = mc.getContext('2d');
      mctx.fillStyle = '#0c0c0c'; mctx.fillRect(0, 0, mc.width, mc.height);
      mctx.imageSmoothingQuality = 'low';
      mctx.drawImage(node.mask, 0, 0, mc.width, mc.height);
      mt.appendChild(mc);
      mt.addEventListener('click', (e) => {
        e.stopPropagation();
        const already = app.maskTarget && D.activeLayer === node;
        selectNode(node);
        app.setMaskTarget(!already);
      });
      rowE.appendChild(mt);
    }

    const nameE = el('div', 'layer-name', node.name);
    nameE.title = 'double-click to rename';
    nameE.addEventListener('dblclick', () => {
      const inp = el('input');
      inp.value = node.name;
      nameE.innerHTML = '';
      nameE.appendChild(inp);
      inp.focus(); inp.select();
      const done = () => { node.name = inp.value || node.name; app.refreshLayers(); };
      inp.addEventListener('blur', done);
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); e.stopPropagation(); });
    });
    rowE.appendChild(nameE);

    if (node.clipped) {
      const clipTag = el('span', 'layer-clip', '↳');
      clipTag.title = 'clipped to the layer below';
      rowE.appendChild(clipTag);
    }
    const tag = el('span', 'layer-tag', node.type === 'text' ? 'T' : node.type === 'adjust' ? 'ƒ' : '');
    if (node.type === 'text') tag.title = 'text layer';
    if (node.type === 'adjust') tag.title = 'adjustment layer';
    rowE.appendChild(tag);
    const lock = el('button', 'layer-lock' + (node.locked ? ' locked' : ''), node.locked ? '🔒' : '🔓');
    lock.type = 'button'; lock.title = 'lock layer';
    lock.addEventListener('click', (e) => {
      e.stopPropagation();
      node.locked = !node.locked;
      app.refreshLayers();
    });
    rowE.appendChild(lock);

    rowE.addEventListener('click', () => selectNode(node));
    rowE.addEventListener('dragstart', () => { dragId = node.id; rowE.classList.add('dragging'); });
    rowE.addEventListener('dragend', () => { dragId = null; rowE.classList.remove('dragging'); });
    rowE.addEventListener('dragover', (e) => {
      e.preventDefault();
      const r = rowE.getBoundingClientRect();
      const ry = e.clientY - r.top;
      const zone = isGroup
        ? (ry < r.height * .35 ? 'above' : ry > r.height * .65 ? 'below' : 'into')
        : (ry < r.height / 2 ? 'above' : 'below');
      rowE.dataset.zone = zone;
      rowE.classList.toggle('dropabove', zone === 'above');
      rowE.classList.toggle('dropbelow', zone === 'below');
      rowE.classList.toggle('dropinto', zone === 'into');
    });
    rowE.addEventListener('dragleave', () => {
      rowE.classList.remove('dropabove', 'dropbelow', 'dropinto');
      rowE.dataset.zone = '';
    });
    rowE.addEventListener('drop', (e) => {
      e.preventDefault();
      const zone = rowE.dataset.zone || (isGroup ? 'into' : 'above');
      rowE.classList.remove('dropabove', 'dropbelow', 'dropinto');
      rowE.dataset.zone = '';
      if (dragId) reparentDrop(dragId, node, zone);
      dragId = null;
    });
    list.appendChild(rowE);
  };

  app.refreshLayers = () => {
    const D = app.doc;
    list.innerHTML = '';
    if (!D) return;
    const l = D.activeLayer;
    if (l) {
      // pass-through only exists for groups; everything else coerces to Normal
      blend.innerHTML = '';
      for (const [v, label] of BLEND_MODES) {
        if (v === 'pass-through' && l.type !== 'group') continue;
        const o = el('option', null, label); o.value = v;
        blend.appendChild(o);
      }
      blend.value = l.blend === 'pass-through' && l.type !== 'group' ? 'source-over' : l.blend;
      op.value = Math.round(l.opacity * 100); opv.textContent = op.value;
    }
    const walk = (nodes, depth) => {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const node = nodes[i];
        renderRow(node, depth);
        if (node.type === 'group' && node.expanded) walk(node.children, depth + 1);
      }
    };
    walk(D.layers, 0);
  };
}

/* ---- history panel ---- */
function buildHistoryPanel(app, host) {
  const [p, body] = panelShell('history', 'REWIND');
  const list = el('div'); list.id = 'history-list';
  body.appendChild(list);
  host.appendChild(p);
  app.refreshHistory = () => {
    const D = app.doc;
    list.innerHTML = '';
    if (!D) return;
    const H = D.history;
    const mk = (label, idx) => {
      const r = el('div', 'hist-row' + (idx === H.index ? ' current' : idx > H.index ? ' undone' : ''), label);
      r.addEventListener('click', () => { H.jumpTo(idx); app.requestRender(); });
      list.appendChild(r);
    };
    mk('⏮ OPEN', -1);
    H.entries.forEach((e, i) => mk(e.label, i));
    list.scrollTop = list.scrollHeight;
  };
}

/* ---- actions panel ---- */
function buildActionsPanel(app, host) {
  const [p, body] = panelShell('actions', 'SIGNAL RACK');
  const scopeSel = el('select', 'rack-scope');
  [['document', 'DOCUMENT OUTPUT'], ['layer', 'ACTIVE LAYER']].forEach(([value, label]) => {
    const option = el('option', null, label); option.value = value; scopeSel.appendChild(option);
  });
  const activeHead = el('div', 'rack-head');
  activeHead.append(el('span', null, 'LIVE CHAIN'), el('span', 'rack-count', '0 MODULES'));
  const activeList = el('div', 'rack-active');
  const empty = el('div', 'rack-empty', 'CLEAN SIGNAL. ADD A RECIPE BELOW.');
  activeList.appendChild(empty);
  const rackTools = el('div', 'rack-tools');
  const seedBox = el('div', 'rack-seed');
  seedBox.append(el('span', null, 'SEED'), el('code', null, '00000000'));
  const mutateBtn = el('button', null, 'MUTATE');
  const saveBtn = el('button', null, 'SAVE');
  const shareBtn = el('button', null, 'COPY LINK');
  const bypassBtn = el('button', null, 'BYPASS');
  const snapABtn = el('button', null, 'SET A');
  const snapBBtn = el('button', null, 'SET B');
  const compareABtn = el('button', null, 'SHOW A');
  rackTools.append(seedBox, mutateBtn, saveBtn, shareBtn, snapABtn, snapBBtn, compareABtn, bypassBtn);
  const presetHead = el('div', 'rack-head rack-presets');
  presetHead.append(el('span', null, 'RECIPE ARCHIVE'), el('span', null, 'NON-DESTRUCTIVE'));
  const list = el('div');
  const btns = el('div', 'panel-btns');
  const recBtn = el('button', 'pbtn', '● REC');
  const note = el('div', 'dlg-note');
  note.style.marginTop = '8px';
  note.textContent = 'Modules process the composite without touching layer pixels. They are saved inside the DPX project and included in exports.';
  btns.appendChild(recBtn);
  body.append(scopeSel, activeHead, rackTools, activeList, presetHead, list, btns, note);
  host.appendChild(p);

  const clone = (v) => JSON.parse(JSON.stringify(v));
  const snapshots = { a: null, b: null };
  let showing = null;
  const target = () => {
    const D = app.doc;
    return scopeSel.value === 'layer' ? D?.activeLayer : D;
  };
  const replaceTarget = (next, label, seed = target()?.signalSeed) => {
    const D = app.doc, T = target(); if (!D || !T) return;
    if (T === D) D.replaceEffects(next, label, seed);
    else D.replaceLayerEffects(T, next, label, seed);
  };
  scopeSel.addEventListener('change', () => { showing = null; refreshActive(); });
  const changeStack = (label, mutate) => {
    const T = target(); if (!T) return;
    const next = clone(T.effects || []); mutate(next);
    replaceTarget(next, label); app.requestRender(); refreshActive();
  };

  const editMask = async (effectIndex) => {
    const D = app.doc, T = target(); if (!D || !T) return;
    const effect = T.effects[effectIndex];
    const existing = D.signalMasks.get(effect.maskId);
    const alpha = existing || D.signalMaskSeed();
    const { width, height } = D, revision = D.maskRevision;
    const max = 480, scale = Math.min(1, max / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    await dialog('PAINT SIGNAL MASK', bodyEl => {
      const source = makeCanvas(D.width, D.height), sctx = source.getContext('2d'), src = sctx.createImageData(D.width, D.height);
      for (let i = 0; i < alpha.length; i++) src.data.set([255, 255, 255, alpha[i]], i * 4);
      sctx.putImageData(src, 0, 0);
      const canvas = makeCanvas(w, h), ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.clearRect(0, 0, w, h); ctx.drawImage(source, 0, 0, w, h);
      canvas.className = 'mask-editor';
      const tools = el('div', 'mask-tools');
      const mode = el('select'); [['paint', 'PAINT'], ['erase', 'ERASE']].forEach(([v, n]) => { const o = el('option', null, n); o.value = v; mode.appendChild(o); });
      const size = el('input'); size.type = 'range'; size.min = 2; size.max = 160; size.value = 36;
      const density = el('input'); density.type = 'range'; density.min = 1; density.max = 100; density.value = 100;
      const feather = el('input'); feather.type = 'range'; feather.min = 0; feather.max = 100; feather.value = 25;
      tools.append(el('span', null, 'MODE'), mode, el('span', null, 'SIZE'), size, el('span', null, 'DENSITY'), density, el('span', null, 'FEATHER'), feather);
      bodyEl.append(canvas, tools, el('div', 'dlg-note', 'White reveals the module; black protects the image. A selection seeds new masks.'));
      let drawing = false, edited = false;
      const dab = e => {
        edited = true;
        const r = canvas.getBoundingClientRect(), x = (e.clientX - r.left) * w / r.width, y = (e.clientY - r.top) * h / r.height;
        const radius = Number(size.value) / 2, soft = Number(feather.value) / 100;
        const gradient = ctx.createRadialGradient(x, y, radius * (1 - soft), x, y, radius);
        const value = mode.value === 'erase' ? '0' : '255', a = Number(density.value) / 100;
        gradient.addColorStop(0, `rgba(${value},${value},${value},${a})`); gradient.addColorStop(1, `rgba(${value},${value},${value},0)`);
        ctx.save(); ctx.globalCompositeOperation = mode.value === 'erase' ? 'destination-out' : 'source-over'; ctx.fillStyle = gradient; ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      };
      canvas.addEventListener('pointerdown', e => { drawing = true; canvas.setPointerCapture(e.pointerId); dab(e); });
      canvas.addEventListener('pointermove', e => { if (drawing) dab(e); });
      canvas.addEventListener('pointerup', () => { drawing = false; });
      return { commit: () => {
        if (app.doc !== D || target() !== T || T.effects[effectIndex] !== effect ||
            D.width !== width || D.height !== height || D.maskRevision !== revision) return;
        if (!edited) {
          if (!existing) D.setPaintedSignalMask(T, effectIndex, alpha);
          return;
        }
        sctx.clearRect(0, 0, width, height); sctx.drawImage(canvas, 0, 0, width, height);
        const pixels = sctx.getImageData(0, 0, width, height).data;
        D.setPaintedSignalMask(T, effectIndex, Uint8ClampedArray.from(alpha, (_, i) => pixels[i * 4 + 3]));
      } };
    }, [{ label: 'Cancel' }, { label: 'Apply', primary: true, value: ctl => { ctl.commit(); return true; } }]);
    refreshActive();
  };

  mutateBtn.addEventListener('click', () => {
    const D = app.doc, T = target(); if (!T?.effects.length) return;
    const nextSeed = crypto.getRandomValues(new Uint32Array(1))[0];
    const rnd = seeded(nextSeed);
    const next = clone(T.effects);
    next.forEach(effect => {
      if (effect.locked) return;
      const f = filterById(effect.filter);
      for (const param of f?.params || []) {
        if (effect.paramLocks?.[param.key]) continue;
        const steps = Math.round((param.max - param.min) / param.step);
        effect.params ||= {};
        effect.params[param.key] = param.min + Math.floor(rnd() * (steps + 1)) * param.step;
      }
    });
    replaceTarget(next, 'Mutate signal', nextSeed); app.requestRender(); refreshActive();
    toast('SIGNAL MUTATED · SEED ' + nextSeed.toString(16).padStart(8, '0').toUpperCase());
  });
  const storeSnapshot = (slot) => {
    const T = target(); if (!T) return;
    snapshots[slot] = app.doc.captureSignalRack(T);
    toast('SIGNAL SNAPSHOT ' + slot.toUpperCase() + ' STORED');
  };
  snapABtn.addEventListener('click', () => storeSnapshot('a'));
  snapBBtn.addEventListener('click', () => storeSnapshot('b'));
  compareABtn.addEventListener('click', () => {
    const D = app.doc, T = target(); if (!D || !T) return;
    const slot = showing === 'a' ? 'b' : 'a';
    if (!snapshots[slot]) { toast('STORE SNAPSHOT ' + slot.toUpperCase() + ' FIRST', true); return; }
    if (!D.recallSignalRack(T, snapshots[slot], 'Recall snapshot ' + slot.toUpperCase())) {
      toast('SNAPSHOT MASKS NEED THE ORIGINAL CANVAS SIZE', true);
      return;
    }
    showing = slot;
    compareABtn.textContent = 'SHOW ' + (slot === 'a' ? 'B' : 'A');
    refreshActive(); app.requestRender();
  });
  let bypassed = null;
  bypassBtn.addEventListener('pointerdown', () => {
    const doc = app.doc, owner = target();
    if (!doc || !owner || bypassed) return;
    bypassed = { doc, owner };
    doc.setEffectBypass(owner, true);
    app.requestRender();
    bypassBtn.classList.add('on');
  });
  const restoreBypass = () => {
    if (!bypassed) return;
    bypassed.doc.setEffectBypass(bypassed.owner, false);
    bypassed = null;
    app.requestRender();
    bypassBtn.classList.remove('on');
  };
  ['pointerup','pointercancel','pointerleave'].forEach(ev => bypassBtn.addEventListener(ev, restoreBypass));
  saveBtn.addEventListener('click', async () => {
    const D = app.doc, T = target(); if (!T?.effects.length) return;
    const name = await dialog('SAVE SIGNAL RECIPE', bodyEl => {
      const input = el('input'); input.type = 'text'; input.value = 'MY DAMAGE'; bodyEl.appendChild(row('Name', input)); return { input };
    }, [{ label: 'Cancel' }, { label: 'Save', primary: true, value: c => c.input.value.trim() || 'MY DAMAGE' }]);
    if (!name) return;
    const actions = listActions();
    actions.push({ id: 'rack_' + Date.now(), name: name.toUpperCase(), scope: scopeSel.value, seed: T.signalSeed >>> 0, steps: clone(T.effects).map(x => ({ filter: x.filter, params: x.params, enabled: x.enabled, locked: x.locked, paramLocks: x.paramLocks, mix: x.mix })) });
    saveActions(actions); refresh(); toast('RECIPE ARCHIVED: ' + name.toUpperCase());
  });
  shareBtn.addEventListener('click', async () => {
    const T = target(); if (!T?.effects.length) return;
    const url = location.origin + location.pathname + recipeToHash(T);
    try { await navigator.clipboard.writeText(url); toast('RECIPE LINK COPIED · SETTINGS ONLY'); }
    catch (_) { prompt('COPY RECIPE LINK', url); }
  });

  let renderedTarget = null;
  const refreshActive = () => {
    const D = app.doc, T = target();
    const openEffects = renderedTarget === T
      ? new Set([...activeList.querySelectorAll('.rack-module.open')].map(element => element.dataset.effect))
      : new Set();
    renderedTarget = T;
    activeList.innerHTML = '';
    const effects = T?.effects || [];
    seedBox.querySelector('code').textContent = T ? T.signalSeed.toString(16).padStart(8, '0').toUpperCase() : '00000000';
    activeHead.querySelector('.rack-count').textContent = effects.length + (effects.length === 1 ? ' MODULE' : ' MODULES');
    if (!effects.length) { activeList.appendChild(el('div', 'rack-empty', 'CLEAN SIGNAL. ADD A RECIPE BELOW.')); return; }
    effects.forEach((effect, index) => {
      const f = filterById(effect.filter);
      if (!f) return;
      const module = el('article', 'rack-module' + (effect.enabled === false ? ' bypassed' : ''));
      module.dataset.effect = effect.id ?? index;
      if (openEffects.has(module.dataset.effect)) module.classList.add('open');
      const top = el('div', 'rack-module-top');
      const power = el('button', 'rack-power', effect.enabled === false ? '○' : '●'); power.title = 'bypass module';
      const title = el('button', 'rack-module-name', `${String(index + 1).padStart(2, '0')}  ${f.name}`);
      const lock = el('button', 'rack-lock', effect.locked ? '◆' : '◇'), up = el('button', 'rack-move', '↑'), down = el('button', 'rack-move', '↓'), del = el('button', 'rack-delete', '×');
      power.addEventListener('click', () => changeStack('Bypass ' + f.name, s => { s[index].enabled = s[index].enabled === false; }));
      lock.addEventListener('click', () => changeStack('Lock ' + f.name, s => { s[index].locked = !s[index].locked; }));
      up.addEventListener('click', () => changeStack('Move signal module', s => { if (index) [s[index - 1], s[index]] = [s[index], s[index - 1]]; }));
      down.addEventListener('click', () => changeStack('Move signal module', s => { if (index < s.length - 1) [s[index + 1], s[index]] = [s[index], s[index + 1]]; }));
      del.addEventListener('click', () => changeStack('Remove ' + f.name, s => s.splice(index, 1)));
      top.append(power, title, lock, up, down, del); module.appendChild(top);
      const controls = el('div', 'rack-controls');
      const mixRow = el('label', 'rack-param');
      const mixLabel = el('span', null, 'Mix');
      const mixValue = el('output', null, Math.round((effect.mix == null ? 1 : effect.mix) * 100) + '%');
      const mixInput = el('input'); mixInput.type = 'range'; mixInput.min = 0; mixInput.max = 100; mixInput.step = 1;
      mixInput.value = Math.round((effect.mix == null ? 1 : effect.mix) * 100);
      let mixBefore = null;
      mixInput.addEventListener('pointerdown', () => { mixBefore = clone(T.effects); });
      mixInput.addEventListener('input', () => {
        T.effects[index].mix = parseInt(mixInput.value) / 100;
        mixValue.textContent = mixInput.value + '%'; D.changed(); app.requestRender();
      });
      mixInput.addEventListener('change', () => {
        const after = clone(T.effects), start = mixBefore || clone(T.effects); mixBefore = null;
        T.effects = start; replaceTarget(after, f.name + ': Mix'); refreshActive();
      });
      mixRow.append(mixLabel, mixValue, mixInput); controls.appendChild(mixRow);
      const maskRow = el('label', 'rack-param');
      const maskLabel = el('span', null, 'Mask');
      const maskSelect = el('select');
      [['', 'NONE'], ['luma', 'LUMINANCE'], ['alpha', 'ALPHA'], ['raster', 'PAINTED']].forEach(([value, label]) => {
        const option = el('option', null, label); option.value = value; option.selected = (effect.mask || '') === value; maskSelect.appendChild(option);
      });
      const invertMask = el('button', 'rack-param-lock', effect.maskInvert ? 'INV' : 'NOR'); invertMask.type = 'button';
      const editMaskBtn = el('button', 'rack-param-lock', 'EDIT'); editMaskBtn.type = 'button'; editMaskBtn.hidden = effect.mask !== 'raster';
      maskSelect.addEventListener('change', () => changeStack(f.name + ': Mask', s => { s[index].mask = maskSelect.value || null; }));
      invertMask.addEventListener('click', e => { e.preventDefault(); changeStack(f.name + ': Invert mask', s => { s[index].maskInvert = !s[index].maskInvert; } ); });
      editMaskBtn.addEventListener('click', e => { e.preventDefault(); editMask(index); });
      maskRow.append(maskLabel, invertMask, editMaskBtn, maskSelect); controls.appendChild(maskRow);
      if (effect.mask === 'raster' && D.signalMasks.has(effect.maskId)) {
        const maskTools = el('div', 'rack-mask-tools'), thumb = makeCanvas(96, 54), paintView = el('button', null, 'VIEW'), duplicate = el('button', null, 'DUP'), soften = el('button', null, 'SOFTEN'), remove = el('button', null, 'DELETE');
        thumb.className = 'rack-mask-thumb';
        const alpha = D.signalMasks.get(effect.maskId), preview = makeCanvas(D.width, D.height), pctx = preview.getContext('2d'), image = pctx.createImageData(D.width, D.height);
        for (let i = 0; i < alpha.length; i++) image.data.set([255, 255, 255, alpha[i]], i * 4);
        pctx.putImageData(image, 0, 0); thumb.getContext('2d').drawImage(preview, 0, 0, thumb.width, thumb.height);
        thumb.addEventListener('click', () => editMask(index));
        paintView.title = 'paint this mask directly over the image'; paintView.addEventListener('click', () => app.beginMaskPainting(effect.maskId));
        duplicate.addEventListener('click', () => D.setPaintedSignalMask(T, index, alpha, { duplicate: true }));
        soften.addEventListener('click', () => {
          const src = makeCanvas(D.width, D.height), sctx = src.getContext('2d'), srcImage = sctx.createImageData(D.width, D.height);
          for (let i = 0; i < alpha.length; i++) srcImage.data.set([255, 255, 255, alpha[i]], i * 4);
          sctx.putImageData(srcImage, 0, 0); const out = makeCanvas(D.width, D.height), octx = out.getContext('2d', { willReadFrequently: true });
          octx.filter = 'blur(4px)'; octx.drawImage(src, 0, 0); const rgba = octx.getImageData(0, 0, D.width, D.height).data;
          D.paintSignalMask(effect.maskId, Uint8ClampedArray.from(alpha, (_, i) => rgba[i * 4 + 3]), 'Soften signal mask');
        });
        remove.addEventListener('click', () => D.deletePaintedSignalMask(T, index));
        maskTools.append(thumb, paintView, duplicate, soften, remove); controls.appendChild(maskTools);
      }
      for (const param of f.params) {
        const rowEl = el('label', 'rack-param');
        const lab = el('span', null, param.label); const val = el('output', null, String(effect.params?.[param.key] ?? param.def));
        const paramLock = el('button', 'rack-param-lock', effect.paramLocks?.[param.key] ? '◆' : '◇'); paramLock.type = 'button'; paramLock.title = 'lock parameter during mutation';
        paramLock.addEventListener('click', e => { e.preventDefault(); changeStack('Lock parameter', s => { s[index].paramLocks ||= {}; s[index].paramLocks[param.key] = !s[index].paramLocks[param.key]; }); });
        const input = el('input'); input.type = 'range'; input.min = param.min; input.max = param.max; input.step = param.step; input.value = effect.params?.[param.key] ?? param.def;
        let before = null;
        input.addEventListener('focus', () => { before ||= clone(T.effects); });
        input.addEventListener('pointerdown', () => { before = clone(T.effects); });
        input.addEventListener('input', () => {
          T.effects[index].params ||= {}; T.effects[index].params[param.key] = parseFloat(input.value);
          val.textContent = input.value; D.changed(); app.requestRender();
        });
        input.addEventListener('change', () => {
          const after = clone(T.effects); const start = before || clone(T.effects); before = null;
          T.effects = start; replaceTarget(after, f.name + ': ' + param.label); refreshActive();
        });
        rowEl.append(lab, paramLock, val, input); controls.appendChild(rowEl);
      }
      if (!f.params.length) controls.appendChild(el('div', 'rack-fixed', 'FIXED-PARAMETER MODULE'));
      module.appendChild(controls);
      title.addEventListener('click', () => module.classList.toggle('open'));
      activeList.appendChild(module);
    });
  };
  app.refreshSignalMasks = refreshActive;

  const refresh = () => {
    list.innerHTML = '';
    const render = (action, deletable) => {
      const r = el('div', 'action-row signal-card');
      const preview = el('canvas', 'signal-preview'); preview.width = 220; preview.height = 96;
      const runB = el('button', 'a-run', 'ADD');
      runB.title = 'add recipe to non-destructive signal rack';
      runB.addEventListener('click', () => {
        const D = app.doc;
        if (!D) return;
        const T = target(); if (!T) return;
        const next = clone(T.effects || []);
        next.push(...action.steps.map((step, i) => ({
          id: 'fx_' + Date.now().toString(36) + '_' + i,
          filter: step.filter, params: { ...defaultParams(step.filter), ...(step.params || {}) }, enabled: step.enabled !== false,
          locked: !!step.locked, paramLocks: step.paramLocks || {},
        })));
        replaceTarget(next, 'Add recipe: ' + action.name, Number.isFinite(action.seed) ? action.seed : T.signalSeed);
        app.requestRender(); refreshActive();
        toast('RECIPE PATCHED IN: ' + action.name);
      });
      const meta = el('div', 'signal-meta');
      meta.append(el('span', 'a-name', action.name), el('span', 'signal-chain', action.steps.map(s => s.filter.replaceAll('-', ' ')).join(' ▸ ')));
      r.append(preview, meta, runB);
      if (deletable) {
        const d = el('button', 'a-del', '✕');
        d.addEventListener('click', () => {
          removeAction(action.id);
          refresh();
        });
        r.appendChild(d);
      }
      list.appendChild(r);
      const drawPreview = () => {
        const ctx = preview.getContext('2d'); ctx.clearRect(0, 0, preview.width, preview.height);
        ctx.fillStyle = '#050505'; ctx.fillRect(0, 0, preview.width, preview.height);
        if (!app.doc) { ctx.fillStyle = '#ff2233'; ctx.font = '52px Big Shoulders'; ctx.fillText('NO SIGNAL', 14, 63); return; }
        const src = app.doc.flattenedCanvas();
        const scale = Math.max(preview.width / src.width, preview.height / src.height);
        const w = src.width * scale, h = src.height * scale;
        ctx.drawImage(src, (preview.width - w) / 2, (preview.height - h) / 2, w, h);
        const layer = { canvas: preview, ctx };
        for (const step of action.steps) applyFilterToLayer({ selection: null }, layer, step.filter, { ...defaultParams(step.filter), ...step.params });
      };
      drawPreview();
      r._drawPreview = drawPreview;
    };
    BUILTIN_ACTIONS.forEach(a => render(a, false));
    listActions().forEach(a => render(a, true));
  };
  refresh();
  app.refreshActions = () => {
    refreshActive();
    list.querySelectorAll('.signal-card').forEach(card => card._drawPreview?.());
  };
  refreshActive();

  recBtn.addEventListener('click', async () => {
    if (!app.recording) {
      app.recording = [];
      recBtn.textContent = '■ STOP';
      recBtn.style.color = 'var(--red)';
      $('#rec-light').hidden = false;
      toast('RECORDING — APPLY FILTERS NOW');
    } else {
      const steps = app.recording;
      app.recording = null;
      recBtn.textContent = '● REC';
      recBtn.style.color = '';
      $('#rec-light').hidden = true;
      if (!steps.length) { toast('NOTHING RECORDED', true); return; }
      const res = await dialog('SAVE RITUAL', (bodyEl) => {
        const name = el('input'); name.type = 'text'; name.value = 'MY RITUAL';
        bodyEl.appendChild(row('Name', name));
        bodyEl.appendChild(el('div', 'dlg-note', steps.length + ' step(s) recorded'));
        return { name };
      }, [
        { label: 'Discard' },
        { label: 'Save', primary: true, value: (c) => c.name.value || 'MY RITUAL' },
      ]);
      if (res) {
        const a = listActions();
        a.push({ id: 'u' + Date.now(), name: res.toUpperCase(), scope: scopeSel.value, steps });
        saveActions(a);
        refresh();
        toast('RITUAL SAVED');
      }
    }
  });
}

/* ---- navigator panel ------------------------------------------------------ */

/* live thumbnail + draggable viewport box; click/drag centers the view */
function buildNavigatorPanel(app, host) {
  const [p, bodyEl] = panelShell('navigator', 'NAVIGATOR');
  const wrap = el('div', 'nav-wrap');
  const cv = el('canvas'); cv.id = 'nav-canvas';
  const box = el('canvas'); box.id = 'nav-rect';
  wrap.append(cv, box);
  const controls = el('div', 'nav-ctrl');
  const zoomOut = el('button', 'pbtn', '−'); zoomOut.title = 'zoom out';
  const fitBtn = el('button', 'pbtn', 'FIT'); fitBtn.title = 'fit on screen';
  const zoomIn = el('button', 'pbtn', '+'); zoomIn.title = 'zoom in';
  const zoomPct = el('span', 'opt-val', '—');
  controls.append(zoomOut, fitBtn, zoomIn, zoomPct);
  bodyEl.append(wrap, controls);
  host.appendChild(p);
  const TW = 260, TH = 172;
  cv.width = TW; cv.height = TH;
  box.width = TW; box.height = TH;

  const metrics = () => {
    const D = app.doc;
    if (!D) return null;
    const scale = Math.min(TW / D.width, TH / D.height);
    const w = D.width * scale, h = D.height * scale;
    const ox = (TW - w) / 2, oy = (TH - h) / 2;
    return { D, scale, w, h, ox, oy };
  };

  const drawThumb = () => {
    const m = metrics();
    if (!m) return;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, TW, TH);
    ctx.fillStyle = '#131313';
    ctx.fillRect(m.ox - 1, m.oy - 1, m.w + 2, m.h + 2);
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(app.doc._compoCtx.canvas, m.ox, m.oy, m.w, m.h);
  };

  const drawRect = () => {
    const m = metrics();
    if (!m) return;
    const ctx = box.getContext('2d');
    ctx.clearRect(0, 0, TW, TH);
    const { zoom, panX, panY } = app.view;
    const vw = app.viewCanvas.width / app.dpr / zoom, vh = app.viewCanvas.height / app.dpr / zoom;
    const x0 = (Math.max(0, -panX / zoom)) * m.scale + m.ox;
    const y0 = (Math.max(0, -panY / zoom)) * m.scale + m.oy;
    const w = Math.min(m.w, vw * m.scale), h = Math.min(m.h, vh * m.scale);
    ctx.strokeStyle = '#ff3428';
    ctx.strokeRect(x0 + .5, y0 + .5, w - 1, h - 1);
    zoomPct.textContent = Math.round(zoom * 100) + '%';
  };

  const seek = (e) => {
    const m = metrics();
    if (!m) return;
    const r = box.getBoundingClientRect();
    const nx = clamp((e.clientX - r.left) * (TW / r.width), 0, TW);
    const ny = clamp((e.clientY - r.top) * (TH / r.height), 0, TH);
    const { zoom } = app.view;
    // center the viewport on the sampled point
    const dx = (nx - m.ox) / m.scale, dy = (ny - m.oy) / m.scale;
    app.view.panX = -dx * zoom + app.viewCanvas.width / app.dpr / 2;
    app.view.panY = -dy * zoom + app.viewCanvas.height / app.dpr / 2;
    app.requestRender();
  };
  box.addEventListener('pointerdown', (e) => { box.setPointerCapture(e.pointerId); seek(e); });
  box.addEventListener('pointermove', (e) => { if (e.buttons & 1) seek(e); });
  zoomOut.addEventListener('click', () => { app.zoomAt(null, null, 1 / 1.25); app.requestRender(); });
  zoomIn.addEventListener('click', () => { app.zoomAt(null, null, 1.25); app.requestRender(); });
  fitBtn.addEventListener('click', () => { app.fitView(); app.requestRender(); });

  app.renderNav = () => {
    if (!app.doc) return;
    const mode = bodyEl.closest('.panel-mode'); // visibility lives on the tab body, not this shell
    if (!mode?.classList.contains('on')) return;
    if (app._navThumbDirty) {
      app._navThumbDirty = false;
      drawThumb();
    }
    drawRect();
  };
}

/* ---- histogram panel ------------------------------------------------------ */

/* luminance (or RGB) histogram from a 256×160 downsample of the composite */
function buildHistogramPanel(app, host) {
  const [p, bodyEl] = panelShell('histogram', 'HISTOGRAM');
  const seg = el('div', 'seg hist-mode');
  const lumBtn = el('button', 'on', 'LUM'); lumBtn.type = 'button';
  const rgbBtn = el('button', null, 'RGB'); rgbBtn.type = 'button';
  seg.append(lumBtn, rgbBtn);
  const cv = el('canvas'); cv.id = 'hist-canvas';
  const info = el('div', 'opt-val hist-info', '—');
  bodyEl.append(seg, cv, info);
  host.appendChild(p);
  cv.width = 256; cv.height = 128;
  let mode = 'lum';
  const setMode = (m) => {
    mode = m;
    lumBtn.classList.toggle('on', m === 'lum');
    rgbBtn.classList.toggle('on', m === 'rgb');
    app._histogramDirty = true;
    app.requestRender();
  };
  lumBtn.addEventListener('click', () => setMode('lum'));
  rgbBtn.addEventListener('click', () => setMode('rgb'));

  app.renderHistogram = () => {
    const D = app.doc;
    if (!D) return;
    if (!bodyEl.closest('.panel-mode')?.classList.contains('on')) return; // visibility lives on the tab body
    const samp = makeCanvas(256, 160);
    const sctx = samp.getContext('2d', { willReadFrequently: true });
    try { sctx.drawImage(D._compoCtx.canvas, 0, 0, 256, 160); } catch (_) { return; }
    const data = sctx.getImageData(0, 0, 256, 160).data;
    const bins = mode === 'lum'
      ? { lum: new Uint32Array(256) }
      : { r: new Uint32Array(256), g: new Uint32Array(256), b: new Uint32Array(256) };
    let sum = 0, area = 0;
    const lums = new Uint8Array(256 * 160);
    for (let i = 0, px = 0; i < data.length; i += 4, px++) {
      const a = data[i + 3];
      if (!a) continue;
      lums[area] = data[i] * .299 + data[i + 1] * .587 + data[i + 2] * .114;
      sum += lums[area]; area++;
      if (mode === 'lum') bins.lum[lums[area - 1]]++;
      else { bins.r[data[i]]++; bins.g[data[i + 1]]++; bins.b[data[i + 2]]++; }
    }
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = '#191919';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.strokeStyle = 'rgba(255,255,255,.07)';
    for (let g = 1; g < 4; g++) {
      ctx.beginPath(); ctx.moveTo(g * 64 + .5, 0); ctx.lineTo(g * 64 + .5, cv.height); ctx.stroke();
    }
    const histMax = arr => Math.max(1, ...arr.slice(1, 255)); // clip outliers at the extremes
    if (mode === 'lum') {
      const peak = histMax(bins.lum);
      ctx.fillStyle = 'rgba(212,212,212,.85)';
      const step = cv.width / 256;
      for (let v = 0; v < 256; v++) {
        const bh = Math.round(Math.sqrt(bins.lum[v] / peak) * (cv.height - 4));
        ctx.fillRect(v * step, cv.height - bh, step, bh);
      }
    } else {
      const peak = Math.max(histMax(bins.r), histMax(bins.g), histMax(bins.b));
      const step = cv.width / 256;
      ctx.globalCompositeOperation = 'lighter';
      [['r', 'rgba(220,70,70,.6)'], ['g', 'rgba(70,200,90,.6)'], ['b', 'rgba(80,130,255,.6)']].forEach(([k, color]) => {
        ctx.fillStyle = color;
        for (let v = 0; v < 256; v++) {
          const bh = Math.round(Math.sqrt(bins[k][v] / peak) * (cv.height - 4));
          ctx.fillRect(v * step, cv.height - bh, step, bh);
        }
      });
      ctx.globalCompositeOperation = 'source-over';
    }
    if (area) {
      const mean = Math.round(sum / area);
      const mid = Array.from(lums.slice(0, area)).sort((x, y) => x - y)[area >> 1];
      info.textContent = `MEAN ${mean} · MEDIAN ${mid} · PIXELS ${(area).toLocaleString()}@¼`;
    } else info.textContent = 'EMPTY';
  };
}

export function buildPanels(app) {
  const host = $('#panels');
  host.innerHTML = '';
  /* two stacked tab groups, Photoshop-style: Color/Brush/Signal on top,
     Navigator/Layers/Histogram/History below (the layers list is the tall one) */
  const topTabs = el('div', 'panel-tabs');
  const bottomTabs = el('div', 'panel-tabs');
  host.append(topTabs, bottomTabs);
  const labels = { color: 'COLOR', brush: 'BRUSH', signal: 'SIGNAL RACK', navigator: 'NAVIGATOR', layers: 'LAYERS', histogram: 'HISTOGRAM', history: 'HISTORY' };
  const groups = {
    top: { order: ['color', 'brush', 'signal'], tabs: {}, current: 'color' },
    bottom: { order: ['navigator', 'layers', 'histogram', 'history'], tabs: {}, current: 'layers' },
  };
  const bodies = {};
  for (const [name, g] of Object.entries(groups)) {
    for (const mode of g.order) {
      const tab = el('button', mode === g.current ? 'on' : null, labels[mode]);
      tab.type = 'button';
      const bodyEl = el('div', 'panel-mode' + (mode === g.current ? ' on' : ''));
      bodyEl.dataset.mode = mode;
      g.tabs[mode] = tab;
      bodies[mode] = bodyEl;
      tab.addEventListener('click', () => activate(name, mode));
      host.appendChild(bodyEl);
    }
  }
  topTabs.append(groups.top.tabs.color, groups.top.tabs.brush, groups.top.tabs.signal);
  bottomTabs.append(groups.bottom.tabs.navigator, groups.bottom.tabs.layers, groups.bottom.tabs.histogram, groups.bottom.tabs.history);
  const activate = (groupName, mode) => {
    const g = groups[groupName];
    g.current = mode;
    for (const m of g.order) {
      g.tabs[m].classList.toggle('on', m === mode);
      bodies[m].classList.toggle('on', m === mode);
    }
    if (mode === 'signal') app.refreshActions?.();
    if (mode === 'layers') app.refreshLayers?.();
    if (mode === 'navigator') app._navThumbDirty = true;
    if (mode === 'histogram') app._histogramDirty = true;
  };
  app.activatePanelMode = (mode) => {
    if (groups.top.order.includes(mode)) return activate('top', mode);
    if (groups.bottom.order.includes(mode)) return activate('bottom', mode);
  };
  buildColorPanel(app, bodies.color);
  buildBrushPanel(app, bodies.brush);
  buildNavigatorPanel(app, bodies.navigator);
  buildLayersPanel(app, bodies.layers);
  buildHistogramPanel(app, bodies.histogram);
  buildHistoryPanel(app, bodies.history);
  buildActionsPanel(app, bodies.signal);
}
