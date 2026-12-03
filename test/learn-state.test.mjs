import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { emptyEdit, datasetOf, lessonsOf, loadSchedule, forgetEdit, editMoved, EDIT_KEY } from '../web/edit-state.js';
import { selectLearnSource, emptyLearn, needFor, buildStudyModel, examOptions, deferCost } from '../web/learn-state.js';

const real = (sem = 1) => JSON.parse(readFileSync(new URL(`./fixtures/real/2027-${sem}/30-2026.json`, import.meta.url), 'utf8'));
const record = () => ({ program: 30, startYear: 2026, passed: [], failed: {}, exempt: [], profile: { year: 2 } });
const exam = (moed, date, time = '09:00') => ({ kind: 'בחינה', moed, date, time });
const ids = ['30003', '30110'];
function fixture(count = 1) {
  const data = real(), courses = ids.slice(0, count), groups = courses.map(id => data.courses[id].groups[0].id);
  courses.forEach((id, i) => { data.courses[id].groups[0].exams = [exam(1, `2027-01-${29 + i}`), exam(2, `2027-02-0${2 + i}`)]; });
  const state = record(), part = { data, dataset: datasetOf(data, state), res: { courses, groups } };
  const app = { data, sem: { 'א': data, 'ב': real(2) }, state };
  const source = selectLearnSource(app, emptyEdit(), [part]);
  return { app, part, source, st: emptyLearn(source, '2027-01-09') };
}
const periodsOn = (input, date) => input.days.find(d => d.date === date)?.periods;
const choice = (st, id, patch) => { Object.assign(st.choices[id], patch); };
const block = (id, date, period, extra = {}) => ({ id, course: ids[0], date, period, kind: 'main', done: false, fixed: false, ...extra });

test('registered original wins over build and unsaved proposals', () => {
  const { app, part } = fixture(2), [c, other] = ids;
  const registered = loadSchedule(emptyEdit(), lessonsOf([part.res.groups[0]], app.data), part.dataset, true);
  registered.baseline = lessonsOf([part.res.groups[1]], app.data);
  registered.swaps = { [c]: [part.res.groups[1]] };
  registered.draft = { rows: [{ chosen: part.res.groups[1] }] };
  registered.slots = [{ name: 'alternative', lessons: registered.baseline }];
  const before = structuredClone(registered);
  const src = selectLearnSource(app, registered, [part]);
  assert.equal(src.kind, 'registered');
  assert.deepEqual(src.courses.map(c => c.id), [c]);
  assert.equal(src.courses[0].exams.a.date, '2027-01-29');
  assert.deepEqual(registered, before, 'projection is pure');
  for (const [field, value] of [['year', 2028], ['program', 32], ['startYear', 2025], ['sem', 'ב']]) {
    assert.equal(selectLearnSource(app, { ...registered, dataset: { ...registered.dataset, [field]: value } }, [part]).kind, 'build');
  }
  assert.equal(selectLearnSource(app, { ...registered, registered: false }, [part]).kind, 'build');
  assert.deepEqual(selectLearnSource(app, emptyEdit(), []).courses, []);
  assert.equal(selectLearnSource(app, emptyEdit(), []).kind, 'none');
  const changed = structuredClone(part);
  changed.res = { courses: [other], groups: [part.res.groups[1]] };
  assert.equal(selectLearnSource(app, emptyEdit(), [changed]).key, selectLearnSource(app, emptyEdit(), [part]).key);
  assert.deepEqual(selectLearnSource(app, emptyEdit(), [changed]).courses.map(c => c.id), [other]);
});

