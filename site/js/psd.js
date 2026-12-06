/* DEADPIXEL PSD import — flattened composite only.
   Supports 8/16-bit RGB and grayscale, raw or PackBits RLE, PSD version 1.
   Layer trees, CMYK, indexed, Lab, ZIP-compressed image data, and PSB are
   rejected with an explicit message. */

const MAX_DIMENSION = 32768;
const MAX_PIXELS = 128 * 1024 * 1024;

const BLEND_MODES = {
  'norm': 'source-over', 'mul ': 'multiply', 'scrn': 'screen', 'over': 'overlay',
  'dark': 'darken', 'lite': 'lighten', 'div ': 'color-dodge', 'idiv': 'color-burn',
  'hLit': 'hard-light', 'sLit': 'soft-light', 'diff': 'difference', 'smud': 'exclusion',
  'hue ': 'hue', 'sat ': 'saturation', 'colr': 'color', 'lum ': 'luminosity',
  'pass': 'pass-through',
};

export function isPsd(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  return bytes.length >= 26 &&
    bytes[0] === 0x38 && bytes[1] === 0x42 && bytes[2] === 0x50 && bytes[3] === 0x53;
}

function fail(message) { throw new Error(message); }

function readPsdHeader(bytes) {
  if (!isPsd(bytes)) fail('not a Photoshop file');
  if (bytes.length < 26) fail('truncated Photoshop header');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(4);
  if (version !== 1) fail('PSB files are not supported');
  const channels = view.getUint16(12);
  const height = view.getUint32(14);
  const width = view.getUint32(18);
  const depth = view.getUint16(22);
  const mode = view.getUint16(24);
  if (width < 1 || height < 1 || width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) {
    fail('invalid or oversized Photoshop dimensions');
  }
  if (depth !== 8 && depth !== 16) fail('only 8- and 16-bit Photoshop files are supported');
  if (mode !== 3 && mode !== 1) fail('only RGB and grayscale Photoshop files are supported');
  if (mode === 3 && channels < 3) fail('RGB Photoshop file has too few channels');
  if (mode === 1 && channels < 1) fail('grayscale Photoshop file has no channel');
  return { view, version, channels, width, height, depth, mode };
}

function readSection(view, bytes, offset) {
  if (offset + 4 > bytes.length) fail('truncated Photoshop section');
  const length = view.getUint32(offset);
  const start = offset + 4;
  if (length > bytes.length - start) fail('truncated Photoshop section');
  return { start, length, end: start + length };
}

