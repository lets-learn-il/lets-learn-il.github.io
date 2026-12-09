import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EDIT_KEY, emptyEdit, normalizeEdit, loadEdit, saveEdit, lessonsOf, loadSchedule, restoreOriginal, saveProposal, sameDataset, datasetOf,
  SLOTS_MAX, NAME_MAX, saveSlot, dropSlot
} from '../web/edit-state.js';
import { mini } from './fixtures/mini-data.mjs';

const L = (course, group, day, start, end) => ({ course, name: `n${course}`, type: 'הרצאה', group, day, start, end });
const DS = { year: 2027, sem: 'א', program: 30, startYear: 2026 };
const L1 = L('A', 'A1', 2, '08:00', '09:50'), L2 = L('B', 'B1', 3, '10:00', '11:50');
test('slots normalize valid lessons, trimmed unique names, dates and limits', () => {
  const first = { name: ' בוקר ', lessons: [L1, { ...L1, day: 9 }], at: '2026-12-03T10:00:00Z' };
  const slots = [first, { name: '', lessons: [L1] }, { name: 'x', lessons: 'bad' },
    { name: 'בוקר', lessons: [L2], at: 't' }, { name: 'bad', lessons: [null] },
    ...Array.from({ length: 7 }, (_, i) => ({ name: `n${i}`, lessons: [L2] }))];
  const n = normalizeEdit({ v: 1, slots }).slots;
  assert.equal(n.length, 5);
  assert.deepEqual(n[0], { ...first, name: 'בוקר', lessons: [L1] });
  assert.equal(n.filter((s) => s.name === 'בוקר').length, 1);
  assert.equal(n[1].at, '');
  assert.deepEqual(normalizeEdit({ v: 1 }).slots, []);
  for (const slots of [null, {}, 'bad']) assert.deepEqual(normalizeEdit({ v: 1, slots }).slots, []);
  const long = normalizeEdit({ v: 1, slots: [{ name: 'א'.repeat(40), lessons: [L1], at: 'x'.repeat(41) }] }).slots[0];
  assert.equal(long.name.length, NAME_MAX);
  assert.equal(long.at, '');
});

test('saveSlot appends, replaces in place, caps without mutation; dropSlot removes by name', () => {
  const original = emptyEdit();
  assert.equal(saveSlot(original, '  ', [L1]), original);
  let st = saveSlot(saveSlot(original, ' בוקר ', [L1], 'a'), 'ערב', [L2], 'b');
  st = saveSlot(st, 'בוקר', [L2], 'c');
  assert.deepEqual(st.slots, [{ name: 'בוקר', lessons: [L2], at: 'c' }, { name: 'ערב', lessons: [L2], at: 'b' }]);
  assert.deepEqual(original.slots, []);
  for (let i = 2; i < SLOTS_MAX; i++) st = saveSlot(st, `n${i}`, [L1]);
  assert.equal(saveSlot(st, 'sixth', [L1]), st);
  assert.equal(saveSlot(st, 'א'.repeat(40), [L1]), st);
  assert.equal(dropSlot(st, 'בוקר').slots.length, SLOTS_MAX - 1);
  assert.equal(st.slots.length, SLOTS_MAX);
  assert.equal(saveSlot(emptyEdit(), 'א'.repeat(40), [L1]).slots[0].name.length, NAME_MAX);
});

test('loadSchedule retains slots only for the same dataset; switching preserves registration and snapshot', () => {
  const st = saveSlot({ ...loadSchedule(emptyEdit(), [L1], DS, true), snap: { at: 't', groups: {} } }, 'בוקר', [L2]);
  assert.deepEqual(loadSchedule(st, [L1], { ...DS }, true).slots, st.slots);
  for (const dataset of [{ ...DS, sem: 'ב' }, { ...DS, year: 2028 }, { ...DS, program: 10 }, { ...DS, startYear: 2025 }])
    assert.deepEqual(loadSchedule(st, [L1], dataset, true).slots, []);
  const switched = saveProposal(st, st.slots[0].lessons);
  for (const k of ['original', 'owned', 'snap', 'registered', 'slots']) assert.deepEqual(switched[k], st[k]);
});
const loaded = () =>
  loadSchedule(emptyEdit(), [L('A', 'A1', 2, '08:00', '09:50'), L('B', 'B1', 3, '10:00', '11:50'), L('X', null, 1, '12:00', '13:50')], DS, true);

