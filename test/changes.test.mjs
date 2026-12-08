import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mini } from './fixtures/mini-data.mjs';
import { emptyEdit, loadSchedule, lessonsOf, datasetOf, normalizeEdit } from '../web/edit-state.js';
import { takeSnap, oldSaveSnap, changesSince, changeLine, prepareChanges, ackChanges, changesNoticeHtml,
  comparisonData, canceledGroups } from '../web/changes.js';
import { boardData, canceledRowsHtml, lessonMenuHtml } from '../web/ui-edit.js';
import { displayData } from '../web/edit-search.js';

const fixture = () => {
  const data = mini();
  const edit = loadSchedule(emptyEdit(), lessonsOf(['A1', 'B1', 'A1/1'], data), datasetOf(data), true);
  edit.snap = takeSnap(edit, data);
  return { data, edit };
};
const run = (edit, data) => changesSince(edit, data, {});

test('takeSnap owns only real registered groups, copies values and preserves missing ids', () => {
  const { edit, data } = fixture();
  edit.owned.push('fixed:A:0', 'A2', 'missing');
  const snap = takeSnap(edit, data);
  assert.equal(snap.at, data.fetchedAt);
  assert.equal('fixed:A:0' in snap.groups, false);
  assert.ok(snap.groups.missing);
  assert.notEqual(snap.groups.A1.meets[0], data.courses.A.groups[0].meetings[0]);
  assert.deepEqual(takeSnap({ ...edit, owned: ['B1'] }, data).groups, { B1: edit.snap.groups.B1 });
});

const cases = [
  ['moved', (d) => Object.assign(d.courses.A.groups[0].meetings[0], { day: 4, start: '12:00', end: '13:50' }),
    'שני 08:00–09:50 ← רביעי 12:00–13:50'],
  ['room', (d) => d.courses.A.groups[0].meetings[0].room = 'R2', 'חדר r ← R2'],
  ['lecturer', (d) => d.courses.A.groups[0].lecturer = 'New', 'מרצה L ← New'],
  ['exam', (d) => d.courses.A.groups[0].exams[0].date = '2027-02-05',
    'בחינה מועד 1: 04.02.2027 09:00 ← 05.02.2027 09:00'],
  ['exam', (d) => d.courses.A.groups[0].exams = [], 'בחינה מועד 1 הוסרה'],
  ['canceled', (d) => d.courses.A.groups.shift(), 'בוטלה'],
  ['courseGone', (d) => delete d.courses.A, 'הקורס לא מופיע יותר בנתונים']
];
for (const [kind, mutate, text] of cases) test(`compare ${kind}: ${text}`, () => {
  const { edit, data } = fixture();
  // Remove the linked tutorial from comparison so deleting the course is exactly one change.
  edit.owned = ['A1', 'B1'];
  const now = structuredClone(data);
  mutate(now);
  assert.deepEqual(run(edit, now), [{ gid: 'A1', course: 'A', kind, text }]);
});

test('order and duplicate meetings, full status and unknown metadata are silent', () => {
  const { edit, data } = fixture(), now = structuredClone(data);
  now.courses.A.groups[0].meetings.push({ ...now.courses.A.groups[0].meetings[0] });
  now.courses.A.groups[0].full = true;
  edit.snap.groups.A1.meets[0].room = '';
  edit.snap.groups.A1.lecturer = null;
  assert.deepEqual(run(edit, now), []);
});

test('duration-only changes are reported; meeting order is ignored', () => {
  const { edit, data } = fixture();
  const now = structuredClone(data);
  now.courses.A.groups[0].meetings[0].end = '09:00';
  assert.match(run(edit, now)[0].text, /09:50 ← שני 08:00–09:00/);
  edit.snap.groups.A1.meets.reverse();
  assert.deepEqual(run(edit, data), []);
});

test('new exam publication is silent but persisted and its later change is tracked', () => {
  const { edit, data } = fixture();
  edit.snap.groups.A1.exams = [];
  assert.deepEqual(run(edit, data), []);
  const next = normalizeEdit(JSON.parse(JSON.stringify(prepareChanges(edit, data, {}))));
  assert.equal(next.snap.groups.A1.exams.length, 1);
  assert.deepEqual(edit.snap.groups.A1.exams, []);
  const now = structuredClone(data);
  now.courses.A.groups[0].exams[0].time = '11:00';
  assert.equal(run(next, now)[0].kind, 'exam');
});

test('unregistered, null data and each dataset mismatch neither compare nor migrate', () => {
  const { edit, data } = fixture();
  for (const now of [null, { ...data, year: 2028 }, { ...data, semester: 'ב' },
    { ...data, program: 10 }, { ...data, startYear: 2025 }]) {
    assert.deepEqual(run(edit, now), []);
    assert.equal(prepareChanges(edit, now, {}), edit);
  }
  assert.deepEqual(run({ ...edit, registered: false }, data), []);
});