export function parsePsd(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const { view, channels, height, width, depth, mode } = readPsdHeader(bytes);

  const samples = mode === 3 ? (channels >= 4 ? 4 : 3) : (channels >= 2 ? 2 : 1);

  let offset = 26;
  offset = readSection(view, bytes, offset).end; // color mode data
  offset = readSection(view, bytes, offset).end; // image resources
  offset = readSection(view, bytes, offset).end; // layer and mask info

  if (offset + 2 > bytes.length) fail('truncated Photoshop image data');
  const compression = view.getUint16(offset);
  offset += 2;

  const planeSize = width * height;
  const bytesPerSample = depth === 16 ? 2 : 1;
  const planes = [];

  if (compression === 0) {
    const required = channels * planeSize * bytesPerSample;
    if (offset + required > bytes.length) fail('truncated Photoshop pixel data');
    for (let channel = 0; channel < channels; channel++) {
      if (channel < samples) {
        const plane = new Uint8Array(planeSize);
        for (let pixel = 0; pixel < planeSize; pixel++) {
          plane[pixel] = bytes[offset + pixel * bytesPerSample];
        }
        planes.push(plane);
      }
      offset += planeSize * bytesPerSample;
    }
  } else if (compression === 1) {
    const rows = channels * height;
    if (offset + rows * 2 > bytes.length) fail('truncated Photoshop row table');
    const counts = new Uint32Array(rows);
    for (let row = 0; row < rows; row++) {
      counts[row] = view.getUint16(offset);
      offset += 2;
    }
    for (let channel = 0; channel < channels; channel++) {
      const plane = channel < samples ? new Uint8Array(planeSize) : null;
      for (let y = 0; y < height; y++) {
        const count = counts[channel * height + y];
        const end = offset + count;
        if (end > bytes.length) fail('truncated Photoshop RLE row');
        const rowBytes = width * bytesPerSample;
        const decoded = new Uint8Array(rowBytes);
        let x = 0;
        while (x < rowBytes && offset < end) {
          const n = view.getInt8(offset++);
          if (n >= 0) {
            const length = n + 1;
            for (let k = 0; k < length && x < rowBytes; k++) decoded[x++] = bytes[offset++] ?? 0;
          } else if (n !== -128) {
            const length = 1 - n;
            const value = bytes[offset++] ?? 0;
            for (let k = 0; k < length && x < rowBytes; k++) decoded[x++] = value;
          }
        }
        if (x < rowBytes) fail('truncated Photoshop RLE row');
        if (plane) {
          for (let px = 0; px < width; px++) plane[y * width + px] = decoded[px * bytesPerSample];
        }
        offset = end;
      }
      if (plane) planes.push(plane);
    }
  } else {
    fail('ZIP-compressed Photoshop image data is not supported');
  }

  const data = new Uint8ClampedArray(planeSize * 4);
  for (let pixel = 0; pixel < planeSize; pixel++) {
    let r, g, b, a = 255;
    if (mode === 3) {
      r = planes[0][pixel]; g = planes[1][pixel]; b = planes[2][pixel];
      if (samples === 4) a = planes[3][pixel];
    } else {
      r = g = b = planes[0][pixel];
      if (samples === 2) a = planes[1][pixel];
    }
    const at = pixel * 4;
    data[at] = r; data[at + 1] = g; data[at + 2] = b; data[at + 3] = a;
  }

  return { width, height, channels: samples, depth, mode, data };
}

function decodeLayerChannel(bytes, view, start, end, width, height, depth) {
  const bytesPerSample = depth === 16 ? 2 : 1;
  const planeSize = width * height;
  if (start + 2 > end) fail('truncated Photoshop layer channel');
  const compression = view.getUint16(start);
  let offset = start + 2;
  const plane = new Uint8Array(planeSize);
  if (compression === 0) {
    const required = planeSize * bytesPerSample;
    if (offset + required > end) fail('truncated Photoshop layer channel');
    for (let pixel = 0; pixel < planeSize; pixel++) plane[pixel] = bytes[offset + pixel * bytesPerSample];
    return plane;
  }
  if (compression === 1) {
    if (offset + height * 2 > end) fail('truncated Photoshop layer RLE table');
    const counts = new Uint16Array(height);
    for (let row = 0; row < height; row++) { counts[row] = view.getUint16(offset); offset += 2; }
    for (let row = 0; row < height; row++) {
      const count = counts[row];
      const rowEnd = offset + count;
      if (rowEnd > end) fail('truncated Photoshop layer RLE row');
      const rowBytes = width * bytesPerSample;
      const decoded = new Uint8Array(rowBytes);
      let x = 0;
      while (x < rowBytes && offset < rowEnd) {
        const n = view.getInt8(offset++);
        if (n >= 0) {
          const length = n + 1;
          for (let k = 0; k < length && x < rowBytes; k++) decoded[x++] = bytes[offset++] ?? 0;
        } else if (n !== -128) {
          const length = 1 - n;
          const value = bytes[offset++] ?? 0;
          for (let k = 0; k < length && x < rowBytes; k++) decoded[x++] = value;
        }
      }
      if (x < rowBytes) fail('truncated Photoshop layer RLE row');
      for (let pixel = 0; pixel < width; pixel++) plane[row * width + pixel] = decoded[pixel * bytesPerSample];
      offset = rowEnd;
    }
    return plane;
  }
  fail('ZIP-compressed Photoshop layer data is not supported');
}

