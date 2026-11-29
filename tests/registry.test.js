import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegistry } from '../site/js/registry.js';

test('registry accepts valid manifests and rejects duplicates or malformed entries', () => {
  const registry = createRegistry('filter', {
    validate: (filter) => {
      if (typeof filter.name !== 'string') throw new Error('filter: needs a name');
    },
  });
  const first = registry.register({ id: 'a', name: 'A' });
  assert.equal(registry.size, 1);
  assert.equal(registry.get('a'), first);
  assert.equal(registry.get('missing'), null);
  assert.equal(registry.has('a'), true);
  assert.deepEqual(registry.all(), [first]);

  assert.throws(() => registry.register({ id: 'a', name: 'Again' }), /duplicate id "a"/);
  assert.throws(() => registry.register({ id: 'b' }), /needs a name/);
  assert.throws(() => registry.register({ name: 'No id' }), /non-empty string id/);
  assert.throws(() => registry.register(null), /manifest must be an object/);
  assert.equal(registry.size, 1);
});

test('keyed registries expose a null-prototype map for direct indexing', () => {
  const registry = createRegistry('command', { keyed: true });
  const command = registry.register({ id: 'file.save', label: 'Save', run() {} });
  assert.equal(Object.getPrototypeOf(registry.map), null);
  assert.equal(registry.map['file.save'], command);
  assert.equal(registry.get('file.save'), command);
  assert.equal(registry.has('__proto__'), false);
  assert.equal(registry.get('__proto__'), null);
});