test('the default annual view compares the registered semester file, retaining dataset isolation', () => {
  const { edit, data } = fixture();
  const a = { data: { ...data, semester: 'שנה' }, state: {}, sem: { א: data } };
  assert.equal(comparisonData(edit, a), data);
  assert.equal(comparisonData(edit, { ...a, data: { ...a.data, program: 10 } }), null);
  assert.equal(comparisonData(edit, { ...a, data }), data);
});

test('data guard preserves snapshots and old saves; acknowledged missing groups stay silent', () => {
  const { edit, data } = fixture(), gone = { ...data, courses: {} };
  assert.deepEqual(run(edit, gone), []);
  assert.equal(prepareChanges(edit, gone, {}), edit);
  assert.equal(prepareChanges({ ...edit, snap: null }, gone, {}).snap, null);
  edit.snap.groups.A1.gone = true;
  const now = structuredClone(data);
  now.courses.A.groups.shift();
  assert.deepEqual(run(edit, now), []);
  edit.snap.groups.B1.gone = true;
  edit.snap.groups['A1/1'].gone = true;
  assert.deepEqual(run(edit, gone), []);
});

test('canceledGroups guards a missing dataset, retaining only acknowledged cancellations', () => {
  const { edit, data } = fixture();
  edit.owned = ['A1', 'B1'];
  const gone = { ...data, courses: {} };
  assert.deepEqual(canceledGroups(edit, gone, {}), []);
  assert.equal(canceledRowsHtml(edit, gone, {}), '');
  const dd = displayData(edit.baseline, gone);
  assert.doesNotMatch(lessonMenuHtml(edit, dd.data, 'fixed:A:0', {}), /הקבוצה בוטלה/);
  edit.snap.groups.A1.gone = true;
  assert.deepEqual(canceledGroups(edit, gone, {}), ['A1']);
  assert.match(canceledRowsHtml(edit, gone, {}), /הקבוצה בוטלה/);
  assert.match(lessonMenuHtml(edit, dd.data, 'fixed:A:0', {}), /הקבוצה בוטלה/);
  for (const now of [null, { ...gone, program: 10 }]) assert.deepEqual(canceledGroups(edit, now, {}), []);
  assert.deepEqual(canceledGroups({ ...edit, registered: false }, gone, {}), []);
});

test('canceledGroups reports one of two missing owned groups and uses state for dataset identity', () => {
  const { edit, data } = fixture();
  edit.owned = ['A1', 'B1'];
  const now = structuredClone(data);
  now.courses.A.groups.shift();
  delete now.program;
  delete now.startYear;
  const state = { program: data.program, startYear: data.startYear };
  assert.deepEqual(canceledGroups(edit, now, state), ['A1']);
  assert.match(canceledRowsHtml(edit, now, state), /הקבוצה בוטלה/);
  const dd = displayData(edit.baseline, now);
  assert.match(lessonMenuHtml(edit, dd.data, 'fixed:A:0', state), /הקבוצה בוטלה/);
  assert.deepEqual(canceledGroups(edit, now, { ...state, program: 10 }), []);
});

test('old save uses original hours, current metadata, and persists without changing lessons', () => {
  const { edit, data } = fixture();
  edit.snap = null;
  edit.original[0] = { ...edit.original[0], day: 4, start: '12:00' };
  const snap = oldSaveSnap(edit, data);
  assert.deepEqual(snap.groups.A1.meets, [{ day: 4, start: '12:00', end: '09:50', room: null }]);
  const next = prepareChanges(edit, data, {});
  assert.deepEqual(next.original, edit.original);
  assert.deepEqual(run(next, data).map((c) => c.kind), ['moved']);
  assert.equal(prepareChanges(next, data, {}), next);
  const now = structuredClone(data);
  now.courses.B.groups[0].lecturer = 'New';
  assert.equal(run(next, now).some((c) => c.kind === 'lecturer'), true);
});

test('old saves still report a missing group, and changeLine uses saved names and display labels', () => {
  const { edit, data } = fixture(), now = structuredClone(data);
  now.courses.A.groups.shift();
  const c = run({ ...edit, snap: null }, now)[0];
  assert.equal(c.kind, 'canceled');
  assert.equal(changeLine(c, edit, now), 'פיזיקה-מכניקה, הרצאה+תרגול A1: בוטלה');
});