test('annual registered source uses its semester data', () => {
  const { app, part } = fixture(), c = app.data.courses[ids[0]], tutorial = c.groups.find(g => !g.primary);
  assert.ok(tutorial);
  tutorial.exams = structuredClone(c.groups[0].exams);
  const edit = loadSchedule(emptyEdit(), lessonsOf([c.groups[0].id, tutorial.id], app.data), part.dataset, true);
  edit.snap = { at: '', groups: { [c.groups[0].id]: { exams: [exam(1, '2027-01-01')] } } };
  const annual = structuredClone(app.data);
  annual.semester = 'שנה';
  annual.courses[ids[0]].groups.forEach(g => { g.exams = [exam(1, '2027-04-01')]; });
  const src = selectLearnSource({ ...app, data: annual }, edit, [part]);
  assert.equal(src.kind, 'registered');
  assert.equal(src.parts[0].data, app.sem['א']);
  assert.equal(src.courses[0].exams.a.date, '2027-01-29');
  assert.equal(examOptions(src, emptyLearn(src, '2027-01-09'), '2027-01-09').length, 2);
  assert.equal(selectLearnSource({ ...app, data: annual, sem: {} }, edit, [part]).kind, 'build');
});

test('real exam shape retains numeric sittings and nullable time', () => {
  for (const [a, b] of [[1, 2], ['1', '2'], ['א', 'ב']]) {
    const { app, part } = fixture();
    app.data.courses[ids[0]].groups[0].exams = [
      exam(a, '2027-01-29', null), exam(b, '2027-02-02'),
      { ...exam(a, '2027-01-20'), kind: 'הגשה' }, exam(3, '2027-01-21')
    ];
    const src = selectLearnSource(app, emptyEdit(), [part]);
    assert.deepEqual(src.courses[0].exams.a, { kind: 'בחינה', moed: 'a', date: '2027-01-29', time: null });
    assert.equal(src.courses[0].exams.b.moed, 'b');
  }
  for (const invalid of ['2027-02-29', '2027-02-30', '2027-13-01', '', null, '29/01/2027']) {
    const { app, part } = fixture();
    app.data.courses[ids[0]].groups[0].exams = [exam(1, invalid), exam(null, '2027-01-29'), exam(2, '2027-02-02')];
    const src = selectLearnSource(app, emptyEdit(), [part]), st = emptyLearn(src, '2027-01-09');
    assert.equal(st.choices[ids[0]].choice, 'a');
    assert.equal(st.choices[ids[0]].examDate, null);
    assert.equal(examOptions(src, st, st.start)[0].exam, null);
    assert.equal(examOptions(src, st, st.start)[0].freeDays, null);
    assert.deepEqual(buildStudyModel(src, st, st.start).input.courses, []);
  }
});

test('schedule without exams is not a missing schedule', () => {
  const { app, part } = fixture(2);
  part.res.groups.forEach((g, i) => { app.data.courses[ids[i]].groups[0].exams = []; });
  const src = selectLearnSource(app, emptyEdit(), [part]), st = emptyLearn(src, '2027-01-09');
  assert.equal(src.kind, 'build');
  const model = buildStudyModel(src, st, st.start);
  assert.deepEqual(model.withoutExam, ids);
  assert.deepEqual(model.input.courses, []);
  assert.deepEqual(model.input.days, []);
  assert.deepEqual(model.missingInfo, []);
  const none = selectLearnSource(app, emptyEdit(), []);
  assert.deepEqual(buildStudyModel(none, emptyLearn(none, st.start), st.start).input.days, []);
  const one = fixture();
  assert.equal(buildStudyModel(one.source, one.st, one.st.start).input.courses.length, 1);
  choice(one.st, ids[0], { choice: 'defer' });
  assert.deepEqual(buildStudyModel(one.source, one.st, one.st.start).input.days, []);
  const unknown = fixture();
  unknown.app.data.year = 2030;
  const us = selectLearnSource(unknown.app, emptyEdit(), [unknown.part]);
  assert.equal(us.courses[0].teachingEnd, null);
  const m = buildStudyModel(us, emptyLearn(us, st.start), st.start);
  assert.ok(m.missingInfo.includes(ids[0]));
  assert.deepEqual(m.input.days, []);
});

test('declared exams with unknown dates require missing information', () => {
  for (const dates of [[null, null], [undefined, '2027-02-30'], ['', '29/01/2027']]) {
    const { app, part } = fixture(2);
    app.data.courses[ids[0]].groups[0].exams = dates.map((date, i) => exam(i + 1, date));
    app.data.courses[ids[1]].groups[0].exams = [];
    const src = selectLearnSource(app, emptyEdit(), [part]), st = emptyLearn(src, '2027-01-09');
    assert.deepEqual(src.courses[0].exams, { a: null, b: null });
    const model = buildStudyModel(src, st, st.start);
    assert.deepEqual(model.missingInfo, [ids[0]]);
    assert.deepEqual(model.withoutExam, [ids[1]]);
    assert.deepEqual(model.input.courses, []);
    assert.deepEqual(model.input.days, []);
  }
});

