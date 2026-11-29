import test from 'node:test';
import assert from 'node:assert/strict';
import { exporterRegistry, importerRegistry, importerFor, importAccept } from '../site/js/formats.js';
import '../site/js/io.js';

test('exporters register with unique ids, extensions, and encoders', () => {
  const ids = exporterRegistry.items.map((exporter) => exporter.id);
  assert.deepEqual([...ids].sort(), ['jpeg', 'png', 'psd', 'webp']);
  assert.equal(new Set(ids).size, ids.length);
  for (const exporter of exporterRegistry.items) {
    assert.equal(typeof exporter.encode, 'function');
    assert.match(exporter.extension, /^[a-z0-9]+$/);
  }
  assert.equal(exporterRegistry.get('png').quality, false);
  assert.equal(exporterRegistry.get('jpeg').quality, true);
  assert.equal(exporterRegistry.get('jpeg').extension, 'jpg');
  assert.equal(exporterRegistry.get('psd').extension, 'psd');
  assert.equal(exporterRegistry.get('missing'), null);
});

test('importers resolve by extension and build the picker accept list', () => {
  assert.equal(importerRegistry.size >= 8, true);
  assert.equal(importerFor('PROJECT.DPX').id, 'dpx');
  assert.equal(importerFor('poster.psd').id, 'psd');
  assert.equal(importerFor('photo.JPEG').id, 'jpeg');
  assert.equal(importerFor('unknown.bin'), null);
  const accept = importAccept();
  assert.ok(accept.includes('.psd'));
  assert.ok(accept.includes('.dpx'));
  assert.ok(accept.includes('image/vnd.adobe.photoshop'));
});
