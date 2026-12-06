/* DEADPIXEL TIFF import — the common baseline variants only.
 *
 * Supports classic little/big-endian TIFF, 8/16-bit unsigned samples,
 * chunky or planar strips and tiles, RGB, grayscale, palette, and CMYK
 * photometrics, uncompressed, LZW, DEFLATE (through the vendored fflate), and
 * PackBits compression. Lab, floating-point samples, and BigTIFF are rejected
 * with an explicit message instead of partially decoding.
 */

import { encodeLzw } from './lzw.js';

const MAX_DIMENSION = 32768;
const MAX_PIXELS = 128 * 1024 * 1024;
const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

function fail(message) { throw new Error(message); }

export function isTiff(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 8) return false;
  const little = bytes[0] === 0x49 && bytes[1] === 0x49;
  const big = bytes[0] === 0x4d && bytes[1] === 0x4d;
  if (!little && !big) return false;
  const version = little ? bytes[2] | bytes[3] << 8 : bytes[2] << 8 | bytes[3];
  return version === 42;
}

function decodePackBits(input) {
  const out = [];
  for (let i = 0; i < input.length;) {
    const n = input[i++];
    if (n <= 127) {
      for (let k = 0; k <= n && i < input.length; k++) out.push(input[i++]);
    } else if (n >= 129) {
      const value = input[i++];
      for (let k = 0; k < 257 - n; k++) out.push(value);
    }
    // 128 is a no-op.
  }
  return Uint8Array.from(out);
}

function decodeLzw(input) {
  const out = [];
  let dictionary = [];
  let codeSize = 9;
  let nextCode = 258;
  let previous = null;
  const reset = () => {
    dictionary = [];
    for (let i = 0; i < 256; i++) dictionary[i] = [i];
    codeSize = 9;
    nextCode = 258;
    previous = null;
  };
  reset();
  let bit = 0;
  const readCode = () => {
    let code = 0;
    for (let i = 0; i < codeSize; i++) {
      const byte = input[bit >> 3];
      if (byte === undefined) return -1;
      code = (code << 1) | ((byte >> (7 - (bit & 7))) & 1);
      bit++;
    }
    return code;
  };
  for (;;) {
    const code = readCode();
    if (code < 0) fail('truncated TIFF LZW data');
    if (code === 256) { reset(); continue; }
    if (code === 257) break;
    let entry;
    if (code < nextCode && dictionary[code]) entry = dictionary[code];
    else if (code === nextCode && previous) entry = [...previous, previous[0]];
    else fail('invalid TIFF LZW code');
    for (const value of entry) out.push(value);
    if (previous) {
      dictionary[nextCode++] = [...previous, entry[0]];
      // TIFF LZW uses early change: the decoder is one dictionary entry behind
      // the encoder when it reads the next code.
      if (nextCode === (1 << codeSize) - 1 && codeSize < 12) codeSize++;
    }
    previous = entry;
  }
  return Uint8Array.from(out);
}

function inflate(bytes) {
  if (typeof fflate !== 'undefined') {
    if (typeof fflate.unzlibSync === 'function') return fflate.unzlibSync(bytes);
    if (typeof fflate.inflateSync === 'function') return fflate.inflateSync(bytes);
  }
  fail('deflate-compressed TIFF data needs the fflate runtime');
}

function orient(data, width, height, orientation) {
  if (orientation === 1) return { data, width, height };
  if (![3, 6, 8].includes(orientation)) fail(`TIFF orientation ${orientation} is not supported`);
  const swap = orientation === 6 || orientation === 8;
  const outWidth = swap ? height : width;
  const outHeight = swap ? width : height;
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let tx, ty;
      if (orientation === 3) { tx = width - 1 - x; ty = height - 1 - y; }
      else if (orientation === 6) { tx = height - 1 - y; ty = x; }
      else { tx = y; ty = width - 1 - x; }
      const from = (y * width + x) * 4;
      const to = (ty * outWidth + tx) * 4;
      out[to] = data[from];
      out[to + 1] = data[from + 1];
      out[to + 2] = data[from + 2];
      out[to + 3] = data[from + 3];
    }
  }
  return { data: out, width: outWidth, height: outHeight };
}

