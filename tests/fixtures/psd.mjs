/* Test helpers for building tiny Photoshop files without extra dependencies. */

function header({ width, height, channels, depth = 8, mode = 3, version = 1 }) {
  const head = Buffer.alloc(26);
  head.write('8BPS', 0, 'ascii');
  head.writeUInt16BE(version, 4);
  head.writeUInt16BE(channels, 12);
  head.writeUInt32BE(height, 14);
  head.writeUInt32BE(width, 18);
  head.writeUInt16BE(depth, 22);
  head.writeUInt16BE(mode, 24);
  return head;
}

function sections() {
  return Buffer.alloc(12); // three empty length-prefixed sections
}

function packRow(row) {
  const out = [];
  for (let i = 0; i < row.length; i += 128) {
    const chunk = row.subarray(i, i + 128);
    out.push(chunk.length - 1, ...chunk);
  }
  return Buffer.from(out);
}

export function makeRawPsd({ width, height, channels, planes, depth = 8, mode = 3, version = 1 }) {
  const frame = Buffer.alloc(2);
  frame.writeUInt16BE(0, 0); // raw
  return Buffer.concat([
    header({ width, height, channels, depth, mode, version }),
    sections(),
    frame,
    ...planes.map((plane) => Buffer.from(plane)),
  ]);
}

export function makeRlePsd({ width, height, channels, planes, depth = 8, mode = 3 }) {
  const rows = planes.map((plane) => {
    const encoded = [];
    for (let y = 0; y < height; y++) {
      encoded.push(packRow(Buffer.from(plane.subarray(y * width * (depth === 16 ? 2 : 1), (y + 1) * width * (depth === 16 ? 2 : 1)))));
    }
    return encoded;
  });
  const counts = Buffer.alloc(channels * height * 2);
  let at = 0;
  for (const channel of rows) for (const row of channel) { counts.writeUInt16BE(row.length, at); at += 2; }
  const frame = Buffer.alloc(2);
  frame.writeUInt16BE(1, 0); // RLE
  return Buffer.concat([
    header({ width, height, channels, depth, mode }),
    sections(),
    frame,
    counts,
    ...rows.flat(),
  ]);
}