function ascii(bytes, start, length) {
  let text = '';
  for (let i = 0; i < length; i++) text += String.fromCharCode(bytes[start + i] || 0);
  return text;
}

function utf16be(bytes, start, length) {
  let text = '';
  for (let i = 0; i + 1 < length; i += 2) {
    text += String.fromCharCode((bytes[start + i] << 8) | bytes[start + i + 1]);
  }
  return text;
}

function recordImage(record, mode) {
  const width = record.right - record.left;
  const height = record.bottom - record.top;
  if (width <= 0 || height <= 0) return null;
  const data = new Uint8ClampedArray(width * height * 4);
  const alpha = record.planes[-1];
  for (let pixel = 0; pixel < width * height; pixel++) {
    let r, g, b;
    if (mode === 3) {
      r = record.planes[0]?.[pixel] ?? 0;
      g = record.planes[1]?.[pixel] ?? 0;
      b = record.planes[2]?.[pixel] ?? 0;
    } else {
      r = g = b = record.planes[0]?.[pixel] ?? 0;
    }
    const at = pixel * 4;
    data[at] = r;
    data[at + 1] = g;
    data[at + 2] = b;
    data[at + 3] = alpha ? alpha[pixel] : 255;
  }
  return { left: record.left, top: record.top, width, height, data };
}

function recordMask(record) {
  if (!record.mask) return null;
  const width = record.mask.right - record.mask.left;
  const height = record.mask.bottom - record.mask.top;
  if (width <= 0 || height <= 0) return null;
  const plane = record.planes[-2] || record.planes[-3];
  if (!plane) return null;
  return {
    left: record.mask.left,
    top: record.mask.top,
    width,
    height,
    data: plane,
    enabled: (record.mask.flags & 0x02) === 0,
  };
}

/* Read the layer tree without touching the flattened composite. Returns plain
   descriptors in bottom-to-top paint order; io.js turns them into engine nodes.
   Any malformed or unsupported layer data throws so the caller can fall back
   to the flattened composite instead of showing a partial document. */
