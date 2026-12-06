/* Tiny classic-TIFF builder for parser tests. Not a general encoder: it writes
   the tags DEADPIXEL reads and the compressions the parser supports. */

import { deflateSync } from 'node:zlib';

const TYPE = { BYTE: 1, ASCII: 2, SHORT: 3, LONG: 4, RATIONAL: 5 };
const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8 };

function packBits(input) {
  const out = [];
  for (let i = 0; i < input.length;) {
    let run = 1;
    while (i + run < input.length && input[i + run] === input[i] && run < 128) run++;
    if (run > 1) {
      out.push(257 - run, input[i]);
      i += run;
      continue;
    }
    let literal = 0;
    while (i + literal < input.length && literal < 128) {
      const nextRun = i + literal + 1 < input.length && input[i + literal + 1] === input[i + literal];
      if (nextRun) break;
      literal++;
    }
    if (!literal) literal = 1;
    out.push(literal - 1, ...input.subarray(i, i + literal));
    i += literal;
  }
  return Uint8Array.from(out);
}

function lzw(input) {
  let dictionary = new Map();
  let nextCode = 258;
  let codeSize = 9;
  const codes = [];
  const emit = (code) => codes.push({ code, size: codeSize });
  const reset = () => {
    dictionary = new Map();
    for (let i = 0; i < 256; i++) dictionary.set(String.fromCharCode(i), i);
    nextCode = 258;
    codeSize = 9;
  };
  reset();
  emit(256);
  if (input.length) {
    let current = String.fromCharCode(input[0]);
    for (let i = 1; i < input.length; i++) {
      const char = String.fromCharCode(input[i]);
      const joined = current + char;
      if (dictionary.has(joined)) {
        current = joined;
        continue;
      }
      emit(dictionary.get(current));
      if (nextCode < 4096) {
        dictionary.set(joined, nextCode++);
        if (nextCode === (1 << codeSize) && codeSize < 12) codeSize++;
      } else {
        emit(256);
        reset();
      }
      current = char;
    }
    emit(dictionary.get(current));
  }
  emit(257);
  const out = [];
  let bits = 0;
  let count = 0;
  for (const { code, size } of codes) {
    for (let bit = size - 1; bit >= 0; bit--) {
      bits = (bits << 1) | ((code >> bit) & 1);
      if (++count === 8) { out.push(bits); bits = 0; count = 0; }
    }
  }
  if (count) out.push(bits << (8 - count));
  return Uint8Array.from(out);
}

function compress(data, compression) {
  if (compression === 1) return data;
  if (compression === 32773) return packBits(data);
  if (compression === 5) return lzw(data);
  if (compression === 8 || compression === 32946) return deflateSync(Buffer.from(data));
  return data; // unsupported tags are left raw so the parser can reject them
}

function sampleBytes(value, depth, little) {
  if (depth === 8) return [value & 0xff];
  const v = value & 0xffff;
  return little ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff];
}

