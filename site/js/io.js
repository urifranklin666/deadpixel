/* DEADPIXEL io — .dpx project format (zip), export, import, autosave.
   .dpx = zip{ doc.json, layers/<id>.png, masks/<id>.png } — fflate global from vendor.
   Format v3 stores a layer tree (groups, layer masks, clipping); documents that use
   none of those features still serialize as v2 for maximum compatibility. */

import { Doc, Layer, TextLayer, GroupLayer, AdjustLayer, makeCanvas } from './engine.js';
import { flattenLayers, MAX_TREE_DEPTH } from './layer-tree.js';
import { parsePsd, parsePsdLayers, encodePsd, encodeLayeredPsd } from './psd.js';
import { parseTiff, encodeTiff } from './tiff.js';
import { encodePdf } from './pdf.js';
import { exporterRegistry, importerRegistry } from './formats.js';
import { createWorkerRpc } from './worker-rpc.js';

const FORMAT_VERSION = 4;
const MAX_DIMENSION = 32768;
const MAX_PIXELS = 128 * 1024 * 1024;
const MAX_LAYERS = 256;
const VALID_NODE_TYPES = ['raster', 'text', 'group']; // per-version set lives in validateNodes

function canvasToPngBytes(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) { reject(new Error('Could not encode layer image')); return; }
      try { resolve(new Uint8Array(await blob.arrayBuffer())); }
      catch (error) { reject(error); }
    }, 'image/png');
  });
}

let encodeRpc = null;

function getEncodeRpc() {
  if (encodeRpc) return encodeRpc;
  encodeRpc = createWorkerRpc({
    name: 'encode',
    url: new URL('./encode-worker.js', import.meta.url),
    type: 'module',
  });
  return encodeRpc;
}

async function canvasToPngBytesAsync(canvas) {
  if (typeof Worker === 'undefined' || typeof createImageBitmap === 'undefined') return canvasToPngBytes(canvas);
  const bitmap = await createImageBitmap(canvas);
  const buffer = await getEncodeRpc().post('png', { bitmap }, {
    transfer: [bitmap],
    fallback: () => {
      try { bitmap.close(); } catch (_) { /* already transferred */ }
      return canvasToPngBytes(canvas).then(bytes => bytes.buffer);
    },
  });
  return new Uint8Array(buffer);
}

const autosaveLayerCache = new WeakMap();

export function validateProjectMeta(meta) {
  if (!meta || meta.app !== 'DEADPIXEL') throw new Error('not a DEADPIXEL file');
  if (!Number.isInteger(meta.version) || meta.version < 1 || meta.version > FORMAT_VERSION) {
    throw new Error('unsupported DEADPIXEL project version');
  }
  const { width, height } = meta;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) {
    throw new Error('invalid or oversized project dimensions');
  }
  if (meta.version >= 3) {
    if (!Array.isArray(meta.layersTree)) throw new Error('invalid or oversized layer list');
    const counter = { n: 0 };
    validateNodes(meta.layersTree, 0, counter, meta.version);
    return meta;
  }
  if (!Array.isArray(meta.layers) || meta.layers.length > MAX_LAYERS) {
    throw new Error('invalid or oversized layer list');
  }
  for (const layer of meta.layers) {
    if (!layer || !['raster', 'text'].includes(layer.type) || typeof layer.id !== 'string') {
      throw new Error('invalid layer metadata');
    }
  }
  return meta;
}

function validateAdjustNode(node) {
  if (typeof node.filter !== 'string' || !node.filter) throw new Error('invalid layer metadata');
  if (node.params != null && typeof node.params !== 'object') throw new Error('invalid layer metadata');
  for (const v of Object.values(node.params || {})) {
    if (!Number.isFinite(v)) throw new Error('invalid layer metadata');
  }
}

function validateNodes(nodes, depth, counter, version = 3) {
  const allowed = version >= 4
    ? ['raster', 'text', 'group', 'adjust']
    : ['raster', 'text', 'group'];
  if (depth > MAX_TREE_DEPTH) throw new Error('invalid or oversized layer list');
  for (const node of nodes) {
    if (!node || !allowed.includes(node.type) || typeof node.id !== 'string') {
      throw new Error('invalid layer metadata');
    }
    if (node.type === 'adjust') validateAdjustNode(node);
    if (++counter.n > MAX_LAYERS) throw new Error('invalid or oversized layer list');
    if (node.children != null) {
      if (!Array.isArray(node.children)) throw new Error('invalid layer metadata');
      validateNodes(node.children, depth + 1, counter, version);
    }
  }
}

