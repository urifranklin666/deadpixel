import test from 'node:test';
import assert from 'node:assert/strict';
import { FILTERS, BUILTIN_ACTIONS, filterRegistry, actionRegistry } from '../site/js/filters.js';
import { TOOLS, toolRegistry } from '../site/js/tools.js';

test('built-in filters are validated manifests with unique ids', () => {
  assert.ok(FILTERS.length >= 20);
  assert.equal(filterRegistry.size, FILTERS.length);
  const ids = new Set(FILTERS.map((filter) => filter.id));
  assert.equal(ids.size, FILTERS.length);
  for (const filter of FILTERS) {
    assert.equal(typeof filter.name, 'string');
    assert.equal(typeof filter.apply, 'function');
    assert.ok(Array.isArray(filter.params));
  }
});

test('built-in tools are validated manifests with unique ids', () => {
  assert.ok(TOOLS.length >= 20);
  assert.equal(toolRegistry.size, TOOLS.length);
  const ids = new Set(TOOLS.map((tool) => tool.id));
  assert.equal(ids.size, TOOLS.length);
  for (const tool of TOOLS) {
    assert.equal(typeof tool.name, 'string');
    assert.equal(typeof tool.id, 'string');
  }
});

test('built-in actions are validated manifests with unique ids', () => {
  assert.ok(BUILTIN_ACTIONS.length >= 8);
  assert.equal(actionRegistry.size, BUILTIN_ACTIONS.length);
  const ids = new Set(BUILTIN_ACTIONS.map((action) => action.id));
  assert.equal(ids.size, BUILTIN_ACTIONS.length);
  for (const action of BUILTIN_ACTIONS) {
    assert.ok(Array.isArray(action.steps));
    assert.ok(action.steps.every((step) => typeof step.filter === 'string'));
  }
});