test('ack updates moved lessons in place, keeps cancellations and survives reload and repeated ack', () => {
  const { edit, data } = fixture(), before = structuredClone(edit), now = structuredClone(data);
  now.courses.A.groups[0].meetings = [{ day: 4, start: '12:00', end: '13:00', room: 'r' },
    { day: 5, start: '12:00', end: '13:00', room: 'r' }];
  now.courses.B.groups = [];
  const next = ackChanges(edit, now, {});
  assert.deepEqual(edit, before);
  assert.deepEqual(run(next, now), []);
  assert.equal(next.snap.groups.B1.gone, true);
  assert.deepEqual(next.original.map((l) => l.group), ['A1', 'A1', 'B1', 'A1/1']);
  assert.deepEqual(next.original.slice(0, 2), lessonsOf(['A1'], now));
  assert.deepEqual(next.original, next.baseline);
  assert.deepEqual(next.original[2], edit.original[1]);
  assert.deepEqual(normalizeEdit(JSON.parse(JSON.stringify(next))).snap, next.snap);
  assert.deepEqual(ackChanges(next, now, {}), next);
  assert.deepEqual(run(normalizeEdit(JSON.parse(JSON.stringify(next))), now), []);
});

test('ack never overwrites a planned baseline swap or acknowledges a guarded dataset', () => {
  const { edit, data } = fixture(), now = structuredClone(data);
  edit.baseline = lessonsOf(['A2', 'B1', 'A1/1'], data);
  now.courses.A.groups[0].meetings[0].day = 5;
  const next = ackChanges(edit, now, {});
  assert.deepEqual(next.baseline, edit.baseline);
  assert.equal(next.original[0].day, 5);
  for (const invalid of [null, { ...data, courses: {} }, { ...data, program: 10 }])
    assert.deepEqual(ackChanges(edit, invalid, {}), edit);
  assert.deepEqual(ackChanges({ ...edit, registered: false }, now, {}), { ...edit, registered: false });
});

test('notice: exact titles, actions, status, escaped text and Israeli update date', () => {
  const { edit, data } = fixture();
  data.fetchedAt = '2026-12-02T23:30:00Z'; // already 3/12 in Israel
  edit.original[0].name = '<כימיה>';
  const change = { gid: 'A1', course: 'A', kind: 'canceled', text: 'בוטלה' };
  const html = changesNoticeHtml([change], edit, data);
  for (const text of ['השתנה דבר אחד בקבוצות שלך', 'role="status"', 'data-act="changesSeen"', 'ראיתי',
    'data-act="changesHide"', 'aria-label="סגור הודעה"', 'נתונים עודכנו ב-3/12', 'data-act="changesOther"', '&lt;כימיה&gt;'])
    assert.ok(html.includes(text), text);
  assert.equal(html.includes('<כימיה>'), false);
  assert.match(changesNoticeHtml([change, change], edit, data), /השתנו 2 דברים בקבוצות שלך/);
  assert.doesNotMatch(changesNoticeHtml([{ ...change, kind: 'courseGone' }], edit, data), /changesOther/);
  assert.equal(changesNoticeHtml([], edit, data), '');
  assert.doesNotMatch(changesNoticeHtml([change], edit, { ...data, fetchedAt: 'bad' }), /NaN|נתונים עודכנו/);
});

test('board projects saved hours until ack without changing solver data or planned groups', () => {
  const { edit, data } = fixture(), now = structuredClone(data);
  now.courses.A.groups[0].meetings[0].day = 5;
  const before = structuredClone(now);
  const projected = boardData(edit.baseline, now);
  assert.equal(projected.courses.A.groups[0].meetings[0].day, 2);
  const next = ackChanges(edit, now, {});
  assert.equal(boardData(next.baseline, now).courses.A.groups[0].meetings[0].day, 5);
  const proposal = lessonsOf(['A2', 'B1'], now);
  assert.deepEqual(boardData(proposal, now).courses.A.groups[1].meetings, now.courses.A.groups[1].meetings);
  assert.deepEqual(now, before);
});

test('canceled owned course has a visible row and synthetic block menu, until swapped or removed', () => {
  const { edit, data } = fixture(), now = structuredClone(data);
  now.courses.A.groups.shift();
  const html = canceledRowsHtml(edit, now);
  assert.match(html, /הקבוצה בוטלה/);
  assert.match(html, /data-ed="others" data-course="A"/);
  const dd = displayData(edit.baseline, now);
  assert.match(lessonMenuHtml(edit, dd.data, 'fixed:A:0'), /הקבוצה בוטלה/);
  assert.match(canceledRowsHtml(ackChanges(edit, now, {}), now), /הקבוצה בוטלה/);
  assert.equal(canceledRowsHtml({ ...edit, swaps: { A: ['A2'] } }, now), '');
  assert.equal(canceledRowsHtml({ ...edit, removed: ['A'] }, now), '');
  assert.equal(canceledRowsHtml({ ...edit, baseline: lessonsOf(['A2', 'B1'], now) }, now), '');
  delete now.courses.A;
  assert.doesNotMatch(canceledRowsHtml(edit, now), /data-ed="others"/);
});