/* alpha-coverage of a grayscale mask canvas, encoded like signal masks */
async function encodeMaskPng(mask) {
  const { width, height } = mask;
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(mask, 0, 0);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const out = makeCanvas(width, height);
  const octx = out.getContext('2d');
  const image = octx.createImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    // mask coverage stored in alpha; tint magenta so the png stays legible
    image.data[i * 4] = 255; image.data[i * 4 + 1] = 34; image.data[i * 4 + 2] = 51;
    image.data[i * 4 + 3] = rgba[i * 4 + 3];
  }
  octx.putImageData(image, 0, 0);
  return canvasToPngBytesAsync(out);
}

/* rebuild a grayscale mask canvas (white + alpha coverage) from a decoded png */
function decodeMaskCanvas(img, width, height) {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const out = makeCanvas(width, height);
  const octx = out.getContext('2d');
  const image = octx.createImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = 255;
    image.data[i * 4 + 3] = rgba[i * 4 + 3];
  }
  octx.putImageData(image, 0, 0);
  return canvas;
}

const usesTreeFeatures = (doc) =>
  doc.layers.some(l => l.type === 'group') ||
  flattenLayers(doc.layers).some(l => l.mask || l.clipped || l.type === 'adjust');

/* shared per-node serialization (raster image bytes, text props) */
async function serializeNodeFile(doc, l, options, files) {
  let bytes = options.incremental ? autosaveLayerCache.get(l) : null;
  if (!bytes || bytes.revision !== l.revision) {
    bytes = { revision: l.revision, data: await canvasToPngBytesAsync(l.canvas) };
    if (options.incremental) autosaveLayerCache.set(l, bytes);
  }
  files['layers/' + l.id + '.png'] = bytes.data;
}

export async function serializeDoc(doc, options = {}) {
  const flatAll = flattenLayers(doc.layers);
  const hasAdjust = flatAll.some(l => l.type === 'adjust');
  if (!usesTreeFeatures(doc)) return serializeDocV2(doc, options);

  const meta = {
    app: 'DEADPIXEL', version: hasAdjust ? 4 : 3,
    name: doc.name, width: doc.width, height: doc.height,
    activeId: doc._activeId ?? null,
    effects: doc.effects || [],
    signalSeed: doc.signalSeed >>> 0,
    masks: [],
    layersTree: [],
  };
  const files = {};
  for (const [id, alpha] of doc.signalMasks || []) {
    const canvas = makeCanvas(doc.width, doc.height), ctx = canvas.getContext('2d');
    const image = ctx.createImageData(doc.width, doc.height);
    for (let i = 0; i < alpha.length; i++) image.data.set([255, 255, 255, alpha[i]], i * 4);
    ctx.putImageData(image, 0, 0);
    files['masks/' + id + '.png'] = await canvasToPngBytesAsync(canvas);
    meta.masks.push(id);
  }
  const walk = async (list) => {
    const nodes = [];
    for (const l of list) {
      const entry = {
        id: l.id, name: l.name, type: l.type,
        visible: l.visible, opacity: l.opacity, blend: l.blend, locked: l.locked,
        clipped: !!l.clipped,
        effects: l.effects || [], signalSeed: l.signalSeed >>> 0,
      };
      if (l.type === 'group') {
        entry.expanded = !!l.expanded;
        entry.children = await walk(l.children);
      } else if (l.type === 'text') {
        entry.text = { ...l.t };
      } else if (l.type === 'adjust') {
        entry.filter = l.filter;
        entry.params = { ...(l.params || {}) };
      } else {
        await serializeNodeFile(doc, l, options, files);
      }
      if (l.mask) {
        const key = 'layer-' + l.id;
        files['masks/' + key + '.png'] = await encodeMaskPng(l.mask);
        entry.mask = key;
        entry.maskEnabled = l.maskEnabled !== false;
      }
      nodes.push(entry);
    }
    return nodes;
  };
  meta.layersTree = await walk(doc.layers);
  files['doc.json'] = new TextEncoder().encode(JSON.stringify(meta));
  return files;
}