export function parseTiff(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 8) fail('truncated TIFF header');
  const little = bytes[0] === 0x49 && bytes[1] === 0x49;
  const big = bytes[0] === 0x4d && bytes[1] === 0x4d;
  if (!little && !big) fail('not a TIFF file');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset) => view.getUint16(offset, little);
  const u32 = (offset) => view.getUint32(offset, little);
  if (u16(2) === 43) fail('BigTIFF files are not supported');
  if (u16(2) !== 42) fail('not a classic TIFF file');

  const ifd = u32(4);
  if (ifd + 2 > bytes.length) fail('invalid TIFF directory offset');
  const count = u16(ifd);
  if (ifd + 2 + count * 12 > bytes.length) fail('truncated TIFF directory');

  const fields = new Map();
  for (let index = 0; index < count; index++) {
    const entry = ifd + 2 + index * 12;
    const tag = u16(entry);
    const type = u16(entry + 2);
    const quantity = u32(entry + 4);
    const bytesPerValue = TYPE_SIZE[type];
    if (!bytesPerValue) fail(`unsupported TIFF field type ${type}`);
    if (quantity > MAX_PIXELS) fail('invalid TIFF field count');
    const size = quantity * bytesPerValue;
    const start = size <= 4 ? entry + 8 : u32(entry + 8);
    if (start < 0 || start + size > bytes.length) fail('truncated TIFF field');
    fields.set(tag, { type, quantity, start });
  }

  const values = (tag) => {
    const field = fields.get(tag);
    if (!field) return null;
    const out = [];
    for (let index = 0; index < field.quantity; index++) {
      const offset = field.start + index * TYPE_SIZE[field.type];
      switch (field.type) {
        case 1: case 7: out.push(bytes[offset]); break;
        case 3: out.push(u16(offset)); break;
        case 4: out.push(u32(offset)); break;
        case 6: out.push((bytes[offset] << 24) >> 24); break;
        case 8: out.push(little ? ((bytes[offset] | bytes[offset + 1] << 8) << 16) >> 16
          : ((bytes[offset] << 8 | bytes[offset + 1]) << 16) >> 16); break;
        case 9: out.push(u32(offset) | 0); break;
        case 5: out.push(u32(offset) / (u32(offset + 4) || 1)); break;
        case 10: out.push((u32(offset) | 0) / ((u32(offset + 4) | 0) || 1)); break;
        case 11: out.push(view.getFloat32(offset, little)); break;
        case 12: out.push(view.getFloat64(offset, little)); break;
        default: out.push(bytes[offset]); break;
      }
    }
    return out;
  };
  const one = (tag, fallback = null) => {
    const list = values(tag);
    return list == null ? fallback : list[0];
  };

  const width = one(256);
  const height = one(257);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) {
    fail('invalid or oversized TIFF dimensions');
  }

  const compression = one(259, 1);
  if (![1, 5, 8, 32946, 32773].includes(compression)) {
    fail(`TIFF compression ${compression} is not supported`);
  }
  const photometric = one(262, 2);
  const samples = one(277, photometric === 2 ? 3 : 1);
  const planar = one(284, 1);
  const orientation = one(274, 1);
  const rowsPerStrip = one(278, height);
  const bits = values(258) || [8];
  const sampleFormat = values(339) || [1];
  if (bits.some((value) => value !== bits[0])) fail('mixed TIFF sample depths are not supported');
  if (![8, 16].includes(bits[0])) fail('only 8- and 16-bit TIFF samples are supported');
  if (sampleFormat.some((value) => value !== 1)) fail('only unsigned integer TIFF samples are supported');

  let colorSamples;
  let palette = false;
  let whiteIsZero = false;
  let cmyk = false;
  if (photometric === 2) {
    colorSamples = 3;
    if (samples < 3) fail('RGB TIFF has too few samples');
  } else if (photometric === 0 || photometric === 1) {
    colorSamples = 1;
    whiteIsZero = photometric === 0;
    if (samples < 1) fail('grayscale TIFF has no samples');
  } else if (photometric === 3) {
    colorSamples = 1;
    palette = true;
    if (bits[0] !== 8) fail('palette TIFF files must be 8-bit');
  } else if (photometric === 5) {
    colorSamples = 4;
    cmyk = true;
    if (samples < 4) fail('CMYK TIFF has too few samples');
  } else {
    fail(`TIFF photometric ${photometric} is not supported`);
  }
  const hasAlpha = samples > colorSamples;
  const extraSamples = values(338) || [];
  const associatedAlpha = hasAlpha && extraSamples[0] === 1;

  const tiled = fields.has(324) || fields.has(325);
  const offsets = tiled ? values(324) : values(273);
  const byteCounts = tiled ? values(325) : values(279);
  if (!offsets || !byteCounts) {
    fail(tiled ? 'TIFF is missing tile offsets or byte counts' : 'TIFF is missing strip offsets or byte counts');
  }
  if (planar !== 1 && planar !== 2) fail(`TIFF planar configuration ${planar} is not supported`);
  let blockCount, tileWidth = 0, tileHeight = 0, tilesAcross = 0;
  if (tiled) {
    tileWidth = one(322);
    tileHeight = one(323);
    if (!Number.isInteger(tileWidth) || !Number.isInteger(tileHeight) || tileWidth < 1 || tileHeight < 1) {
      fail('invalid TIFF tile dimensions');
    }
    tilesAcross = Math.ceil(width / tileWidth);
    blockCount = tilesAcross * Math.ceil(height / tileHeight);
  } else {
    blockCount = Math.ceil(height / rowsPerStrip);
  }
  const totalBlocks = planar === 2 ? blockCount * samples : blockCount;
  if (offsets.length < totalBlocks || byteCounts.length < totalBlocks) {
    fail(tiled ? 'truncated TIFF tile table' : 'truncated TIFF strip table');
  }

  const bytesPerSample = bits[0] / 8;
  const planes = Array.from({ length: samples }, () => new Uint8Array(width * height));
  const decodeBlock = (index, expected) => {
    const start = offsets[index];
    const length = byteCounts[index];
    if (start + length > bytes.length) fail('truncated TIFF block');
    const raw = bytes.subarray(start, start + length);
    let decoded;
    if (compression === 1) decoded = raw;
    else if (compression === 5) decoded = decodeLzw(raw);
    else if (compression === 8 || compression === 32946) decoded = inflate(raw);
    else decoded = decodePackBits(raw);
    if (decoded.length < expected) fail('truncated TIFF block data');
    return decoded;
  };
  const sampleAt = (decoded, offset) => bytesPerSample === 2
    ? (little ? decoded[offset + 1] : decoded[offset])
    : decoded[offset];

  if (planar === 2) {
    for (let sample = 0; sample < samples; sample++) {
      for (let block = 0; block < blockCount; block++) {
        const rowBytes = (tiled ? tileWidth : width) * bytesPerSample;
        const blockRows = tiled ? tileHeight : Math.min(rowsPerStrip, height - block * rowsPerStrip);
        const expected = rowBytes * blockRows;
        const decoded = decodeBlock(sample * blockCount + block, expected);
        const y0 = tiled ? Math.floor(block / tilesAcross) * tileHeight : block * rowsPerStrip;
        const x0 = tiled ? (block % tilesAcross) * tileWidth : 0;
        for (let row = 0; row < blockRows; row++) {
          const y = y0 + row;
          if (y >= height) break;
          for (let x = 0; x < rowBytes / bytesPerSample; x++) {
            const targetX = x0 + x;
            if (targetX >= width) break;
            planes[sample][y * width + targetX] = sampleAt(decoded, row * rowBytes + x * bytesPerSample);
          }
        }
      }
    }
  } else {
    const blockWidth = tiled ? tileWidth : width;
    const rowBytes = blockWidth * samples * bytesPerSample;
    for (let block = 0; block < blockCount; block++) {
      const blockRows = tiled ? tileHeight : Math.min(rowsPerStrip, height - block * rowsPerStrip);
      const decoded = decodeBlock(block, rowBytes * blockRows);
      const y0 = tiled ? Math.floor(block / tilesAcross) * tileHeight : block * rowsPerStrip;
      const x0 = tiled ? (block % tilesAcross) * tileWidth : 0;
      for (let row = 0; row < blockRows; row++) {
        const y = y0 + row;
        if (y >= height) break;
        for (let x = 0; x < blockWidth; x++) {
          const targetX = x0 + x;
          if (targetX >= width) break;
          for (let sample = 0; sample < samples; sample++) {
            const at = row * rowBytes + (x * samples + sample) * bytesPerSample;
            planes[sample][y * width + targetX] = sampleAt(decoded, at);
          }
        }
      }
    }
  }

  let colorMap = null;
  if (palette) {
    colorMap = values(320);
    const entries = 1 << bits[0];
    if (!colorMap || colorMap.length < entries * 3) fail('palette TIFF is missing its color map');
  }

  const data = new Uint8ClampedArray(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel++) {
    let r, g, b;
    if (palette) {
      const index = planes[0][pixel];
      const entries = colorMap.length / 3;
      r = colorMap[index] >> 8;
      g = colorMap[entries + index] >> 8;
      b = colorMap[entries * 2 + index] >> 8;
    } else if (colorSamples === 1) {
      r = g = b = planes[0][pixel];
      if (whiteIsZero) r = g = b = 255 - r;
    } else if (cmyk) {
      const c = planes[0][pixel], m = planes[1][pixel], y = planes[2][pixel], k = planes[3][pixel];
      r = 255 * (1 - c / 255) * (1 - k / 255);
      g = 255 * (1 - m / 255) * (1 - k / 255);
      b = 255 * (1 - y / 255) * (1 - k / 255);
    } else {
      r = planes[0][pixel];
      g = planes[1][pixel];
      b = planes[2][pixel];
    }
    let a = hasAlpha ? planes[colorSamples][pixel] : 255;
    if (associatedAlpha && a > 0) {
      r = Math.min(255, Math.round(r * 255 / a));
      g = Math.min(255, Math.round(g * 255 / a));
      b = Math.min(255, Math.round(b * 255 / a));
    }
    const at = pixel * 4;
    data[at] = r;
    data[at + 1] = g;
    data[at + 2] = b;
    data[at + 3] = a;
  }

  const oriented = orient(data, width, height, orientation);
  return {
    width: oriented.width,
    height: oriented.height,
    channels: colorSamples + (hasAlpha ? 1 : 0),
    depth: bits[0],
    mode: palette ? 'palette' : cmyk ? 'cmyk' : photometric === 2 ? 'rgb' : 'gray',
    data: oriented.data,
  };
}