export function parsePsdLayers(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const { view, width, height, depth, mode } = readPsdHeader(bytes);
  let offset = 26;
  offset = readSection(view, bytes, offset).end; // color mode data
  offset = readSection(view, bytes, offset).end; // image resources
  const layerMask = readSection(view, bytes, offset);
  if (layerMask.length < 6) return { width, height, depth, mode, layers: [] };

  let at = layerMask.start;
  const layerInfoLength = view.getUint32(at);
  at += 4;
  const layerInfoStart = at;
  const layerInfoEnd = layerInfoStart + layerInfoLength;
  if (layerInfoEnd > layerMask.end) fail('truncated Photoshop layer info');
  if (layerInfoLength < 2) return { width, height, depth, mode, layers: [] };
  const layerCount = view.getInt16(at);
  at += 2;
  const total = Math.abs(layerCount);
  if (!total) return { width, height, depth, mode, layers: [] };
  if (total > 256) fail('Photoshop file has too many layers');

  const records = [];
  for (let index = 0; index < total; index++) {
    if (at + 18 > layerInfoEnd) fail('truncated Photoshop layer record');
    const top = view.getInt32(at);
    const left = view.getInt32(at + 4);
    const bottom = view.getInt32(at + 8);
    const right = view.getInt32(at + 12);
    at += 16;
    if (right < left || bottom < top) fail('invalid Photoshop layer bounds');
    const channelCount = view.getUint16(at);
    at += 2;
    if (channelCount > 16) fail('invalid Photoshop layer channel count');
    const channels = [];
    for (let channel = 0; channel < channelCount; channel++) {
      if (at + 6 > layerInfoEnd) fail('truncated Photoshop layer channel table');
      channels.push({ id: view.getInt16(at), length: view.getUint32(at + 2) });
      at += 6;
    }
    if (at + 12 > layerInfoEnd) fail('truncated Photoshop layer record');
    if (ascii(bytes, at, 4) !== '8BIM') fail('unsupported Photoshop layer signature');
    const blendKey = ascii(bytes, at + 4, 4);
    at += 8;
    const opacity = bytes[at++];
    const clipping = bytes[at++];
    const flags = bytes[at++];
    at++; // filler
    const extraLength = view.getUint32(at);
    at += 4;
    const extraStart = at;
    const extraEnd = extraStart + extraLength;
    if (extraEnd > layerInfoEnd) fail('truncated Photoshop layer extra data');

    let mask = null;
    if (at + 4 > extraEnd) fail('truncated Photoshop layer extra data');
    const maskLength = view.getUint32(at);
    at += 4;
    if (maskLength > 0) {
      if (at + 18 > extraEnd) fail('truncated Photoshop layer mask');
      mask = {
        top: view.getInt32(at),
        left: view.getInt32(at + 4),
        bottom: view.getInt32(at + 8),
        right: view.getInt32(at + 12),
        defaultColor: bytes[at + 16],
        flags: bytes[at + 17],
      };
      at += maskLength;
      if (at > extraEnd) fail('truncated Photoshop layer mask');
    }
    if (at + 4 > extraEnd) fail('truncated Photoshop layer blending ranges');
    const rangesLength = view.getUint32(at);
    at += 4;
    if (at + rangesLength > extraEnd) fail('truncated Photoshop layer blending ranges');
    at += rangesLength;

    if (at >= extraEnd) fail('truncated Photoshop layer name');
    const nameStart = at;
    const nameLength = bytes[at++];
    if (at + nameLength > extraEnd) fail('truncated Photoshop layer name');
    let name = ascii(bytes, at, nameLength);
    at += nameLength;
    while ((at - nameStart) % 4) at++;

    let unicodeName = null;
    let sectionType = null;
    const infoKeys = new Set();
    while (at + 12 <= extraEnd) {
      const signature = ascii(bytes, at, 4);
      const key = ascii(bytes, at + 4, 4);
      let length;
      if (signature === '8B64') {
        if (at + 16 > extraEnd) fail('truncated Photoshop layer info block');
        length = view.getUint32(at + 8) * 0x100000000 + view.getUint32(at + 12);
        at += 16;
      } else {
        length = view.getUint32(at + 8);
        at += 12;
      }
      if (at + length > extraEnd) fail('truncated Photoshop layer info block');
      infoKeys.add(key);
      if (key === 'lsct') sectionType = view.getUint32(at);
      else if (key === 'luni') {
        const chars = view.getUint32(at);
        if (4 + chars * 2 <= length) unicodeName = utf16be(bytes, at + 4, chars * 2);
      }
      at += length;
    }
    at = extraEnd;

    records.push({
      top, left, bottom, right, channels, blendKey, opacity, clipping, flags,
      mask, sectionType, infoKeys, name: unicodeName || name,
    });
  }

  const unsupportedKeys = new Set(['lfx2', 'lrFX', 'vmsk', 'vsms', 'SoCo', 'GdFl', 'PtFl']);
  const adjustmentKeys = new Set(['brit', 'blnc', 'hue2', 'curv', 'levl', 'expA', 'vibA', 'mixr', 'clrL', 'phfl', 'thrs', 'post', 'invr']);
  let totalLayerPixels = 0;
  for (const record of records) {
    for (const key of record.infoKeys) {
      if (unsupportedKeys.has(key) || adjustmentKeys.has(key)) {
        throw new Error('layered Photoshop data needs the flattened composite: ' + key);
      }
    }
    totalLayerPixels += Math.max(0, record.right - record.left) * Math.max(0, record.bottom - record.top);
  }
  // A layer tree costs a full RGBA canvas per leaf; past this budget the
  // flattened composite is the responsible import.
  if (totalLayerPixels > 64 * 1024 * 1024) {
    throw new Error('layered Photoshop data is too large; using the flattened composite');
  }

  let cursor = at;
  for (const record of records) {
    record.planes = {};
    const layerWidth = record.right - record.left;
    const layerHeight = record.bottom - record.top;
    for (const channel of record.channels) {
      if (channel.length <= 0) continue;
      if (cursor + channel.length > layerInfoEnd) fail('truncated Photoshop layer channel data');
      const maskChannel = channel.id === -2 || channel.id === -3;
      const channelWidth = maskChannel && record.mask ? record.mask.right - record.mask.left : layerWidth;
      const channelHeight = maskChannel && record.mask ? record.mask.bottom - record.mask.top : layerHeight;
      if (channelWidth > 0 && channelHeight > 0) {
        record.planes[channel.id] = decodeLayerChannel(
          bytes, view, cursor, cursor + channel.length, channelWidth, channelHeight, depth,
        );
      }
      cursor += channel.length;
    }
  }

  const root = [];
  const stack = [root];
  for (let index = records.length - 1; index >= 0; index--) {
    const record = records[index];
    const current = stack[stack.length - 1];
    if (record.sectionType === 3) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    if (record.sectionType === 1 || record.sectionType === 2) {
      const group = {
        kind: 'group',
        name: record.name && !record.name.startsWith('<') ? record.name : 'Group',
        blend: BLEND_MODES[record.blendKey] || 'source-over',
        opacity: record.opacity / 255,
        visible: !(record.flags & 0x02),
        clipped: record.clipping === 1,
        mask: recordMask(record),
        children: [],
      };
      current.unshift(group);
      stack.push(group.children);
      continue;
    }
    current.unshift({
      kind: 'layer',
      name: record.name || 'Layer',
      blend: BLEND_MODES[record.blendKey] || 'source-over',
      opacity: record.opacity / 255,
      visible: !(record.flags & 0x02),
      clipped: record.clipping === 1,
      image: recordImage(record, mode),
      mask: recordMask(record),
    });
  }
  return { width, height, depth, mode, layers: root };
}