const stubStorage = (store) => {
  globalThis.localStorage = store;
};
test.afterEach(() => delete globalThis.localStorage);

const snapEntry = () => ({ meets: [{ day: 2, start: '08:00', end: '09:50', room: 'r' }], lecturer: 'L',
  exams: [{ kind: 'בחינה', moed: 1, date: '2027-02-04', time: null }] });
test('snap: old saves, owned entries, real exam types and field validation', () => {
  assert.equal(normalizeEdit({ v: 1 }).snap, null);
  const snap = { at: '2026-12-03', groups: { A1: snapEntry() } };
  assert.deepEqual(normalizeEdit({ ...loaded(), snap }).snap, snap);
  const bad = snapEntry();
  bad.meets.push({ day: 7, start: '08:00', end: '09:00' }, { day: 1, start: '9:00', end: '10:00' });
  bad.meets[0].room = 5;
  bad.lecturer = 5;
  bad.exams.push({ kind: 'בחינה', moed: 1 }, { kind: 'x'.repeat(21), moed: 1, date: 'd', time: null });
  bad.gone = 'yes';
  const n = normalizeEdit({ ...loaded(), snap: { at: '', groups: { A1: bad, ZZ: snapEntry(), B1: null } } }).snap;
  assert.deepEqual(Object.keys(n.groups), ['A1']);
  assert.deepEqual(n.groups.A1, { ...snapEntry(), lecturer: null, meets: [{ ...snapEntry().meets[0], room: null }] });
  assert.equal(normalizeEdit({ ...loaded(), snap: { ...snap, at: 'x'.repeat(41) } }).snap, null);
});

test('snap: caps, unknown keys, fixed groups and overlong strings', () => {
  const original = Array.from({ length: 100 }, (_, i) => L('A', `g${i}`, 1, '08:00', '09:00'));
  const entry = { ...snapEntry(), gone: true, evil: true,
    meets: Array.from({ length: 25 }, () => ({ day: 1, start: '08:00', end: '09:00', room: 'x'.repeat(61) })),
    lecturer: 'x'.repeat(101), exams: Array.from({ length: 15 }, () => snapEntry().exams[0]) };
  const groups = Object.fromEntries(Array.from({ length: 110 }, (_, i) => [`g${i}`, entry]));
  const n = normalizeEdit({ ...loaded(), original, owned: Object.keys(groups), snap: { at: '', groups } }).snap;
  assert.equal(Object.keys(n.groups).length, 100);
  assert.equal(n.groups.g0.meets.length, 20);
  assert.equal(n.groups.g0.exams.length, 10);
  assert.equal(n.groups.g0.meets[0].room, null);
  assert.equal(n.groups.g0.lecturer, null);
  assert.equal(n.groups.g0.gone, true);
  assert.equal('evil' in n.groups.g0, false);
  for (const field of ['kind', 'moed', 'date', 'time']) {
    const e = { ...snapEntry().exams[0], [field]: 'x'.repeat(21) };
    const s = { at: '', groups: { A1: { ...snapEntry(), exams: [e] } } };
    assert.deepEqual(normalizeEdit({ ...loaded(), snap: s }).snap.groups.A1.exams, []);
  }
  const fixed = L('A', 'fixed:A:0', 1, '08:00', '09:00');
  assert.deepEqual(normalizeEdit({ v: 1, original: [fixed], owned: [fixed.group],
    snap: { at: '', groups: { [fixed.group]: entry } } }).snap.groups, {});
});