test('needFor rounds readiness multipliers and preserves unknown credits', () => {
  for (const [readiness, target] of [['mastered', 3], ['partial', 5], ['from-scratch', 8]]) {
    assert.equal(needFor(2.5, readiness), target);
    assert.equal(needFor(null, readiness), null);
    assert.equal(needFor(0, readiness), 0);
  }
});

test('explicit targets are preserved and readiness controls releases', () => {
  const { source } = fixture();
  for (const [readiness, target, release] of [['mastered', 3, '2027-01-23'], ['partial', 5, '2027-01-09'], ['from-scratch', 8, '2027-01-09']]) {
    const st = emptyLearn(source, '2027-01-01');
    assert.equal(st.start, '2027-01-01');
    assert.equal(st.choices[ids[0]].target, 5);
    choice(st, ids[0], { readiness, target });
    const { input } = buildStudyModel(source, st, '2027-01-01');
    assert.equal(input.courses[0].target, target);
    assert.equal(input.courses[0].release, release);
    assert.equal(input.courses[0].code, ids[0]);
    st.start = '2027-01-25';
    const later = buildStudyModel(source, st, '2027-01-01').input;
    assert.equal(later.start, st.start);
    assert.ok(later.days.every(d => d.date >= st.start));
    assert.ok(later.courses[0].release >= st.start);
    assert.equal(buildStudyModel(source, st, '2027-01-26').input.start, '2027-01-26');
  }
});

test('same date clashes despite different times', () => {
  const f = fixture(2), [a, b] = f.source.courses;
  a.exams.b.date = a.exams.a.date;
  b.exams.a.date = a.exams.a.date;
  b.exams.a.time = '16:00';
  let opts = examOptions(f.source, f.st, f.st.start);
  assert.deepEqual(opts.filter(o => o.course === a.id).map(o => o.clashes), [[b.id], [b.id]]);
  b.exams.a.time = null;
  assert.deepEqual(examOptions(f.source, f.st, f.st.start)[0].clashes, [b.id]);
  choice(f.st, b.id, { choice: 'b' });
  opts = examOptions(f.source, f.st, f.st.start);
  assert.deepEqual(opts[0].clashes, []);
  assert.deepEqual(opts.find(o => o.course === b.id && o.moed === 'a').clashes, [a.id]);
  assert.deepEqual(opts.find(o => o.course === b.id && o.moed === 'b').clashes, []);
});

test('free days are dates rather than blocks', () => {
  const f = fixture(2);
  f.st.start = '2027-01-23';
  f.source.courses[1].exams.a.date = '2027-01-25';
  const get = () => examOptions(f.source, f.st, f.st.start).find(o => o.course === ids[0] && o.moed === 'a').freeDays;
  assert.equal(get(), 3, 'Jan 26/27/28, after the other selected exam');
  f.st.locks = [{ date: '2027-01-27', blocks: [] }];
  assert.equal(get(), 2, 'a fully empty locked date is unavailable');
  f.st.locks[0].blocks = [block('b1', '2027-01-27', 'afternoon')];
  assert.equal(get(), 2, 'a locked assignment does not reopen the date for new study');
  f.st.locks = [];
  f.st.blocks = [block('b2', '2027-01-27', 'morning', { fixed: true })];
  assert.equal(get(), 3, 'a single fixed move leaves other periods usable');
  f.st.blocks = [];
  f.st.capacity.ordinary = 0;
  assert.equal(get(), 0);
  f.st.capacity.ordinary = 3;
  f.source.courses[1].exams.a.date = '2027-02-01';
  f.st.locks = [];
  assert.equal(get(), 5, 'Jan 24..28; later selected exams do not move the lower bound');
  f.st.saturday = true;
  assert.equal(get(), 6, 'Jan 23 is one evening, counted once');
  f.st.start = '2027-01-27';
  assert.equal(get(), 2);
});