/* legacy flat serializer — v2 layout, unchanged since 1.5 */
async function serializeDocV2(doc, options = {}) {
  const meta = {
    app: 'DEADPIXEL', version: 2,
    name: doc.name, width: doc.width, height: doc.height,
    activeIndex: doc.activeIndex,
    effects: doc.effects || [],
    signalSeed: doc.signalSeed >>> 0,
    masks: [],
    layers: [],
  };
  const files = {};
  for (const [id, alpha] of doc.signalMasks || []) {
    const canvas = makeCanvas(doc.width, doc.height), ctx = canvas.getContext('2d');
    const image = ctx.createImageData(doc.width, doc.height);
    for (let i = 0; i < alpha.length; i++) image.data.set([255, 255, 255, alpha[i]], i * 4);
    ctx.putImageData(image, 0, 0);
    files['masks/' + id + '.png'] = await canvasToPngBytesAsync(canvas);
    meta.masks.push(id);
  }
  for (const l of doc.layers) {
    const entry = {
      id: l.id, name: l.name, type: l.type,
      visible: l.visible, opacity: l.opacity, blend: l.blend, locked: l.locked,
      effects: l.effects || [], signalSeed: l.signalSeed >>> 0,
    };
    if (l.type === 'text') entry.text = { ...l.t };
    else await serializeNodeFile(doc, l, options, files);
    meta.layers.push(entry);
  }
  files['doc.json'] = new TextEncoder().encode(JSON.stringify(meta));
  return files;
}

let zipRpc = null;

function getZipRpc() {
  if (zipRpc) return zipRpc;
  zipRpc = createWorkerRpc({
    name: 'zip',
    url: new URL('./io-worker.js', import.meta.url),
    type: 'module',
  });
  return zipRpc;
}

export function zipFilesAsync(files) {
  if (typeof Worker === 'undefined') return Promise.resolve(fflate.zipSync(files, { level: 6 }));
  return getZipRpc().post('zip', { files }, {
    fallback: () => fflate.zipSync(files, { level: 6 }).buffer,
  }).then(buffer => new Uint8Array(buffer));
}

export async function saveDpx(doc) {
  const files = await serializeDoc(doc);
  const zipped = await zipFilesAsync(files);
  return new Blob([zipped], { type: 'application/zip' });
}

export async function saveProjectFile(doc, handle = null, forcePicker = false) {
  const blob = await saveDpx(doc);
  if ('showSaveFilePicker' in globalThis) {
    let target = forcePicker ? null : handle;
    if (!target) {
      target = await showSaveFilePicker({
        suggestedName: (doc.name || 'untitled').toLowerCase().replace(/[^a-z0-9_-]+/g, '-') + '.dpx',
        types: [{ description: 'DEADPIXEL project', accept: { 'application/zip': ['.dpx'] } }],
      });
    }
    const writable = await target.createWritable();
    await writable.write(blob);
    await writable.close();
    await rememberRecentProject(target);
    return { handle: target, native: true };
  }
  downloadBlob(blob, (doc.name || 'untitled').toLowerCase().replace(/[^a-z0-9_-]+/g, '-') + '.dpx');
  return { handle: null, native: false };
}

function loadImageFromBytes(bytes) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad layer image')); };
    img.src = url;
  });
}

/* ---- project migrations -------------------------------------------------
   Each step upgrades the shape of doc.json one version at a time. The reader
   below only ever builds a v4 tree; old projects are normalized first. */
const MIGRATIONS = {
  1: (meta) => ({ ...meta, version: 2 }),
  2: (meta) => {
    const layers = Array.isArray(meta.layers) ? meta.layers : [];
    const index = Math.max(0, Math.min(layers.length - 1, Number(meta.activeIndex) || 0));
    const layersTree = layers.map((layer) => ({ ...layer, clipped: !!layer.clipped }));
    return {
      ...meta,
      version: 3,
      layersTree,
      activeId: layersTree[index]?.id ?? layersTree.at(-1)?.id ?? null,
    };
  },
  3: (meta) => ({ ...meta, version: 4 }),
};

export function migrateMeta(meta) {
  let next = meta;
  let guard = 0;
  while (next.version < FORMAT_VERSION) {
    const step = MIGRATIONS[next.version];
    if (!step) throw new Error('unsupported DEADPIXEL project version');
    next = step(next);
    if (++guard > FORMAT_VERSION + 1) throw new Error('DEADPIXEL project migration loop');
  }
  return next;
}

