// The edit page's shell: its route and the remembered mode (pure parts; the screens are in test/browser/edit-shell.spec.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k)
};
const { routeOf, isEditHash } = await import('../web/app.js');
const { setMode, getMode, MODE_KEY } = await import('../web/ui-mode.js');

test('routeOf: the edit hashes route to edit, a friend link still to the plans', () => {
  assert.equal(routeOf('#edit'), 'edit');
  assert.equal(routeOf('#edit/changes'), 'edit');
  assert.equal(routeOf('#f=abc'), 'plan');
  assert.equal(routeOf('#editor'), 'plan');
  assert.deepEqual(['#edit', '#edit/x', '#editor', '#me', ''].map(isEditHash), [true, true, false, false, false]);
});

test('setMode: the mode in use is remembered', () => {
  assert.equal(getMode(), null);
  setMode('edit');
  assert.equal(store.get(MODE_KEY), 'edit');
  assert.equal(getMode(), 'edit');
});