test('calendar uses semester teaching dates, off dates, and conservative capacities', () => {
  const f = fixture();
  f.st.saturday = true;
  f.st.capacity.teaching = 3;
  let input = buildStudyModel(f.source, f.st, f.st.start).input;
  assert.deepEqual(periodsOn(input, '2027-01-11'), ['evening']);
  assert.deepEqual(periodsOn(input, '2027-01-22'), ['evening']);
  assert.deepEqual(periodsOn(input, '2027-01-23'), ['evening']);
  assert.deepEqual(periodsOn(input, '2027-01-24'), ['morning', 'afternoon', 'evening']);
  assert.deepEqual(periodsOn(input, '2027-01-29'), [], 'exam beats Friday capacity');
  f.source.courses[0].exams.a.date = '2027-01-27';
  f.source.courses[0].exams.b.date = '2027-02-02';
  const second = fixture(2).source.courses[1];
  f.source.courses.push(second);
  f.st.choices[second.id] = { ...f.st.choices[ids[0]], examDate: second.exams.a.date };
  input = buildStudyModel(f.source, f.st, f.st.start).input;
  assert.deepEqual(periodsOn(input, '2027-01-28'), ['afternoon', 'evening']);
  assert.deepEqual(periodsOn(input, '2027-01-29'), ['morning', 'afternoon']);
  const b = real(2), id = ids[0];
  b.courses[id].groups[0].exams = [exam(1, '2027-06-30')];
  const src = selectLearnSource({ ...f.app, data: b }, emptyEdit(), [{ data: b, dataset: datasetOf(b), res: { courses: [id], groups: [b.courses[id].groups[0].id] } }]);
  const st = emptyLearn(src, '2027-06-10');
  input = buildStudyModel(src, st, st.start).input;
  assert.equal(input.courses[0].release, '2027-06-12');
  assert.deepEqual(periodsOn(input, '2027-06-10'), ['evening'], 'holidays do not open three-block days before teaching ends');
  assert.deepEqual(periodsOn(input, '2027-06-14'), ['evening']);
  st.capacity.ordinary = 0;
  input = buildStudyModel(src, st, st.start).input;
  assert.deepEqual(periodsOn(input, '2027-06-10'), [], 'off dates use the available non-teaching capacity');
  assert.deepEqual(periodsOn(input, '2027-06-14'), ['evening']);
});

test('model preserves completed occupancy and fixed assignments once', () => {
  const f = fixture();
  const done = block('b1', '2027-01-24', 'morning', { done: true, fixed: true });
  const fixed = block('b2', '2027-01-25', 'afternoon', { fixed: true });
  f.st.start = '2027-01-24';
  f.st.blocks = [done, fixed, block('b3', '2027-01-23', 'evening')];
  f.st.locks = [{ date: '2027-01-24', blocks: [done] }, { date: '2027-01-25', blocks: [fixed] }];
  const before = structuredClone(f.st), { input } = buildStudyModel(f.source, f.st, f.st.start);
  assert.deepEqual(input.history.map(b => b.id), ['b1']);
  assert.deepEqual(input.fixed.map(b => b.id), ['b2']);
  assert.deepEqual(input.days.find(d => d.date === '2027-01-24').unavailable, ['morning', 'afternoon', 'evening']);
  assert.deepEqual(input.days.find(d => d.date === '2027-01-25').unavailable, ['morning', 'evening']);
  assert.deepEqual(f.st, before);
  choice(f.st, ids[0], { choice: 'defer' });
  const deferred = buildStudyModel(f.source, f.st, f.st.start).input;
  assert.deepEqual(deferred.history.map(b => b.id), ['b1'], 'deferral preserves completed history');
  assert.deepEqual(deferred.days, []);
  assert.deepEqual(deferred.fixed, []);
});

