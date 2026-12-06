import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePsd, parsePsdLayers, isPsd, encodePsd } from '../site/js/psd.js';
import { makeRawPsd, makeRlePsd, makeLayeredPsd } from './fixtures/psd.mjs';

const rgba = () => ({
  width: 2,
  height: 2,
  channels: 4,
  planes: [
    Uint8Array.of(255, 0, 0, 10),
    Uint8Array.of(0, 255, 0, 20),
    Uint8Array.of(0, 0, 255, 30),
    Uint8Array.of(255, 128, 0, 255),
  ],
});

test('raw RGBA PSD composites in pixel order', () => {
  const input = rgba();
  const parsed = parsePsd(makeRawPsd(input));
  assert.equal(parsed.width, 2);
  assert.equal(parsed.height, 2);
  assert.equal(parsed.channels, 4);
  assert.deepEqual([...parsed.data.slice(0, 4)], [255, 0, 0, 255]);
  assert.deepEqual([...parsed.data.slice(4, 8)], [0, 255, 0, 128]);
  assert.deepEqual([...parsed.data.slice(8, 12)], [0, 0, 255, 0]);
  assert.deepEqual([...parsed.data.slice(12, 16)], [10, 20, 30, 255]);
});

test('RLE PSD matches the raw result', () => {
  const input = rgba();
  const raw = parsePsd(makeRawPsd(input));
  const rle = parsePsd(makeRlePsd(input));
  assert.deepEqual(rle.data, raw.data);
});

test('grayscale PSD expands to RGB and respects alpha', () => {
  const parsed = parsePsd(makeRawPsd({
    width: 2, height: 2, channels: 2, mode: 1,
    planes: [Uint8Array.of(0, 128, 255, 64), Uint8Array.of(255, 255, 128, 0)],
  }));
  assert.deepEqual([...parsed.data.slice(0, 4)], [0, 0, 0, 255]);
  assert.deepEqual([...parsed.data.slice(4, 8)], [128, 128, 128, 255]);
  assert.deepEqual([...parsed.data.slice(8, 12)], [255, 255, 255, 128]);
  assert.deepEqual([...parsed.data.slice(12, 16)], [64, 64, 64, 0]);
});

test('16-bit raw PSD uses the high byte', () => {
  const parsed = parsePsd(makeRawPsd({
    width: 1, height: 1, channels: 3, depth: 16,
    planes: [
      Uint8Array.of(0xab, 0xcd),
      Uint8Array.of(0x12, 0x34),
      Uint8Array.of(0xff, 0x00),
    ],
  }));
  assert.equal(parsed.depth, 16);
  assert.deepEqual([...parsed.data], [0xab, 0x12, 0xff, 255]);
});

test('unsupported or malformed PSD files fail loudly', () => {
  const base = rgba();
  assert.equal(isPsd(makeRawPsd(base)), true);
  assert.equal(isPsd(Buffer.from('not a psd')), false);
  assert.throws(() => parsePsd(Buffer.from('not a psd')), /not a Photoshop file/);
  assert.throws(() => parsePsd(makeRawPsd({ ...base, version: 2 })), /PSB/);
  assert.throws(() => parsePsd(makeRawPsd({ ...base, mode: 4 })), /RGB and grayscale/);
  assert.throws(() => parsePsd(makeRawPsd({ ...base, depth: 32 })), /8- and 16-bit/);
  const truncated = makeRawPsd(base).subarray(0, 40);
  assert.throws(() => parsePsd(truncated), /truncated|invalid/);
});

test('encoded PSD uses RLE and shrinks flat rows', () => {
  const width = 64, height = 64;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel++) {
    data[pixel * 4] = 255;
    data[pixel * 4 + 3] = 255;
  }
  const bytes = encodePsd({ width, height, data });
  const raw = 26 + 12 + 2 + width * height * 4;
  assert.ok(bytes.length < raw / 4, `${bytes.length} should be much smaller than ${raw}`);
  assert.deepEqual([...parsePsd(bytes).data.slice(0, 4)], [255, 0, 0, 255]);
});

test('encoded PSD round-trips through the parser', () => {
  const width = 3, height = 2;
  const data = new Uint8ClampedArray([
    255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0,
    10, 20, 30, 255, 40, 50, 60, 64, 70, 80, 90, 255,
  ]);
  const parsed = parsePsd(encodePsd({ width, height, data }));
  assert.equal(parsed.width, width);
  assert.equal(parsed.height, height);
  assert.equal(parsed.depth, 8);
  assert.equal(parsed.mode, 3);
  assert.deepEqual([...parsed.data], [...data]);
});

