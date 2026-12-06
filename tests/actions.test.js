import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTION_STORAGE_KEY, validAction, listActions, saveActions, removeAction,
} from '../site/js/actions.js';

function storage({ fail = false } = {}) {
  const map = new Map();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { if (fail) throw new Error('quota'); map.set(key, value); },
  };
}

const ritual = (id = 'a', name = 'TEST') => ({
  id, name, steps: [{ filter: 'invert', params: {} }],
});

test('actions round-trip through storage and drop malformed records', () => {
  const store = storage();
  const saved = saveActions([ritual(), { id: 'bad' }, ritual('b', 'SECOND')], store);
  assert.equal(saved, true);
  assert.deepEqual(listActions(store).map((action) => action.id), ['a', 'b']);
  assert.deepEqual(JSON.parse(store.map.get(ACTION_STORAGE_KEY)).length, 2);
});

test('invalid actions and steps are rejected', () => {
  assert.equal(validAction(ritual()), true);
  assert.equal(validAction({ ...ritual(), steps: [] }), false);
  assert.equal(validAction({ ...ritual(), steps: [{ filter: '' }] }), false);
  assert.equal(validAction({ ...ritual(), id: '' }), false);
  assert.equal(validAction(null), false);
});

test('removeAction persists the remaining rituals and survives quota errors', () => {
  const store = storage();
  saveActions([ritual('a'), ritual('b')], store);
  removeAction('a', store);
  assert.deepEqual(listActions(store).map((action) => action.id), ['b']);
  assert.equal(saveActions([ritual()], storage({ fail: true })), false);
  assert.deepEqual(listActions(storage({ fail: true })), []);
});

test('missing or corrupt storage reads as an empty list', () => {
  assert.deepEqual(listActions(null), []);
  const store = storage();
  store.map.set(ACTION_STORAGE_KEY, '{not json');
  assert.deepEqual(listActions(store), []);
  store.map.set(ACTION_STORAGE_KEY, JSON.stringify({ nope: true }));
  assert.deepEqual(listActions(store), []);
});