test('imported courses survive unknown groups while vanished current courses are filtered', () => {
  const f = fixture();
  const edit = loadSchedule(emptyEdit(), lessonsOf(f.part.res.groups, f.app.data), f.part.dataset, true);
  edit.original.push({ course: 'import', name: 'Imported', group: null, type: 'הרצאה', day: 1, start: '09:00', end: '10:00' });
  delete f.app.data.courses[ids[0]];
  const src = selectLearnSource(f.app, edit, []);
  assert.deepEqual(src.courses.map(c => c.id), ['import']);
  assert.equal(src.courses[0].credits, null);
  assert.deepEqual(buildStudyModel(src, emptyLearn(src, '2027-01-09'), '2027-01-09').withoutExam, ['import']);
});

test('unknown credits need an explicit target and never become zero', () => {
  const f = fixture();
  f.source.courses[0].credits = null;
  const st = emptyLearn(f.source, '2027-01-09');
  assert.equal(st.choices[ids[0]].target, null);
  assert.ok(buildStudyModel(f.source, st, st.start).missingInfo.includes(ids[0]));
  choice(st, ids[0], { target: 4 });
  assert.equal(buildStudyModel(f.source, st, st.start).input.courses[0].target, 4);
});

test('defer respects OR prerequisites and next-semester offering', () => {
  const f = fixture(2), next = real(2), [c, other] = ids;
  const req = (...ids) => ({ kind: 'קדם', anyOf: ids.map(id => ({ id, name: id })) });
  const nextCourse = (name, prereqs, offered = true) => ({ name, offered, prereqs, groups: [], credits: 2 });
  next.courses = {
    direct: nextCourse('Direct', [req(c), req(c)]),
    alternative: nextCourse('Alternative', [req(c, other)]),
    exempt: nextCourse('English alternative', [req(c, '6000')]),
    parallel: nextCourse('Parallel', [{ ...req(c), kind: 'מקביל' }]),
    blocked: nextCourse('Another blocker', [req(c), req('unpassed')]),
    transitive: nextCourse('Transitive', [req('direct')]),
    absent: nextCourse('Not offered', [req(c)], false),
    [c]: nextCourse('C again', [])
  };
  const rec = record();
  rec.profile.amirnet = 85;
  const before = structuredClone(rec);
  const cost = deferCost(f.source, f.st, c, next, [next], rec);
  assert.equal(cost.credits, 2.5);
  assert.deepEqual(cost.dependents.map(c => c.id), ['direct', 'blocked']);
  assert.deepEqual(cost.offeredAgain, { year: 2027, semester: 'ב' });
  assert.deepEqual(rec, before);
  choice(f.st, other, { choice: 'defer' });
  assert.ok(deferCost(f.source, f.st, c, next, [], rec).dependents.some(c => c.id === 'alternative'));
});

test('unknown future stays unknown', () => {
  const f = fixture();
  f.source.courses[0].credits = null;
  assert.deepEqual(deferCost(f.source, f.st, ids[0], null, [], record()), { credits: null, dependents: null, offeredAgain: null });
  const later = real(2);
  later.year = 2028;
  const next = real(2);
  next.courses[ids[0]].offered = false;
  assert.deepEqual(deferCost(f.source, f.st, ids[0], next, [later, f.app.data, next], record()).offeredAgain, { year: 2028, semester: 'ב' });
  assert.equal(deferCost(f.source, f.st, ids[0], next, [next], record()).offeredAgain, null);
});

test('omitted edit uses peekEdit without taking ownership', () => {
  const f = fixture(2), previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const registration = i => JSON.stringify(loadSchedule(emptyEdit(),
    lessonsOf([f.part.res.groups[i]], f.app.data), f.part.dataset, true));
  let stored = registration(0);
  forgetEdit();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => { assert.equal(key, EDIT_KEY); return stored; }
  } });
  try {
    const first = selectLearnSource(f.app, undefined, []);
    assert.equal(first.kind, 'registered');
    assert.deepEqual(first.courses.map(c => c.id), [ids[0]]);
    assert.equal(editMoved(), false);
    stored = registration(1);
    assert.equal(editMoved(), false);
    const second = selectLearnSource(f.app, undefined, []);
    assert.equal(second.kind, 'registered');
    assert.deepEqual(second.courses.map(c => c.id), [ids[1]]);
    assert.equal(editMoved(), false);
  } finally {
    forgetEdit();
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
    else delete globalThis.localStorage;
  }
});