const colorChannel = (length, r, g, b, a = 255) => ({
  0: Uint8Array.from({ length }, () => r),
  1: Uint8Array.from({ length }, () => g),
  2: Uint8Array.from({ length }, () => b),
  '-1': Uint8Array.from({ length }, () => a),
});

test('layered PSD reads names, bounds, opacity, blend, and channel offsets', () => {
  const layered = parsePsdLayers(makeLayeredPsd({
    width: 4, height: 4,
    layers: [
      { name: 'RED', channels: colorChannel(16, 255, 0, 0) },
      {
        name: 'BLUE', left: 1, top: 1, right: 3, bottom: 3, opacity: 128, blend: 'mul ', clipping: 1,
        channels: colorChannel(4, 0, 0, 255),
      },
    ],
  }));
  assert.equal(layered.layers.length, 2);
  assert.deepEqual(layered.layers.map((node) => node.name), ['RED', 'BLUE']);
  const blue = layered.layers[1];
  assert.equal(blue.blend, 'multiply');
  assert.equal(blue.clipped, true);
  assert.equal(blue.visible, true);
  assert.ok(Math.abs(blue.opacity - 128 / 255) < 1e-9);
  assert.deepEqual([blue.image.left, blue.image.top, blue.image.width, blue.image.height], [1, 1, 2, 2]);
  assert.deepEqual([...blue.image.data.slice(0, 4)], [0, 0, 255, 255]);
});

test('hidden layers and masks preserve their flags', () => {
  const layered = parsePsdLayers(makeLayeredPsd({
    width: 2, height: 2,
    layers: [{
      name: 'MASKED', flags: 2,
      channels: colorChannel(4, 10, 20, 30),
      mask: { top: 0, left: 0, bottom: 2, right: 2, flags: 0, data: Uint8Array.of(0, 64, 128, 255) },
    }],
  }));
  const node = layered.layers[0];
  assert.equal(node.visible, false);
  assert.equal(node.mask.enabled, true);
  assert.deepEqual([...node.mask.data], [0, 64, 128, 255]);

  const disabled = parsePsdLayers(makeLayeredPsd({
    width: 2, height: 2,
    layers: [{
      name: 'MASKED', channels: colorChannel(4, 10, 20, 30),
      mask: { top: 0, left: 0, bottom: 2, right: 2, flags: 2, data: Uint8Array.of(0, 0, 0, 0) },
    }],
  }));
  assert.equal(disabled.layers[0].mask.enabled, false);
});

test('section dividers build a nested group in bottom-to-top order', () => {
  const layered = parsePsdLayers(makeLayeredPsd({
    width: 2, height: 2,
    layers: [
      { name: 'BASE', channels: colorChannel(4, 1, 2, 3) },
      { name: 'group end', sectionType: 3, top: 0, left: 0, bottom: 0, right: 0 },
      { name: 'CHILD', channels: colorChannel(4, 4, 5, 6) },
      { name: 'SET', sectionType: 1, top: 0, left: 0, bottom: 0, right: 0 },
    ],
  }));
  assert.deepEqual(layered.layers.map((node) => node.kind), ['layer', 'group']);
  assert.equal(layered.layers[0].name, 'BASE');
  assert.equal(layered.layers[1].name, 'SET');
  assert.deepEqual(layered.layers[1].children.map((node) => node.name), ['CHILD']);
});

test('layered PSD rejects effects and adjustment payloads so the caller can flatten', () => {
  const base = {
    width: 2, height: 2,
    layers: [{ name: 'FX', channels: colorChannel(4, 1, 2, 3), extraKeys: [{ key: 'lfx2', data: [0, 0, 0, 0] }] }],
  };
  assert.throws(() => parsePsdLayers(makeLayeredPsd(base)), /flattened composite/);
  const adjustment = {
    width: 2, height: 2,
    layers: [{ name: 'ADJ', channels: {}, extraKeys: [{ key: 'brit', data: [0, 0] }] }],
  };
  assert.throws(() => parsePsdLayers(makeLayeredPsd(adjustment)), /flattened composite/);
});