/* Write a flattened 8-bit RGBA PSD (version 1, PackBits RLE image data).
   Input data is RGBA in the same layout as ImageData. */
function packBitsRow(row) {
  const out = [];
  let index = 0;
  while (index < row.length) {
    let run = 1;
    while (index + run < row.length && row[index + run] === row[index] && run < 128) run++;
    if (run >= 3) {
      out.push(257 - run, row[index]);
      index += run;
      continue;
    }
    let literal = 0;
    while (index + literal < row.length && literal < 128) {
      let nextRun = 1;
      while (index + literal + nextRun < row.length && row[index + literal + nextRun] === row[index + literal] && nextRun < 128) nextRun++;
      if (nextRun >= 3) break;
      literal++;
    }
    if (!literal) {
      out.push(257 - run, row[index]);
      index += run;
      continue;
    }
    out.push(literal - 1);
    for (let k = 0; k < literal; k++) out.push(row[index + k]);
    index += literal;
  }
  return Uint8Array.from(out);
}

function encodePlane(plane, width, height) {
  const counts = new Uint8Array(height * 2);
  const rows = [];
  let total = 0;
  for (let row = 0; row < height; row++) {
    const packed = packBitsRow(plane.subarray(row * width, (row + 1) * width));
    counts[row * 2] = packed.length >> 8;
    counts[row * 2 + 1] = packed.length & 0xff;
    rows.push(packed);
    total += packed.length;
  }
  const out = new Uint8Array(2 + counts.length + total);
  const view = new DataView(out.buffer);
  view.setUint16(0, 1); // RLE
  out.set(counts, 2);
  let at = 2 + counts.length;
  for (const packed of rows) { out.set(packed, at); at += packed.length; }
  return out;
}

