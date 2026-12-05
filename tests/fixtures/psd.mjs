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

function u16(value) { const out = Buffer.alloc(2); out.writeUInt16BE(value); return out; }
function u32(value) { const out = Buffer.alloc(4); out.writeUInt32BE(value); return out; }
function i32(value) { const out = Buffer.alloc(4); out.writeInt32BE(value || 0); return out; }
function block(key, data) {
  return Buffer.concat([Buffer.from('8BIM', 'ascii'), Buffer.from(key, 'ascii'), u32(data.length), data]);
}
function pascal(text) {
  const value = Buffer.from(String(text).slice(0, 255), 'latin1');
  const length = 1 + value.length;
  const padded = Math.ceil(length / 4) * 4;
  return Buffer.concat([Buffer.from([value.length]), value, Buffer.alloc(padded - length)]);
}
function utf16be(text) {
  const out = Buffer.alloc(String(text).length * 2);
  for (let i = 0; i < text.length; i++) out.writeUInt16BE(text.charCodeAt(i), i * 2);
  return out;
}
function layerExtra(layer) {
  const mask = layer.mask
    ? Buffer.concat([
      u32(18), i32(layer.mask.top || 0), i32(layer.mask.left || 0),
      i32(layer.mask.bottom || 0), i32(layer.mask.right || 0),
      Buffer.from([layer.mask.defaultColor || 0, layer.mask.flags || 0]),
    ])
    : u32(0);
  const ranges = u32(0);
  const name = pascal(layer.name || 'Layer');
  const info = [];
  if (layer.sectionType) info.push(block('lsct', u32(layer.sectionType)));
  for (const extra of layer.extraKeys || []) info.push(block(extra.key, Buffer.from(extra.data || [])));
  const chars = Buffer.from(String(layer.name || 'Layer'), 'utf16le').swap16();
  info.push(block('luni', Buffer.concat([u32(chars.length / 2), chars])));
  return Buffer.concat([mask, ranges, name, ...info]);
}

/* Build a layered PSD fixture. `layers` is bottom-to-top; channel planes are
   `{ 0, 1, 2, -1, -2 }` with one byte per pixel for 8-bit. Group markers set
   `sectionType` (1 open, 2 closed, 3 bounding divider). */
export function makeLayeredPsd({ width, height, layers, composite = null, mode = 3 }) {
  const records = [];
  const channelData = [];
  for (const layer of layers) {
    const channels = [];
    for (const id of Object.keys(layer.channels || {}).map(Number).sort((a, b) => a - b)) {
      const plane = Buffer.from(layer.channels[id]);
      channels.push({ id, data: Buffer.concat([u16(0), plane]) });
    }
    if (layer.mask && layer.mask.data) {
      channels.push({ id: -2, data: Buffer.concat([u16(0), Buffer.from(layer.mask.data)]) });
    }
    const channelTable = Buffer.alloc(2 + channels.length * 6);
    channelTable.writeUInt16BE(channels.length, 0);
    channels.forEach((channel, index) => {
      channelTable.writeInt16BE(channel.id, 2 + index * 6);
      channelTable.writeUInt32BE(channel.data.length, 4 + index * 6);
    });
    const bounds = Buffer.concat([i32(layer.top || 0), i32(layer.left || 0), i32(layer.bottom ?? height), i32(layer.right ?? width)]);
    const extra = layerExtra(layer);
    const record = Buffer.concat([
      bounds, channelTable, Buffer.from('8BIM', 'ascii'), Buffer.from(layer.blend || 'norm', 'ascii'),
      Buffer.from([layer.opacity ?? 255, layer.clipping || 0, layer.flags || 0, 0]),
      u32(extra.length), extra,
    ]);
    records.push(record);
    for (const channel of channels) channelData.push(channel.data);
  }
  const layerInfo = Buffer.concat([u16(layers.length), ...records, ...channelData]);
  const layerMaskSection = Buffer.concat([u32(layerInfo.length), layerInfo, u32(0)]);
  const image = composite || {
    planes: [new Uint8Array(width * height), new Uint8Array(width * height), new Uint8Array(width * height), new Uint8Array(width * height)],
  };
  return Buffer.concat([
    header({ width, height, channels: 4, depth: 8, mode }),
    Buffer.alloc(8), // empty color mode and image resources sections
    u32(layerMaskSection.length),
    layerMaskSection,
    Buffer.from([0, 0]), // raw image data
    ...image.planes.map(plane => Buffer.from(plane)),
  ]);
}
