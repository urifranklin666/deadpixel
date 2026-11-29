import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePsd, isPsd, encodePsd } from '../site/js/psd.js';
import { makeRawPsd, makeRlePsd } from './fixtures/psd.mjs';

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
