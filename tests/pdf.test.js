import test from 'node:test';
import assert from 'node:assert/strict';
import { encodePdf } from '../site/js/pdf.js';

const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

test('encodePdf writes a one-page PDF with a DCTDecode image and valid xref', () => {
  const bytes = encodePdf({ width: 200, height: 100, jpeg, title: 'TEST (PAGE)' });
  const text = Buffer.from(bytes).toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4\n'));
  assert.ok(text.includes('/Type /Catalog'));
  assert.ok(text.includes('/MediaBox [0 0 200 100]'));
  assert.ok(text.includes('/Filter /DCTDecode'));
  assert.ok(text.includes(`/Length ${jpeg.length}`));
  assert.ok(text.includes('/Title (TEST PAGE)'));
  assert.ok(text.endsWith('%%EOF\n'));

  const start = Number(text.match(/startxref\n(\d+)\n%%EOF/)[1]);
  assert.equal(text.slice(start, start + 4), 'xref');
  const xref = text.slice(start).split('\n');
  assert.equal(xref[1], '0 7');
  for (let id = 1; id <= 6; id++) {
    const offset = Number(xref[2 + id].slice(0, 10));
    assert.equal(text.slice(offset, offset + `${id} 0 obj`.length), `${id} 0 obj`);
  }

  const stream = text.indexOf('stream\n', text.indexOf('5 0 obj')) + 'stream\n'.length;
  assert.deepEqual(bytes.slice(stream, stream + jpeg.length), jpeg);
});

test('encodePdf rejects impossible pages or missing image data', () => {
  assert.throws(() => encodePdf({ width: 0, height: 10, jpeg }), /dimensions/);
  assert.throws(() => encodePdf({ width: 40000, height: 10, jpeg }), /dimensions/);
  assert.throws(() => encodePdf({ width: 10, height: 10, jpeg: null }), /JPEG/);
});