export async function docFromFiles(files) {
  if (!files || !files['doc.json']) throw new Error('not a DEADPIXEL file');
  const meta = migrateMeta(validateProjectMeta(JSON.parse(new TextDecoder().decode(files['doc.json']))));
  const doc = new Doc(meta.width, meta.height, { name: meta.name, bg: 'transparent' });
  for (const id of Array.isArray(meta.masks) ? meta.masks : []) {
    const bytes = files['masks/' + id + '.png']; if (!bytes) continue;
    const img = await loadImageFromBytes(bytes);
    const ctx = makeCanvas(meta.width, meta.height).getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const rgba = ctx.getImageData(0, 0, meta.width, meta.height).data;
    const alpha = new Uint8ClampedArray(meta.width * meta.height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3];
    doc.signalMasks.set(id, alpha);
  }
  doc.layers = [];
  const applyCommon = (layer, le) => {
    layer.visible = le.visible !== false;
    layer.opacity = Number.isFinite(le.opacity) ? Math.max(0, Math.min(1, le.opacity)) : 1;
    layer.blend = typeof le.blend === 'string' && le.blend ? le.blend : 'source-over';
    layer.locked = !!le.locked;
    layer.effects = Array.isArray(le.effects) ? le.effects : [];
    if (Number.isFinite(le.signalSeed)) layer.signalSeed = le.signalSeed >>> 0;
  };

  let activeLayer;
  const buildNode = async (le) => {
    let layer;
    if (le.type === 'group') {
      layer = new GroupLayer();
      layer.name = le.name;
      layer.expanded = le.expanded !== false;
    } else if (le.type === 'adjust') {
      layer = new AdjustLayer(le.filter, le.params && { ...le.params }, le.name);
    } else if (le.type === 'text') {
      layer = new TextLayer(meta.width, meta.height, { name: le.name, t: le.text });
    } else {
      layer = new Layer(meta.width, meta.height, le.name);
      const bytes = files['layers/' + le.id + '.png'];
      if (bytes) {
        const img = await loadImageFromBytes(bytes);
        layer.ctx.drawImage(img, 0, 0);
      }
    }
    if (!activeLayer && le.id === meta.activeId) activeLayer = layer;
    if (layer.type === 'group') {
      for (const child of le.children || []) layer.children.push(await buildNode(child));
    }
    applyCommon(layer, le);
    layer.clipped = !!le.clipped;
    if (le.mask && files['masks/' + le.mask + '.png']) {
      const img = await loadImageFromBytes(files['masks/' + le.mask + '.png']);
      layer.mask = decodeMaskCanvas(img, meta.width, meta.height);
      layer.maskEnabled = le.maskEnabled !== false;
      layer.maskRevision = 1;
    }
    return layer;
  };
  for (const le of meta.layersTree) doc.layers.push(await buildNode(le));
  if (!doc.layers.length) doc.layers.push(new Layer(meta.width, meta.height, 'Background'));
  doc.setActiveId((activeLayer ?? doc.flatLayers.at(-1))?.id);
  doc.effects = Array.isArray(meta.effects) ? meta.effects : [];
  if (Number.isFinite(meta.signalSeed)) doc.signalSeed = meta.signalSeed >>> 0;
  doc.dirty = false;
  return doc;
}

export async function openDpx(arrayBuffer) {
  if (!(arrayBuffer instanceof ArrayBuffer) || arrayBuffer.byteLength > 1024 * 1024 * 1024) {
    throw new Error('invalid or oversized DEADPIXEL file');
  }
  const files = fflate.unzipSync(new Uint8Array(arrayBuffer));
  if (!files['doc.json']) throw new Error('not a DEADPIXEL file');
  return docFromFiles(files);
}

