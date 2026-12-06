/* DEADPIXEL export dialogs. */

import { exporterRegistry } from '../formats.js';
import { exportLayersZip, downloadBlob } from '../io.js';
import { el, row, dialog, toast } from './dom.js';

export async function exportDialog(app, format, rect = null) {
  const D = app.doc;
  const exporter = exporterRegistry.get(format);
  if (!exporter) { toast('UNKNOWN EXPORT FORMAT', true); return; }
  const res = await dialog('EXPORT ' + exporter.name + (rect ? ' SELECTION' : ''), (body) => {
    const name = el('input'); name.type = 'text';
    name.value = (D.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-') || 'deadpixel') + (rect ? '-selection' : '');
    body.appendChild(row('Filename', name));
    let scale = null;
    if (exporter.scale !== false) {
      scale = el('select');
      for (const factor of [1, 2, 4]) {
        const option = el('option', null, factor + '×');
        option.value = String(factor);
        scale.appendChild(option);
      }
      body.appendChild(row('Scale', scale));
    }
    let q = null;
    if (exporter.quality) {
      q = el('input'); q.type = 'range'; q.min = 10; q.max = 100; q.value = 92; q.className = 'grow';
      const qv = el('span', 'opt-val', '92');
      q.addEventListener('input', () => qv.textContent = q.value);
      const r = el('div', 'dlg-row');
      r.appendChild(el('label', null, 'Quality'));
      r.append(q, qv);
      body.appendChild(r);
    }
    body.appendChild(el('div', 'dlg-note',
      `${rect ? String(rect.w) + '×' + String(rect.h) + 'px selection from ' : ''}${D.width}×${D.height}px, ${exporter.note || 'flattened'}`));
    return { name, q, scale };
  }, [
    { label: 'Cancel' },
    { label: 'Export', primary: true, value: (c) => ({ name: c.name.value || 'deadpixel', q: c.q ? parseInt(c.q.value) / 100 : .92, scale: c.scale ? parseInt(c.scale.value, 10) : 1 }) },
  ]);
  if (res) {
    try {
      const blob = await exporter.encode(D, { quality: res.q, rect, scale: res.scale });
      downloadBlob(blob, res.name + '.' + exporter.extension);
      toast('EXPORTED ' + res.name + '.' + exporter.extension);
    } catch (error) {
      toast(error?.message || 'EXPORT FAILED', true);
    }
  }
}

export async function exportLayersDialog(app) {
  const D = app.doc;
  const leaves = D.flatLayers.filter((layer) => layer.type !== 'group' && layer.type !== 'adjust' && layer.visible);
  const formats = exporterRegistry.items.filter((exporter) => exporter.layerExport);
  const res = await dialog('EXPORT LAYERS', (body) => {
    const name = el('input'); name.type = 'text';
    name.value = (D.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-') || 'deadpixel') + '-layers';
    body.appendChild(row('Archive', name));
    const format = el('select');
    for (const exporter of formats) {
      const option = el('option', null, exporter.name);
      option.value = exporter.id;
      format.appendChild(option);
    }
    body.appendChild(row('Format', format));
    const q = el('input'); q.type = 'range'; q.min = 10; q.max = 100; q.value = 92; q.className = 'grow';
    const qv = el('span', 'opt-val', '92');
    q.addEventListener('input', () => { qv.textContent = q.value; });
    const qbox = el('div', 'grow');
    qbox.append(q, qv);
    const qualityRow = row('Quality', qbox);
    body.appendChild(qualityRow);
    const note = el('div', 'dlg-note');
    const update = () => {
      const exporter = formats.find((entry) => entry.id === format.value) || formats[0];
      qualityRow.hidden = !exporter?.quality;
      note.innerHTML = `${leaves.length} visible layer${leaves.length === 1 ? '' : 's'} as individual ${exporter?.name || 'image'} files inside a zip.<br>` +
        'Blend modes, opacity, clipping, and document effects are not baked — use Export PNG for the composited frame.';
    };
    format.addEventListener('change', update);
    update();
    body.appendChild(note);
    return { name, format, q };
  }, [
    { label: 'Cancel' },
    { label: 'Export ZIP', primary: true, value: (c) => ({
      name: c.name.value || 'deadpixel-layers',
      format: c.format.value,
      q: parseInt(c.q.value) / 100,
    }) },
  ]);
  if (!res) return;
  try {
    const blob = await exportLayersZip(D, { format: res.format, quality: res.q });
    downloadBlob(blob, res.name + '.zip');
    toast('EXPORTED ' + leaves.length + ' ' + res.format.toUpperCase() + ' LAYER' + (leaves.length === 1 ? '' : 'S'));
  } catch (error) {
    toast(error?.message || 'LAYER EXPORT FAILED', true);
  }
}