/* Write an 8-bit RGBA TIFF in one little-endian LZW strip. The
   flattened composite is the only thing DEADPIXEL bakes, so this stays a
   faithful raster export rather than pretending to preserve the layer tree. */
export function encodeTiff({ width, height, data }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) {
    fail('invalid or oversized TIFF dimensions');
  }
  if (!ArrayBuffer.isView(data) || data.length !== width * height * 4) {
    fail('RGBA data does not match the TIFF canvas');
  }
  const compressed = encodeLzw(data);
  const tags = [
    { tag: 256, type: 4, values: [width] },
    { tag: 257, type: 4, values: [height] },
    { tag: 258, type: 3, values: [8, 8, 8, 8] },
    { tag: 259, type: 3, values: [5] }, // LZW
    { tag: 262, type: 3, values: [2] },
    { tag: 273, type: 4, values: [0] }, // patched with the strip offset
    { tag: 277, type: 3, values: [4] },
    { tag: 278, type: 4, values: [height] },
    { tag: 279, type: 4, values: [compressed.length] },
    { tag: 284, type: 3, values: [1] },
    { tag: 338, type: 3, values: [2] }, // unassociated alpha
  ];
  const ifdSize = 2 + tags.length * 12 + 4;
  const bitsOffset = 8 + ifdSize;
  const stripOffset = bitsOffset + 8;
  tags.find((entry) => entry.tag === 273).values = [stripOffset];

  const out = new Uint8Array(stripOffset + compressed.length);
  const view = new DataView(out.buffer);
  out[0] = 0x49; out[1] = 0x49; // II
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, tags.length, true);
  let at = 10;
  for (const entry of tags) {
    view.setUint16(at, entry.tag, true);
    view.setUint16(at + 2, entry.type, true);
    view.setUint32(at + 4, entry.values.length, true);
    if (entry.tag === 258) view.setUint32(at + 8, bitsOffset, true);
    else if (entry.type === 3) entry.values.forEach((value, index) => view.setUint16(at + 8 + index * 2, value, true));
    else entry.values.forEach((value, index) => view.setUint32(at + 8 + index * 4, value, true));
    at += 12;
  }
  view.setUint32(at, 0, true); // no next IFD
  [8, 8, 8, 8].forEach((value, index) => view.setUint16(bitsOffset + index * 2, value, true));
  out.set(compressed, stripOffset);
  return out;
}