/* ---- export ---- */
export function exportDoc(doc, format = 'png', quality = .92, rect = null, scale = 1) {
  if (format === 'psd-layered') {
    return Promise.resolve(new Blob([encodeLayeredPsd(doc)], { type: 'image/vnd.adobe.photoshop' }));
  }
  const factor = [1, 2, 4].includes(scale) ? scale : 1;
  const bg = format === 'jpeg' || format === 'pdf' ? '#ffffff' : null;
  const full = doc.flattenedCanvas(bg);
  const x = rect ? Math.max(0, Math.min(doc.width - 1, Math.round(rect.x))) : 0;
  const y = rect ? Math.max(0, Math.min(doc.height - 1, Math.round(rect.y))) : 0;
  const w = rect ? Math.max(1, Math.min(doc.width - x, Math.round(rect.w))) : doc.width;
  const h = rect ? Math.max(1, Math.min(doc.height - y, Math.round(rect.h))) : doc.height;
  const outW = Math.max(1, Math.round(w * factor));
  const outH = Math.max(1, Math.round(h * factor));
  const canvas = makeCanvas(outW, outH);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = factor !== 1;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(full, x, y, w, h, 0, 0, outW, outH);

  if (format === 'psd') {
    const data = ctx.getImageData(0, 0, outW, outH).data;
    const bytes = encodePsd({ width: outW, height: outH, data });
    return Promise.resolve(new Blob([bytes], { type: 'image/vnd.adobe.photoshop' }));
  }
  if (format === 'tiff') {
    const data = ctx.getImageData(0, 0, outW, outH).data;
    const bytes = encodeTiff({ width: outW, height: outH, data });
    return Promise.resolve(new Blob([bytes], { type: 'image/tiff' }));
  }
  if (format === 'pdf') {
    return new Promise((resolve, reject) => {
      canvas.toBlob(async (blob) => {
        if (!blob) { reject(new Error('Could not encode PDF image')); return; }
        try {
          const jpeg = new Uint8Array(await blob.arrayBuffer());
          resolve(new Blob([encodePdf({ width: outW, height: outH, jpeg, title: doc.name || 'DEADPIXEL' })], { type: 'application/pdf' }));
        } catch (error) { reject(error); }
      }, 'image/jpeg', quality);
    });
  }
  const mime = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' }[format];
  return new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
}

/* Encode one canvas in a registry format. JPEG composites on white; PNG,
   WebP, TIFF, and PSD keep alpha. */
export async function encodeCanvasAsync(canvas, format = 'png', quality = .92) {
  const exporter = exporterRegistry.get(format);
  if (!exporter?.layerExport) throw new Error('UNSUPPORTED LAYER EXPORT FORMAT');
  if (format === 'png' || format === 'jpeg' || format === 'webp') {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not encode layer image')), exporter.mime, quality);
    });
  }
  const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height).data;
  if (format === 'tiff') {
    return new Blob([encodeTiff({ width: canvas.width, height: canvas.height, data })], { type: exporter.mime });
  }
  if (format === 'psd') {
    return new Blob([encodePsd({ width: canvas.width, height: canvas.height, data })], { type: exporter.mime });
  }
  throw new Error('UNSUPPORTED LAYER EXPORT FORMAT');
}

/* Every visible raster/text leaf as its own file in a zip. Blend mode,
   opacity, clipping, and document-level effects are not baked; use Export PNG
   for the composited result. */
export async function exportLayersZip(doc, { visibleOnly = true, format = 'png', quality = .92 } = {}) {
  const exporter = exporterRegistry.get(format);
  if (!exporter?.layerExport) throw new Error('UNSUPPORTED LAYER EXPORT FORMAT');
  const leaves = flattenLayers(doc.layers).filter((layer) =>
    layer.type !== 'group' && layer.type !== 'adjust' && (!visibleOnly || layer.visible));
  if (!leaves.length) throw new Error('NO EXPORTABLE LAYERS');
  const files = {};
  const used = new Set();
  for (const [index, layer] of leaves.entries()) {
    const canvas = makeCanvas(doc.width, doc.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (format === 'jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, doc.width, doc.height); }
    ctx.drawImage(layer.canvas, 0, 0);
    if (layer.mask && layer.maskEnabled) {
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(layer.mask, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
    }
    let base = String(layer.name || 'layer-' + (index + 1))
      .toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'layer-' + (index + 1);
    let name = base, suffix = 2;
    while (used.has(name)) name = base + '-' + (suffix++);
    used.add(name);
    const blob = await encodeCanvasAsync(canvas, format, quality);
    files[String(index + 1).padStart(2, '0') + '-' + name + '.' + exporter.extension] =
      new Uint8Array(await blob.arrayBuffer());
  }
  const zipped = await zipFilesAsync(files);
  return new Blob([zipped], { type: 'application/zip' });
}

/* Copy the composited frame as PNG. Requires a secure context (hosted or the
   desktop shell); the caller surfaces the failure. */
export async function copyMergedToClipboard(doc) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error('CLIPBOARD IMAGES ARE NOT AVAILABLE IN THIS BROWSER');
  }
  const canvas = doc.flattenedCanvas(null);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

export function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ---- import ---- */
export function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unsupported image')); };
    img.src = url;
  });
}