test('normalize: unknown keys and bad values are dropped, nothing throws', () => {
  for (const bad of [null, undefined, 5, 'x', [], { v: 2 }]) assert.deepEqual(normalizeEdit(bad), emptyEdit());
  const n = normalizeEdit({
    ...loaded(), evil: 1, movable: 'x', added: ['A', 5, null], goal: { dayOff: 9, notAfter: '25:00', fewerGaps: 'yes' }, registered: 'yes'
  });
  assert.equal('evil' in n, false);
  assert.deepEqual(n.movable, []);
  assert.deepEqual(n.added, ['A']);
  assert.deepEqual(n.goal, { dayOff: null, notAfter: null, fewerGaps: false });
  assert.equal(n.registered, false);
  assert.equal(n.original.length, 3);
});

test('normalize: bad lessons are dropped', () => {
  const n = normalizeEdit({
    v: 1, original: [L('A', 'A1', 2, '08:00', '09:50'), L('A', 'A1', 9, '08:00', '09:50'), 7, L('A', 'A1', 2, '8:00', '09:50')]
  });
  assert.equal(n.original.length, 1);
});

test('owned never contains an id missing from original', () => {
  const st = loaded();
  assert.deepEqual(normalizeEdit({ ...st, owned: ['A1', 'B1', 'ZZ'] }).owned, ['A1', 'B1']);
  assert.deepEqual(normalizeEdit({ ...st, original: [], owned: ['A1'] }).owned, []);
});

test('loadSchedule: owned only when registered (fixed rows own nothing); the rest cleared, draft too', () => {
  const st = loaded();
  assert.deepEqual(st.owned, ['A1', 'B1']);
  assert.deepEqual(st.original, st.baseline);
  assert.equal(st.registered, true);
  const dirty = { ...st, movable: ['A'], draft: { rows: [], choices: {}, registered: true, sem: 'א' } };
  const again = loadSchedule(dirty, st.original, DS, false);
  assert.deepEqual(again.owned, []);
  assert.deepEqual([again.movable, again.draft, again.registered], [[], null, false]);
});

test('saveProposal keeps owned and original and clears the changes; restoreOriginal copies original back', () => {
  const st = { ...loaded(), movable: ['A'], swaps: { A: ['A2'] }, added: ['C'], removed: ['B'] };
  const p = saveProposal(st, [L('A', 'A2', 1, '12:00', '13:50')]);
  assert.deepEqual(p.owned, st.owned);
  assert.deepEqual(p.original, st.original);
  assert.deepEqual([p.movable, p.swaps, p.added, p.removed], [[], {}, [], []]);
  assert.equal(p.baseline[0].group, 'A2');
  const r = restoreOriginal(p);
  assert.deepEqual(r.baseline, st.original);
  assert.notEqual(r.baseline, r.original);
  assert.deepEqual(r.owned, st.owned);
});

test('sameDataset: false once the year, semester, program or cohort changes', () => {
  const st = loaded(), data = mini();
  assert.equal(sameDataset(st, data), true);
  assert.equal(sameDataset(st, { ...data, year: 2028 }), false);
  assert.equal(sameDataset(st, { ...data, semester: 'ב' }), false);
  assert.equal(sameDataset(st, { ...data, program: 10 }), false);
  assert.equal(sameDataset(st, { ...data, startYear: 2025 }), false);
  assert.equal(sameDataset(emptyEdit(), data), false);
  const bare = { ...data, program: undefined, startYear: undefined };
  assert.equal(sameDataset(st, bare, { program: 30, startYear: 2026 }), true);
  assert.deepEqual(datasetOf(data), DS);
});

