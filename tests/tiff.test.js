import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { isTiff, parseTiff, encodeTiff } from '../site/js/tiff.js';
import { makeTiff } from './fixtures/tiff.mjs';

const rgba = () => ({
  width: 2, height: 2,
  planes: [
    Uint8Array.of(255, 0, 0, 10),
    Uint8Array.of(0, 255, 0, 20),
    Uint8Array.of(0, 0, 255, 30),
    Uint8Array.of(255, 128, 0, 255),
  ],
  extraSamples: [2],
});

const expectedRgba = [
  [255, 0, 0, 255], [0, 255, 0, 128], [0, 0, 255, 0], [10, 20, 30, 255],
];

test('TIFF identification recognizes classic little and big endian headers', () => {
  const input = rgba();
  assert.equal(isTiff(makeTiff({ ...input, compression: 1, little: true })), true);
  assert.equal(isTiff(makeTiff({ ...input, compression: 1, little: false })), true);
  assert.equal(isTiff(Buffer.from('not a tiff')), false);
});

test('uncompressed RGB TIFF decodes chunky samples in either byte order', () => {
  for (const little of [true, false]) {
    const parsed = parseTiff(makeTiff({ ...rgba(), compression: 1, little }));
    assert.equal(parsed.width, 2);
    assert.equal(parsed.height, 2);
    assert.equal(parsed.channels, 4);
    assert.equal(parsed.depth, 8);
    for (let pixel = 0; pixel < 4; pixel++) {
      assert.deepEqual([...parsed.data.slice(pixel * 4, pixel * 4 + 4)], expectedRgba[pixel]);
    }
  }
});

test('RLE-style PackBits, LZW, and DEFLATE strips decode to the same pixels', () => {
  const base = parseTiff(makeTiff({ ...rgba(), compression: 1 }));
  for (const compression of [32773, 5, 8, 32946]) {
    globalThis.fflate = { inflateSync: (bytes) => new Uint8Array(inflateSync(Buffer.from(bytes))) };
    const parsed = parseTiff(makeTiff({ ...rgba(), compression }));
    assert.deepEqual(parsed.data, base.data, `compression ${compression}`);
  }
});

test('grayscale WhiteIsZero inverts, BlackIsZero does not', () => {
  const planes = [Uint8Array.of(0, 128, 255)];
  const white = parseTiff(makeTiff({ width: 3, height: 1, planes, photometric: 0, compression: 1 }));
  assert.deepEqual([...white.data], [255, 255, 255, 255, 127, 127, 127, 255, 0, 0, 0, 255]);
  const black = parseTiff(makeTiff({ width: 3, height: 1, planes, photometric: 1, compression: 1 }));
  assert.deepEqual([...black.data], [0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255]);
});

test('palette TIFF expands the color map to RGBA', () => {
  const colorMap = new Array(256 * 3).fill(0);
  colorMap[0] = 0xffff;
  colorMap[256 + 1] = 0xffff;
  colorMap[512 + 2] = 0xffff;
  const parsed = parseTiff(makeTiff({
    width: 3, height: 1, planes: [Uint8Array.of(0, 1, 2)], photometric: 3, colorMap, compression: 1,
  }));
  assert.deepEqual([...parsed.data], [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]);
});

test('16-bit samples use their high byte and planar strips stay separate', () => {
  const high = parseTiff(makeTiff({
    width: 2, height: 1, depth: 16, compression: 1,
    planes: [
      Uint16Array.of(0xabcd, 0x1234),
      Uint16Array.of(0x00ff, 0x8000),
      Uint16Array.of(0xff00, 0x0102),
    ],
  }));
  assert.deepEqual([...high.data], [0xab, 0x00, 0xff, 255, 0x12, 0x80, 0x01, 255]);

  const chunky = parseTiff(makeTiff({ ...rgba(), compression: 1 }));
  const planar = parseTiff(makeTiff({ ...rgba(), compression: 1, planar: 2 }));
  assert.deepEqual(planar.data, chunky.data);
});

