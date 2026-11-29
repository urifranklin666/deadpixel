/* DEADPIXEL extension registries.
 *
 * One tiny, dependency-free primitive behind filters, tools, actions, and
 * commands. Built-ins register at module load; a future plugin API will use
 * the same shape. Duplicate ids fail loudly instead of shadowing a feature.
 *
 * `keyed` registries also expose a plain map for call sites that still index
 * by id (`app.cmd[id]`). The map has a null prototype so an extension id like
 * `__proto__` cannot reach Object.prototype.
 */

export function createRegistry(kind, { keyed = false, validate = null } = {}) {
  if (!kind) throw new Error('registry: kind is required');
  const items = [];
  const map = keyed ? Object.create(null) : null;
  const ids = new Set();

  const register = (manifest) => {
    if (!manifest || typeof manifest !== 'object') {
      throw new Error(`${kind}: manifest must be an object`);
    }
    const { id } = manifest;
    if (typeof id !== 'string' || !id.trim()) {
      throw new Error(`${kind}: manifest needs a non-empty string id`);
    }
    if (ids.has(id)) throw new Error(`${kind}: duplicate id "${id}"`);
    if (validate) validate(manifest);
    ids.add(id);
    items.push(manifest);
    if (map) map[id] = manifest;
    return manifest;
  };

  return {
    kind,
    items,
    map,
    register,
    get(id) {
      if (map) return Object.prototype.hasOwnProperty.call(map, id) ? map[id] : null;
      return items.find((item) => item.id === id) || null;
    },
    has(id) {
      return map ? Object.prototype.hasOwnProperty.call(map, id) : ids.has(id);
    },
    all() { return items; },
    get size() { return items.length; },
  };
}