export function docFromImage(img, name) {
  const doc = new Doc(img.naturalWidth, img.naturalHeight, { name: name || 'IMPORTED', bg: 'transparent' });
  doc.layers[0].ctx.drawImage(img, 0, 0);
  doc.layers[0].name = 'Image';
  doc.dirty = false;
  return doc;
}

export function docFromPsd(buffer, name = 'IMPORTED') {
  let layered = null;
  try { layered = parsePsdLayers(buffer); } catch (_) { layered = null; }
  if (layered?.layers?.length) return docFromPsdLayers(layered, name);
  const parsed = parsePsd(buffer);
  const doc = new Doc(parsed.width, parsed.height, { name, bg: 'transparent' });
  const layer = doc.layers[0];
  const image = layer.ctx.createImageData(parsed.width, parsed.height);
  image.data.set(parsed.data);
  layer.ctx.putImageData(image, 0, 0);
  layer.name = 'PSD COMPOSITE';
  doc.dirty = false;
  doc._psdLayered = false;
  return doc;
}

function psdMaskCanvas(doc, mask) {
  const canvas = makeCanvas(doc.width, doc.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const image = ctx.createImageData(mask.width, mask.height);
  for (let pixel = 0; pixel < mask.data.length; pixel++) {
    const at = pixel * 4;
    image.data[at] = 255;
    image.data[at + 1] = 255;
    image.data[at + 2] = 255;
    image.data[at + 3] = mask.data[pixel];
  }
  ctx.putImageData(image, mask.left, mask.top);
  return canvas;
}

function docFromPsdLayers(layered, name) {
  const doc = new Doc(layered.width, layered.height, { name, bg: 'transparent' });
  const build = (node) => {
    if (node.kind === 'group') {
      const group = new GroupLayer(node.name);
      group.visible = node.visible;
      group.opacity = node.opacity;
      group.blend = node.blend;
      group.clipped = node.clipped;
      if (node.mask) {
        group.mask = psdMaskCanvas(doc, node.mask);
        group.maskEnabled = node.mask.enabled;
        group.maskRevision = 1;
      }
      group.children = node.children.map(build);
      return group;
    }
    const layer = new Layer(doc.width, doc.height, node.name);
    if (node.image) {
      const image = layer.ctx.createImageData(node.image.width, node.image.height);
      image.data.set(node.image.data);
      layer.ctx.putImageData(image, node.image.left, node.image.top);
    }
    layer.visible = node.visible;
    layer.opacity = node.opacity;
    layer.blend = node.blend;
    layer.clipped = node.clipped;
    if (node.mask) {
      layer.mask = psdMaskCanvas(doc, node.mask);
      layer.maskEnabled = node.mask.enabled;
      layer.maskRevision = 1;
    }
    return layer;
  };
  doc.layers = layered.layers.map(build);
  if (!doc.layers.length) doc.layers.push(new Layer(layered.width, layered.height, 'Background'));
  doc.setActiveId(doc.flatLayers.at(-1)?.id);
  doc.dirty = false;
  doc._psdLayered = true;
  return doc;
}

export function docFromTiff(buffer, name = 'IMPORTED') {
  const parsed = parseTiff(buffer);
  const doc = new Doc(parsed.width, parsed.height, { name, bg: 'transparent' });
  const layer = doc.layers[0];
  const image = layer.ctx.createImageData(parsed.width, parsed.height);
  image.data.set(parsed.data);
  layer.ctx.putImageData(image, 0, 0);
  layer.name = 'TIFF COMPOSITE';
  doc.dirty = false;
  return doc;
}

/* ---- autosave (IndexedDB, crash recovery) ---- */
const DB_NAME = 'deadpixel', STORE = 'autosave', RECENT_STORE = 'recent';
function db() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      if (!req.result.objectStoreNames.contains(RECENT_STORE)) req.result.createObjectStore(RECENT_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function rememberRecentProject(handle) {
  if (!handle) return;
  try {
    const d = await db();
    await new Promise((resolve, reject) => {
      const tx = d.transaction(RECENT_STORE, 'readwrite');
      tx.objectStore(RECENT_STORE).put({ handle, name: handle.name, when: Date.now() }, handle.name);
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    });
    d.close();
  } catch (_) { /* handle persistence is optional */ }
}

export async function listRecentProjects() {
  try {
    const d = await db();
    const records = await new Promise((resolve, reject) => {
      const req = d.transaction(RECENT_STORE).objectStore(RECENT_STORE).getAll();
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    });
    d.close();
    return records.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.when - a.when).slice(0, 12);
  } catch (_) { return []; }
}

export async function updateRecentProject(record, patch) {
  if (!record?.name) return;
  try {
    const d = await db();
    await new Promise((resolve, reject) => {
      const tx = d.transaction(RECENT_STORE, 'readwrite');
      tx.objectStore(RECENT_STORE).put({ ...record, ...patch }, record.name);
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    }); d.close();
  } catch (_) { /* optional recent metadata */ }
}

export async function forgetRecentProject(record) {
  if (!record?.name) return;
  try {
    const d = await db();
    await new Promise(resolve => { const tx = d.transaction(RECENT_STORE, 'readwrite'); tx.objectStore(RECENT_STORE).delete(record.name); tx.oncomplete = resolve; tx.onerror = resolve; });
    d.close();
  } catch (_) { /* optional recent metadata */ }
}

export async function fileFromRecentProject(record) {
  if (!record?.handle) throw new Error('Recent project handle is unavailable');
  let permission = await record.handle.queryPermission({ mode: 'readwrite' });
  if (permission !== 'granted') permission = await record.handle.requestPermission({ mode: 'readwrite' });
  if (permission !== 'granted') throw new DOMException('File access denied', 'NotAllowedError');
  return record.handle.getFile();
}
let autosaveInFlight = null;
let autosavePending = null;
let autosaveReporter = () => {};
export const setAutosaveReporter = (reporter) => { autosaveReporter = typeof reporter === 'function' ? reporter : () => {}; };

async function writeAutosave(doc) {
  autosaveReporter('saving');
  try {
    const files = await serializeDoc(doc, { incremental: true });
    const scale = Math.min(1, 240 / doc.width, 140 / doc.height);
    const preview = makeCanvas(Math.max(1, Math.round(doc.width * scale)), Math.max(1, Math.round(doc.height * scale)));
    preview.getContext('2d').drawImage(doc.compose(), 0, 0, preview.width, preview.height);
    const thumbnail = await canvasToPngBytesAsync(preview);
    const d = await db();
    await new Promise((resolve, reject) => {
      const tx = d.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const get = store.get('history');
      get.onsuccess = () => {
        const history = Array.isArray(get.result) ? get.result : [];
        history.push({ when: Date.now(), name: doc.name, width: doc.width, height: doc.height, thumbnail, files });
        const keep = Math.max(1, Math.min(10, parseInt(localStorage.getItem('deadpixel.recoveryCount') || '3')));
        store.put(history.slice(-keep), 'history');
        store.delete('last');
      };
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    });
    d.close();
    autosaveReporter('saved');
  } catch (e) { autosaveReporter('error', e); }
}

export function autosave(doc) {
  if (autosaveInFlight) {
    autosavePending = doc;
    return autosaveInFlight;
  }
  autosaveInFlight = writeAutosave(doc).finally(() => {
    autosaveInFlight = null;
    const pending = autosavePending;
    autosavePending = null;
    if (pending) autosave(pending);
  });
  return autosaveInFlight;
}
export async function loadAutosaves() {
  try {
    const d = await db();
    const rec = await new Promise((resolve, reject) => {
      const tx = d.transaction(STORE, 'readonly');
      const store = tx.objectStore(STORE);
      const req = store.get('history');
      req.onsuccess = () => {
        const history = req.result;
        if (Array.isArray(history) && history.length) { resolve(history); return; }
        const legacy = store.get('last');
        legacy.onsuccess = () => resolve(legacy.result ? [legacy.result] : []);
        legacy.onerror = () => reject(legacy.error);
      };
      req.onerror = () => reject(req.error);
    });
    d.close();
    return rec || [];
  } catch (e) { return []; }
}
export async function loadAutosave() {
  const records = await loadAutosaves();
  return records[records.length - 1] || null;
}
export async function deleteAutosave(when) {
  try {
    const d = await db();
    await new Promise((resolve, reject) => {
      const tx = d.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE), req = store.get('history');
      req.onsuccess = () => store.put((req.result || []).filter(record => record.when !== when), 'history');
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    });
    d.close();
  } catch (_) { /* optional recovery cleanup */ }
}
export async function clearAutosave() {
  try {
    const d = await db();
    await new Promise((resolve) => {
      const tx = d.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete('last');
      tx.objectStore(STORE).delete('history');
      tx.oncomplete = resolve; tx.onerror = resolve;
    });
    d.close();
  } catch (e) { /* ignore */ }
}


