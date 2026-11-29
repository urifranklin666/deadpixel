/* DEADPIXEL PSD import — flattened composite only.
   Supports 8/16-bit RGB and grayscale, raw or PackBits RLE, PSD version 1.
   Layer trees, CMYK, indexed, Lab, ZIP-compressed image data, and PSB are
   rejected with an explicit message. */

const MAX_DIMENSION = 32768;
const MAX_PIXELS = 128 * 1024 * 1024;

export function isPsd(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  return bytes.length >= 26 &&
    bytes[0] === 0x38 && bytes[1] === 0x42 && bytes[2] === 0x50 && bytes[3] === 0x53;
}

function fail(message) { throw new Error(message); }

export function parsePsd(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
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

  const samples = mode === 3 ? (channels >= 4 ? 4 : 3) : (channels >= 2 ? 2 : 1);
  if (mode === 3 && channels < 3) fail('RGB Photoshop file has too few channels');
  if (mode === 1 && channels < 1) fail('grayscale Photoshop file has no channel');

  let offset = 26;
  const skipSection = () => {
    if (offset + 4 > bytes.length) fail('truncated Photoshop section');
    const length = view.getUint32(offset);
    offset += 4;
    if (length > bytes.length - offset) fail('truncated Photoshop section');
    offset += length;
  };
  skipSection(); // color mode data
  skipSection(); // image resources
  skipSection(); // layer and mask info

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

/* Write a flattened 8-bit RGBA PSD (version 1, raw image data).
   Input data is RGBA in the same layout as ImageData. */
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
  const out = new Uint8Array(headerSize + sections + compression + planeSize * 4);
  out.set([0x38, 0x42, 0x50, 0x53], 0);
  const view = new DataView(out.buffer);
  view.setUint16(4, 1);            // version
  view.setUint16(12, 4);           // channels
  view.setUint32(14, height);
  view.setUint32(18, width);
  view.setUint16(22, 8);           // depth
  view.setUint16(24, 3);           // RGB
  let offset = headerSize + sections;
  view.setUint16(offset, 0);       // raw compression
  offset += compression;
  for (let channel = 0; channel < 4; channel++) {
    for (let pixel = 0; pixel < planeSize; pixel++) {
      out[offset + pixel] = data[pixel * 4 + channel];
    }
    offset += planeSize;
  }
  return out;
}
