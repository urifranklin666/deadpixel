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