/* ---- format manifests ---------------------------------------------------
   Registered after the codecs so the UI can build commands, dialogs, and
   picker filters from the same list. */
exporterRegistry.register({
  id: 'png', name: 'PNG', commandLabel: 'Export PNG', key: 'Ctrl+Shift+E',
  extension: 'png', mime: 'image/png', quality: false, layerExport: true, note: 'flattened',
  encode: (doc, { quality, rect, scale }) => exportDoc(doc, 'png', quality, rect, scale),
});
exporterRegistry.register({
  id: 'jpeg', name: 'JPEG', commandLabel: 'Export JPEG',
  extension: 'jpg', mime: 'image/jpeg', quality: true, layerExport: true, note: 'flattened on white',
  encode: (doc, { quality, rect, scale }) => exportDoc(doc, 'jpeg', quality, rect, scale),
});
exporterRegistry.register({
  id: 'webp', name: 'WebP', commandLabel: 'Export WebP',
  extension: 'webp', mime: 'image/webp', quality: true, layerExport: true, note: 'flattened',
  encode: (doc, { quality, rect, scale }) => exportDoc(doc, 'webp', quality, rect, scale),
});
exporterRegistry.register({
  id: 'psd', name: 'PSD', commandLabel: 'Export PSD',
  extension: 'psd', mime: 'image/vnd.adobe.photoshop', quality: false, layerExport: true,
  note: 'flattened 8-bit RGBA composite',
  encode: (doc, { quality, rect, scale }) => exportDoc(doc, 'psd', quality, rect, scale),
});
exporterRegistry.register({
  id: 'psd-layered', name: 'PSD LAYERS', commandLabel: 'Export Layered PSD',
  extension: 'psd', mime: 'image/vnd.adobe.photoshop', quality: false, scale: false,
  note: 'editable raster layers · groups, masks, clipping, blend · flatten adjustments first',
  encode: (doc) => exportDoc(doc, 'psd-layered'),
});
exporterRegistry.register({
  id: 'pdf', name: 'PDF', commandLabel: 'Export PDF',
  extension: 'pdf', mime: 'application/pdf', quality: true, note: 'flattened on white · one page',
  encode: (doc, { quality, rect, scale }) => exportDoc(doc, 'pdf', quality, rect, scale),
});
exporterRegistry.register({
  id: 'tiff', name: 'TIFF', commandLabel: 'Export TIFF',
  extension: 'tif', mime: 'image/tiff', quality: false, layerExport: true, note: 'flattened 8-bit RGBA',
  encode: (doc, { quality, rect, scale }) => exportDoc(doc, 'tiff', quality, rect, scale),
});