export function encodePsd({ width, height, data }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) {
    fail('invalid or oversized Photoshop dimensions');
  }
  if (!data || data.length !== width * height * 4) fail('RGBA data does not match the canvas');
  const headerSize = 26;
  const sections = 12;
  const compression = 2;
  const planeSize = width * height;
  const rows = [];
  const counts = new Uint8Array(4 * height * 2);
  let payload = 0;
  for (let channel = 0; channel < 4; channel++) {
    const plane = new Uint8Array(planeSize);
    for (let pixel = 0; pixel < planeSize; pixel++) plane[pixel] = data[pixel * 4 + channel];
    for (let row = 0; row < height; row++) {
      const packed = packBitsRow(plane.subarray(row * width, (row + 1) * width));
      const at = (channel * height + row) * 2;
      counts[at] = packed.length >> 8;
      counts[at + 1] = packed.length & 0xff;
      rows.push(packed);
      payload += packed.length;
    }
  }
  const out = new Uint8Array(headerSize + sections + compression + counts.length + payload);
  out.set([0x38, 0x42, 0x50, 0x53], 0);
  const view = new DataView(out.buffer);
  view.setUint16(4, 1);            // version
  view.setUint16(12, 4);           // channels
  view.setUint32(14, height);
  view.setUint32(18, width);
  view.setUint16(22, 8);           // depth
  view.setUint16(24, 3);           // RGB
  let offset = headerSize + sections;
  view.setUint16(offset, 1);       // RLE compression
  offset += compression;
  out.set(counts, offset);
  offset += counts.length;
  for (const packed of rows) { out.set(packed, offset); offset += packed.length; }
  return out;
}

const BLEND_KEYS = Object.fromEntries(Object.entries(BLEND_MODES).map(([key, value]) => [value, key]));

function concatBytes(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

function asciiBytes(text) {
  const out = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index++) out[index] = text.charCodeAt(index) & 0xff;
  return out;
}

function u16Bytes(value) {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, value);
  return out;
}

function u32Bytes(value) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);
  return out;
}

function i32Bytes(value) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setInt32(0, value || 0);
  return out;
}

function psdPascal(text) {
  const value = asciiBytes(String(text || 'Layer').slice(0, 255));
  const length = 1 + value.length;
  const padded = Math.ceil(length / 4) * 4;
  const out = new Uint8Array(padded);
  out[0] = value.length;
  out.set(value, 1);
  return out;
}

function utf16beBytes(text) {
  const value = String(text || '');
  const out = new Uint8Array(value.length * 2);
  const view = new DataView(out.buffer);
  for (let index = 0; index < value.length; index++) view.setUint16(index * 2, value.charCodeAt(index));
  return out;
}

function psdBlock(key, data) {
  return concatBytes([asciiBytes('8BIM'), asciiBytes(key), u32Bytes(data.length), data]);
}

function psdHeader(width, height, channels) {
  const out = new Uint8Array(26);
  out.set([0x38, 0x42, 0x50, 0x53], 0);
  const view = new DataView(out.buffer);
  view.setUint16(4, 1);
  view.setUint16(12, channels);
  view.setUint32(14, height);
  view.setUint32(18, width);
  view.setUint16(22, 8);
  view.setUint16(24, 3);
  return out;
}

/* Write the document tree as editable raster layers. Text is rasterized and
   adjustment layers must be flattened first; everything else the PSD reader
   understands (groups, masks, clipping, blend, opacity, visibility) round-trips. */
