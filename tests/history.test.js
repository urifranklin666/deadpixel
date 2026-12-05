import test from 'node:test';
import assert from 'node:assert/strict';
import { History } from '../site/js/engine.js';

test('history discards redo entries and their memory estimate', () => {
  const history = new History(40, 100);
  history.push('one', () => {}, () => {}, { bytes: 20 });
  history.push('two', () => {}, () => {}, { bytes: 30 });
  history.undo();
  history.push('replacement', () => {}, () => {}, { bytes: 10 });
  assert.deepEqual(history.entries.map(entry => entry.label), ['one', 'replacement']);
  assert.equal(history.bytes, 30);
  assert.equal(history.canRedo, false);
});

test('history evicts old entries to stay within its byte budget', () => {
  const history = new History(40, 50);
  history.push('one', () => {}, () => {}, { bytes: 30 });
  history.push('two', () => {}, () => {}, { bytes: 30 });
  assert.deepEqual(history.entries.map(entry => entry.label), ['two']);
  assert.equal(history.bytes, 30);
  assert.equal(history.index, 0);
});

test('history always retains the latest action even if it exceeds the budget', () => {
  const history = new History(40, 10);
  history.push('large', () => {}, () => {}, { bytes: 100 });
  assert.equal(history.entries.length, 1);
  assert.equal(history.canUndo, true);
});

test('a transaction collapses its pushes into one undo step', () => {
  const history = new History();
  const applied = [];
  const step = (name) => [
    () => applied.push('undo ' + name),
    () => applied.push('redo ' + name),
  ];
  history.transaction('Grouped edit', () => {
    history.push('one', ...step('one'), { bytes: 5 });
    history.push('two', ...step('two'), { bytes: 7 });
  });
  assert.deepEqual(history.entries.map(entry => entry.label), ['Grouped edit']);
  assert.equal(history.bytes, 12);
  history.undo();
  assert.deepEqual(applied, ['undo two', 'undo one']);
  applied.length = 0;
  history.redo();
  assert.deepEqual(applied, ['redo one', 'redo two']);
});

test('a transaction keeps its single push label and joins nested groups', () => {
  const history = new History();
  history.transaction('Outer', () => {
    history.push('Inner', () => {}, () => {});
  });
  assert.deepEqual(history.entries.map(entry => entry.label), ['Outer']);

  const nested = new History();
  nested.transaction('Outer', () => {
    nested.transaction('Inner', () => {
      nested.push('one', () => {}, () => {});
      nested.push('two', () => {}, () => {});
    });
    nested.push('three', () => {}, () => {});
  });
  assert.deepEqual(nested.entries.map(entry => entry.label), ['Outer']);
  assert.equal(nested.entries.length, 1);
});

test('a failing transaction rolls back and records nothing', () => {
  const history = new History();
  let value = 0;
  assert.throws(() => history.transaction('Doomed', () => {
    history.push('first', () => { value = 0; }, () => { value = 1; });
    value = 1;
    history.push('second', () => { value = 1; }, () => { value = 2; });
    value = 2;
    throw new Error('abort');
  }), /abort/);
  assert.equal(value, 0); // every collected step rolls back in reverse order
  assert.equal(history.entries.length, 0);
  assert.equal(history.canUndo, false);
});

test('an empty transaction records nothing', () => {
  const history = new History();
  assert.equal(history.transaction('Nothing', () => 7), 7);
  assert.equal(history.entries.length, 0);
});