importerRegistry.register({
  id: 'dpx', label: 'DEADPIXEL project', extensions: ['.dpx'], accept: 'application/zip',
});
importerRegistry.register({
  id: 'psd', label: 'Photoshop', extensions: ['.psd'], accept: 'image/vnd.adobe.photoshop',
});
importerRegistry.register({
  id: 'tiff', label: 'TIFF', extensions: ['.tif', '.tiff'], accept: 'image/tiff',
});
importerRegistry.register({
  id: 'png', label: 'PNG', extensions: ['.png'], accept: 'image/png',
});
importerRegistry.register({
  id: 'jpeg', label: 'JPEG', extensions: ['.jpg', '.jpeg'], accept: 'image/jpeg',
});
importerRegistry.register({
  id: 'webp', label: 'WebP', extensions: ['.webp'], accept: 'image/webp',
});
importerRegistry.register({
  id: 'avif', label: 'AVIF', extensions: ['.avif'], accept: 'image/avif',
});
importerRegistry.register({
  id: 'gif', label: 'GIF', extensions: ['.gif'], accept: 'image/gif',
});
importerRegistry.register({
  id: 'bmp', label: 'BMP', extensions: ['.bmp'], accept: 'image/bmp',
});
importerRegistry.register({
  id: 'svg', label: 'SVG', extensions: ['.svg'], accept: 'image/svg+xml',
});