export function makeTiff({
  width, height, planes, depth = 8, little = true, compression = 1,
  photometric = planes.length >= 3 ? 2 : 1, rowsPerStrip = height,
  planar = 1, extraSamples = null, orientation = 1, colorMap = null,
  widthTagType = TYPE.LONG, tileWidth = 0, tileHeight = 0,
}) {
  const samples = planes.length;
  const bytesPerSample = depth / 8;
  const stripsPerPlane = Math.ceil(height / rowsPerStrip);
  const strips = [];
  const tiled = tileWidth > 0 && tileHeight > 0;
  if (tiled) {
    const across = Math.ceil(width / tileWidth);
    const down = Math.ceil(height / tileHeight);
    const planeCount = planar === 2 ? samples : 1;
    for (let plane = 0; plane < planeCount; plane++) {
      for (let tileY = 0; tileY < down; tileY++) {
        for (let tileX = 0; tileX < across; tileX++) {
          const raw = [];
          for (let row = 0; row < tileHeight; row++) {
            const y = tileY * tileHeight + row;
            for (let x = 0; x < tileWidth; x++) {
              const targetX = tileX * tileWidth + x;
              const inside = y < height && targetX < width;
              if (planar === 2) {
                raw.push(...sampleBytes(inside ? planes[plane][y * width + targetX] : 0, depth, little));
              } else {
                for (let sample = 0; sample < samples; sample++) {
                  raw.push(...sampleBytes(inside ? planes[sample][y * width + targetX] : 0, depth, little));
                }
              }
            }
          }
          strips.push(compress(Uint8Array.from(raw), compression));
        }
      }
    }
  } else if (planar === 2) {
    for (let sample = 0; sample < samples; sample++) {
      for (let strip = 0; strip < stripsPerPlane; strip++) {
        const y0 = strip * rowsPerStrip;
        const rows = Math.min(rowsPerStrip, height - y0);
        const raw = [];
        for (let row = 0; row < rows; row++) {
          for (let x = 0; x < width; x++) {
            raw.push(...sampleBytes(planes[sample][(y0 + row) * width + x], depth, little));
          }
        }
        strips.push(compress(Uint8Array.from(raw), compression));
      }
    }
  } else {
    for (let strip = 0; strip < stripsPerPlane; strip++) {
      const y0 = strip * rowsPerStrip;
      const rows = Math.min(rowsPerStrip, height - y0);
      const raw = [];
      for (let row = 0; row < rows; row++) {
        for (let x = 0; x < width; x++) {
          for (let sample = 0; sample < samples; sample++) {
            raw.push(...sampleBytes(planes[sample][(y0 + row) * width + x], depth, little));
          }
        }
      }
      strips.push(compress(Uint8Array.from(raw), compression));
    }
  }

  const tags = [];
  const add = (tag, type, values) => tags.push({ tag, type, values });
  add(256, widthTagType, [width]);
  add(257, TYPE.LONG, [height]);
  add(258, TYPE.SHORT, Array(samples).fill(depth));
  add(259, TYPE.SHORT, [compression]);
  add(262, TYPE.SHORT, [photometric]);
  if (tiled) {
    add(322, TYPE.LONG, [tileWidth]);
    add(323, TYPE.LONG, [tileHeight]);
    add(324, TYPE.LONG, new Array(strips.length).fill(0)); // patched below
    add(325, TYPE.LONG, strips.map((strip) => strip.length));
  } else {
    add(273, TYPE.LONG, new Array(strips.length).fill(0)); // patched below
  }
  add(274, TYPE.SHORT, [orientation]);
  add(277, TYPE.SHORT, [samples]);
  if (!tiled) {
    add(278, TYPE.LONG, [rowsPerStrip]);
    add(279, TYPE.LONG, strips.map((strip) => strip.length));
  }
  add(284, TYPE.SHORT, [planar]);
  if (extraSamples) add(338, TYPE.SHORT, extraSamples);
  if (colorMap) add(320, TYPE.SHORT, colorMap);
  add(339, TYPE.SHORT, Array(samples).fill(1));
  tags.sort((a, b) => a.tag - b.tag);

  const ifdSize = 2 + tags.length * 12 + 4;
  let extraOffset = 8 + ifdSize;
  const extras = [];
  const layout = new Map();
  for (const entry of tags) {
    const bytes = entry.values.length * SIZE[entry.type];
    if (bytes > 4) {
      if (extraOffset & 1) { extras.push(0); extraOffset++; }
      layout.set(entry.tag, extraOffset);
      entry.offset = extraOffset;
      extraOffset += bytes;
    }
  }
  const dataStart = (extraOffset + 3) & ~3;
  let cursor = dataStart;
  const offsets = strips.map((strip) => { const at = cursor; cursor += strip.length; return at; });
  const offsetTag = tags.find((entry) => entry.tag === (tiled ? 324 : 273));
  offsetTag.values = offsets;

  const total = cursor;
  const out = Buffer.alloc(total);
  out.write(little ? 'II' : 'MM', 0, 'ascii');
  const u16 = (value, at) => little ? out.writeUInt16LE(value, at) : out.writeUInt16BE(value, at);
  const u32 = (value, at) => little ? out.writeUInt32LE(value, at) : out.writeUInt32BE(value, at);
  u16(42, 2);
  u32(8, 4);
  u16(tags.length, 8);
  let entryAt = 10;
  for (const entry of tags) {
    u16(entry.tag, entryAt);
    u16(entry.type, entryAt + 2);
    u32(entry.values.length, entryAt + 4);
    const bytes = entry.values.length * SIZE[entry.type];
    if (bytes <= 4) {
      if (entry.type === TYPE.SHORT) {
        entry.values.forEach((value, index) => u16(value, entryAt + 8 + index * 2));
      } else {
        entry.values.forEach((value, index) => u32(value, entryAt + 8 + index * 4));
      }
    } else {
      u32(entry.offset, entryAt + 8);
    }
    entryAt += 12;
  }
  u32(0, entryAt);
  for (const entry of tags) {
    if (entry.offset == null) continue;
    const at = entry.offset;
    if (entry.type === TYPE.SHORT) entry.values.forEach((value, index) => u16(value, at + index * 2));
    else entry.values.forEach((value, index) => u32(value, at + index * 4));
  }
  let at = dataStart;
  for (const strip of strips) { Buffer.from(strip).copy(out, at); at += strip.length; }
  return out;
}