test('orientation 3, 6, and 8 transform the raster and swap dimensions', () => {
  const planes = [
    Uint8Array.of(10, 20), Uint8Array.of(30, 40), Uint8Array.of(50, 60),
  ];
  const rotated = parseTiff(makeTiff({ width: 2, height: 1, planes, compression: 1, orientation: 6 }));
  assert.deepEqual([rotated.width, rotated.height], [1, 2]);
  assert.deepEqual([...rotated.data], [10, 30, 50, 255, 20, 40, 60, 255]);

  const flipped = parseTiff(makeTiff({ width: 2, height: 1, planes, compression: 1, orientation: 3 }));
  assert.deepEqual([flipped.width, flipped.height], [2, 1]);
  assert.deepEqual([...flipped.data], [20, 40, 60, 255, 10, 30, 50, 255]);

  const counter = parseTiff(makeTiff({ width: 2, height: 1, planes, compression: 1, orientation: 8 }));
  assert.deepEqual([counter.width, counter.height], [1, 2]);
  assert.deepEqual([...counter.data], [20, 40, 60, 255, 10, 30, 50, 255]);
});

test('encoded TIFF round-trips through the parser', () => {
  const width = 3, height = 2;
  const data = new Uint8ClampedArray([
    255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0,
    10, 20, 30, 255, 40, 50, 60, 64, 70, 80, 90, 255,
  ]);
  const bytes = encodeTiff({ width, height, data });
  assert.equal(isTiff(bytes), true);
  const parsed = parseTiff(bytes);
  assert.equal(parsed.width, width);
  assert.equal(parsed.height, height);
  assert.equal(parsed.depth, 8);
  assert.deepEqual([...parsed.data], [...data]);
});

test('tiled TIFF decodes chunky, planar, PackBits, and LZW tiles with edge padding', () => {
  const width = 5, height = 3;
  const planes = [
    Uint8Array.from({ length: width * height }, (_, i) => (i * 17) & 0xff),
    Uint8Array.from({ length: width * height }, (_, i) => (i * 31 + 5) & 0xff),
    Uint8Array.from({ length: width * height }, (_, i) => (255 - i * 11) & 0xff),
  ];
  const base = parseTiff(makeTiff({ width, height, planes, compression: 1 }));
  for (const options of [
    { tileWidth: 2, tileHeight: 2 },
    { tileWidth: 2, tileHeight: 2, planar: 2 },
    { tileWidth: 2, tileHeight: 2, compression: 32773 },
    { tileWidth: 3, tileHeight: 2, compression: 5 },
  ]) {
    const parsed = parseTiff(makeTiff({ width, height, planes, compression: 1, ...options }));
    assert.deepEqual(parsed.data, base.data, JSON.stringify(options));
  }
});

test('encoded TIFF uses LZW and shrinks flat strips', () => {
  const width = 64, height = 64;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel++) {
    data[pixel * 4] = 255;
    data[pixel * 4 + 3] = 255;
  }
  const bytes = encodeTiff({ width, height, data });
  assert.ok(bytes.length < width * height * 4);
  const parsed = parseTiff(bytes);
  assert.equal(parsed.width, width);
  assert.equal(parsed.height, height);
  assert.deepEqual([...parsed.data.slice(0, 4)], [255, 0, 0, 255]);
});

test('CMYK TIFF converts to RGB and keeps alpha', () => {
  const planes = [
    Uint8Array.of(0, 255),    // C
    Uint8Array.of(255, 0),    // M
    Uint8Array.of(255, 255),  // Y
    Uint8Array.of(0, 0),      // K
    Uint8Array.of(255, 128),  // alpha
  ];
  const parsed = parseTiff(makeTiff({ width: 2, height: 1, planes, photometric: 5, compression: 1, extraSamples: [2] }));
  assert.equal(parsed.mode, 'cmyk');
  assert.deepEqual([...parsed.data.slice(0, 4)], [255, 0, 0, 255]);
  assert.deepEqual([...parsed.data.slice(4, 8)], [0, 255, 0, 128]);
});

test('unsupported TIFF constructs fail with explicit messages', () => {
  const input = rgba();
  assert.throws(() => parseTiff(Buffer.from('nope')), /TIFF/);
  assert.throws(() => parseTiff(makeTiff({ ...input, compression: 1, photometric: 8 })), /photometric 8/);
  assert.throws(() => parseTiff(makeTiff({ ...input, compression: 2 })), /compression 2/);
  assert.throws(() => parseTiff(makeTiff({ ...input, compression: 1, depth: 32 })), /8- and 16-bit/);
  assert.throws(() => parseTiff(makeTiff({ ...input, compression: 1, orientation: 5 })), /orientation 5/);
  const big = Buffer.from(makeTiff({ ...input, compression: 1 }));
  big.writeUInt16LE(43, 2);
  assert.throws(() => parseTiff(big), /BigTIFF/);
});