export function encodeLayeredPsd(doc) {
  const width = doc.width;
  const height = doc.height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) {
    fail('invalid or oversized Photoshop dimensions');
  }
  if ((doc.effects || []).length) fail('flatten the document Signal Rack before exporting a layered PSD');
  const planesFor = (canvas) => {
    const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height).data;
    const planes = [new Uint8Array(width * height), new Uint8Array(width * height), new Uint8Array(width * height), new Uint8Array(width * height)];
    for (let pixel = 0; pixel < width * height; pixel++) {
      planes[0][pixel] = data[pixel * 4];
      planes[1][pixel] = data[pixel * 4 + 1];
      planes[2][pixel] = data[pixel * 4 + 2];
      planes[3][pixel] = data[pixel * 4 + 3];
    }
    return planes;
  };

  const makeRecord = ({ node = null, group = false, sectionType = null, name = 'Layer' } = {}) => {
    const channels = [];
    let mask = null;
    if (node && !group && node.ctx) {
      const planes = planesFor(node.ctx.canvas);
      channels.push({ id: 0, data: encodePlane(planes[0], width, height) });
      channels.push({ id: 1, data: encodePlane(planes[1], width, height) });
      channels.push({ id: 2, data: encodePlane(planes[2], width, height) });
      channels.push({ id: -1, data: encodePlane(planes[3], width, height) });
    }
    if (node?.mask) {
      const planes = planesFor(node.mask);
      channels.push({ id: -2, data: encodePlane(planes[3], width, height) });
      mask = { flags: node.maskEnabled === false ? 2 : 0 };
    }
    const channelTable = new Uint8Array(2 + channels.length * 6);
    const table = new DataView(channelTable.buffer);
    table.setUint16(0, channels.length);
    channels.forEach((channel, index) => {
      table.setInt16(2 + index * 6, channel.id);
      table.setUint32(4 + index * 6, channel.data.length);
    });
    const maskBlock = mask
      ? concatBytes([u32Bytes(18), i32Bytes(0), i32Bytes(0), i32Bytes(height), i32Bytes(width), Uint8Array.of(0, mask.flags)])
      : u32Bytes(0);
    const extraParts = [maskBlock, u32Bytes(0), psdPascal(name)];
    if (sectionType != null) extraParts.push(psdBlock('lsct', u32Bytes(sectionType)));
    extraParts.push(psdBlock('luni', concatBytes([u32Bytes(String(name).length), utf16beBytes(name)])));
    const extra = concatBytes(extraParts);
    const blendKey = group
      ? (node?.blend === 'pass-through' ? 'pass' : BLEND_KEYS[node?.blend] || 'norm')
      : (BLEND_KEYS[node?.blend] || 'norm');
    const opacity = Math.round(Math.max(0, Math.min(1, node?.opacity ?? 1)) * 255);
    const clipping = node?.clipped ? 1 : 0;
    const flags = node?.visible === false ? 0x02 : 0;
    const record = concatBytes([
      i32Bytes(0), i32Bytes(0), i32Bytes(group || !node ? 0 : height), i32Bytes(group || !node ? 0 : width),
      channelTable, asciiBytes('8BIM'), asciiBytes(blendKey),
      Uint8Array.of(opacity, clipping, flags, 0), u32Bytes(extra.length), extra,
    ]);
    return { record, channels: channels.map((channel) => channel.data) };
  };

  const records = [];
  let leaves = 0;
  const collect = (nodes) => {
    for (const node of nodes) {
      if (node.type === 'group') {
        records.push(makeRecord({ name: node.name, sectionType: 3 }));
        collect(node.children || []);
        records.push(makeRecord({ node, group: true, sectionType: 1, name: node.name }));
      } else if (node.type === 'adjust') {
        fail('flatten adjustment layers before exporting a layered PSD');
      } else {
        if ((node.effects || []).length) fail('flatten layer Signal Rack effects before exporting a layered PSD');
        records.push(makeRecord({ node, name: node.name || 'Layer' }));
        leaves++;
      }
    }
  };
  collect(doc.layers || []);
  if (!leaves) fail('nothing exportable in the layer tree');
  if (records.length > 256) fail('too many layers for a Photoshop file');

  const layerInfo = concatBytes([
    u16Bytes(records.length),
    ...records.map((entry) => entry.record),
    ...records.flatMap((entry) => entry.channels),
  ]);
  const layerMaskSection = concatBytes([u32Bytes(layerInfo.length), layerInfo, u32Bytes(0)]);
  const composite = planesFor(doc.flattenedCanvas());
  const imageData = concatBytes([u16Bytes(0), ...composite]);
  return concatBytes([
    psdHeader(width, height, 4),
    u32Bytes(0), // color mode data
    u32Bytes(0), // image resources
    u32Bytes(layerMaskSection.length),
    layerMaskSection,
    imageData,
  ]);
}
