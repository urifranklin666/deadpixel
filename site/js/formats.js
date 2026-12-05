/* DEADPIXEL format registries.
 *
 * Exporters and importers are manifests like filters and tools. The registries
 * are populated by io.js after the codecs are defined, so the UI can derive
 * menus, commands, and file-picker filters from one source.
 */
import { createRegistry } from './registry.js';

export const exporterRegistry = createRegistry('exporter', {
  validate: (exporter) => {
    if (typeof exporter.name !== 'string' || !exporter.name) throw new Error('exporter: manifest needs a name');
    if (typeof exporter.extension !== 'string' || !exporter.extension) throw new Error(`exporter "${exporter.id}": needs an extension`);
    if (typeof exporter.encode !== 'function') throw new Error(`exporter "${exporter.id}": needs an encode function`);
  },
});

export const importerRegistry = createRegistry('importer', {
  validate: (importer) => {
    if (typeof importer.label !== 'string' || !importer.label) throw new Error('importer: manifest needs a label');
    if (!Array.isArray(importer.extensions) || !importer.extensions.length) {
      throw new Error(`importer "${importer.id}": needs an extensions array`);
    }
  },
});

export function importerFor(name) {
  const lower = String(name || '').toLowerCase();
  return importerRegistry.items.find((importer) =>
    importer.extensions.some((extension) => lower.endsWith(extension))) || null;
}

export function importAccept() {
  const extensions = new Set();
  const types = new Set();
  for (const importer of importerRegistry.items) {
    for (const extension of importer.extensions) extensions.add(extension);
    if (importer.accept) types.add(importer.accept);
  }
  return [...extensions, ...types].join(',');
}

/* `showOpenFilePicker` needs a type map; derive it from the same importers so
   a new format appears in the native picker without a shell edit. */
export function pickerTypes() {
  const accept = Object.create(null);
  for (const importer of importerRegistry.items) {
    if (!importer.accept) continue;
    const extensions = accept[importer.accept] || (accept[importer.accept] = []);
    for (const extension of importer.extensions) {
      if (!extensions.includes(extension)) extensions.push(extension);
    }
  }
  const project = accept['application/zip'] || ['.dpx'];
  const images = {};
  for (const [type, extensions] of Object.entries(accept)) {
    if (type !== 'application/zip') images[type] = extensions;
  }
  return [
    { description: 'DEADPIXEL project', accept: { 'application/zip': project } },
    { description: 'Images', accept: images },
  ];
}