test('lessonsOf: one lesson per meeting, with the course name and group type', () => {
  const data = mini();
  data.courses.A.groups[0].meetings.push({ day: 4, start: '12:00', end: '12:50', room: 'r' });
  const ls = lessonsOf(['A1', 'A1/1', 'nope'], data);
  assert.deepEqual(ls.map((l) => [l.course, l.group, l.day, l.start]), [['A', 'A1', 2, '08:00'], ['A', 'A1', 4, '12:00'], ['A', 'A1/1', 3, '10:00']]);
  assert.equal(ls[0].name, 'פיזיקה-מכניקה');
  assert.equal(ls[2].type, 'תרגול');
});

const row = (over = {}) => ({
  code: '30112', name: 'x', type: 'הרצאה', text: 't', via: 'code', confidence: 'weak', chosen: 'A1',
  meets: [{ day: 2, start: '13:00', end: '14:50' }], candidates: ['A1', 'A2'], ...over
});

test('draft: choices survive save then load; a bad row is dropped and the choices re-keyed', () => {
  const store = {};
  stubStorage({ getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = v) });
  const draft = {
    rows: [row(), row({ code: 5 }), row({ chosen: null, confidence: 'none' })], choices: { 0: 'A2', 1: 'zz', 2: null }, registered: true, sem: 'ב'
  };
  saveEdit({ ...emptyEdit(), draft });
  const d = loadEdit().draft;
  assert.equal(d.rows.length, 2);
  assert.deepEqual(d.choices, { 0: 'A2', 1: null });
  assert.deepEqual([d.registered, d.sem], [true, 'ב']);
  assert.deepEqual(Object.keys(store), [EDIT_KEY]);
  const two = normalizeEdit({ v: 1, draft: { rows: [row(), row({ via: 'magic' })], choices: { 0: 'A1', 1: 'A2', 7: 'A1' } } }).draft;
  assert.deepEqual([two.rows.length, two.choices, two.sem], [1, { 0: 'A1' }, null]);
});

test('draft: a long source text is cut, the row stays', () => {
  const d = normalizeEdit({ v: 1, draft: { rows: [row({ text: 'x'.repeat(900) })], choices: { 0: 'A2' } } }).draft;
  assert.deepEqual([d.rows.length, d.rows[0].text.length, d.choices], [1, 400, { 0: 'A2' }]);
});

test('storage that throws on every call: loadEdit gives the empty state, saveEdit does not throw', () => {
  const boom = () => {
    throw new Error('blocked');
  };
  stubStorage({ getItem: boom, setItem: boom, removeItem: boom });
  assert.deepEqual(loadEdit(), emptyEdit());
  assert.doesNotThrow(() => saveEdit(loaded()));
  delete globalThis.localStorage; // no localStorage at all
  assert.deepEqual(loadEdit(), emptyEdit());
  assert.doesNotThrow(() => saveEdit(loaded()));
});

test('saveEdit says whether it saved: true when stored, false when storage is blocked, full or missing', () => {
  const store = {};
  stubStorage({ getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)) });
  assert.equal(saveEdit(loaded()), true);
  assert.deepEqual(loadEdit(), normalizeEdit(loaded()), 'what it said it saved is there');
  stubStorage({ getItem: () => null, setItem: () => { throw new DOMException('full', 'QuotaExceededError'); } });
  assert.equal(saveEdit(loaded()), false);
  stubStorage({ getItem: () => null, setItem: () => { throw new Error('blocked'); } });
  assert.equal(saveEdit(loaded()), false);
  delete globalThis.localStorage;
  assert.equal(saveEdit(loaded()), false);
});

test('the build save key is never read or written', () => {
  const seen = [];
  stubStorage({ getItem: (k) => (seen.push(k), null), setItem: (k) => seen.push(k), removeItem: (k) => seen.push(k) });
  loadEdit();
  saveEdit(loaded());
  assert.ok(seen.length > 0 && seen.every((k) => k === EDIT_KEY));
  assert.equal(seen.includes('afeka-sched-v1'), false);
});
