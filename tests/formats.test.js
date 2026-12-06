import test from 'node:test';
import assert from 'node:assert/strict';
import { exporterRegistry, importerRegistry, importerFor, importAccept, pickerTypes } from '../site/js/formats.js';
import '../site/js/io.js';

test('exporters register with unique ids, extensions, and encoders', () => {
  const ids = exporterRegistry.items.map((exporter) => exporter.id);
  assert.deepEqual([...ids].sort(), ['jpeg', 'pdf', 'png', 'psd', 'psd-layered', 'tiff', 'webp']);
  assert.equal(new Set(ids).size, ids.length);
  for (const exporter of exporterRegistry.items) {
    assert.equal(typeof exporter.encode, 'function');
    assert.match(exporter.extension, /^[a-z0-9]+$/);
  }
  assert.equal(exporterRegistry.get('png').quality, false);
  assert.equal(exporterRegistry.get('jpeg').quality, true);
  assert.equal(exporterRegistry.get('jpeg').extension, 'jpg');
  assert.equal(exporterRegistry.get('psd').extension, 'psd');
  assert.equal(exporterRegistry.get('pdf').extension, 'pdf');
  assert.equal(exporterRegistry.get('tiff').extension, 'tif');
  assert.equal(exporterRegistry.get('psd-layered').scale, false);
  assert.equal(exporterRegistry.get('png').layerExport, true);
  assert.equal(exporterRegistry.get('tiff').layerExport, true);
  assert.equal(exporterRegistry.get('pdf').layerExport, undefined);
  assert.equal(exporterRegistry.get('missing'), null);
});

test('importers resolve by extension and build the picker accept list', () => {
  assert.equal(importerRegistry.size >= 10, true);
  assert.equal(importerFor('PROJECT.DPX').id, 'dpx');
  assert.equal(importerFor('poster.psd').id, 'psd');
  assert.equal(importerFor('photo.JPEG').id, 'jpeg');
  assert.equal(importerFor('photo.avif').id, 'avif');
  assert.equal(importerFor('scan.tiff').id, 'tiff');
  assert.equal(importerFor('scan.TIF').id, 'tiff');
  assert.equal(importerFor('unknown.bin'), null);
  const accept = importAccept();
  assert.ok(accept.includes('.psd'));
  assert.ok(accept.includes('.dpx'));
  assert.ok(accept.includes('.avif'));
  assert.ok(accept.includes('.tif'));
  assert.ok(accept.includes('image/vnd.adobe.photoshop'));
});

test('the native picker types derive from the importer registry', () => {
  const types = pickerTypes();
  assert.equal(types.length, 2);
  assert.equal(types[0].description, 'DEADPIXEL project');
  assert.deepEqual(types[0].accept['application/zip'], ['.dpx']);
  assert.equal(types[1].description, 'Images');
  assert.ok(types[1].accept['image/png'].includes('.png'));
  assert.ok(types[1].accept['image/avif'].includes('.avif'));
  assert.ok(types[1].accept['image/vnd.adobe.photoshop'].includes('.psd'));
  assert.ok(types[1].accept['image/tiff'].includes('.tiff'));
  assert.equal(types[1].accept['application/zip'], undefined);
});
