import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { emptyEdit, datasetOf, lessonsOf, loadSchedule, forgetEdit, editMoved, EDIT_KEY } from '../web/edit-state.js';
import { selectLearnSource, emptyLearn, needFor, buildStudyModel, examOptions, deferCost } from '../web/learn-state.js';
import * as learn from '../web/learn-state.js';
import { add, planStudy } from '../web/learn-engine.js';
import { clearSaved } from '../web/app.js';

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

test('a pick of the build page reads its schedule even with a registered one', () => {
  const { app, part } = fixture(2), [c, other] = ids;
  const registered = loadSchedule(emptyEdit(), lessonsOf([part.res.groups[0]], app.data), part.dataset, true);
  const build = structuredClone(part);
  build.res = { courses: [other], groups: [part.res.groups[1]] };
  const reg = selectLearnSource(app, registered, [build]);
  assert.equal(reg.kind, 'registered');
  assert.equal(reg.registeredOk, true);
  assert.deepEqual(reg.courses.map(x => x.id), [c]);
  const picked = selectLearnSource(app, registered, [build], 'build');
  assert.equal(picked.kind, 'build');
  assert.equal(picked.registeredOk, true, 'the registered one can still be picked back');
  assert.deepEqual(picked.courses.map(x => x.id), [other]);
  assert.equal(picked.key, reg.key, 'one progress namespace for the dataset');
  // The build search has no result yet: nothing, not the registered schedule under the build page's name.
  assert.equal(selectLearnSource(app, registered, [], 'build').kind, 'none');
  assert.equal(selectLearnSource(app, emptyEdit(), [build], 'registered').kind, 'build');
  assert.equal(selectLearnSource(app, emptyEdit(), [build]).registeredOk, false);
});

test('the page pick is stored and read back, junk is no pick', t => {
  const store = new Map();
  storage(t, { value: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) } });
  assert.equal(learn.loadLearnFrom(), null);
  learn.saveLearnFrom('build');
  assert.equal(store.get(learn.LEARN_FROM_KEY), 'build');
  assert.equal(learn.loadLearnFrom(), 'build');
  store.set(learn.LEARN_FROM_KEY, 'edit');
  assert.equal(learn.loadLearnFrom(), null);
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

// Task 3: persisted progress and edit-to-engine contracts.
const today = '2027-01-24';
const planned = (count = 1) => {
  const f = fixture(count);
  f.st.start = today;
  return { ...f, ...learn.replanLearn(f.st, f.source, today) };
};
const act = (f, action, date = today) => learn.editLearn(f.state, f.source, f.result, action, date);
const frozen = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); }
  return value;
};
function storage(t, descriptor) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, ...descriptor });
  t.after(() => before ? Object.defineProperty(globalThis, 'localStorage', before) : delete globalThis.localStorage);
}

test('removed course drops marks and lock entries', () => {
  const f = fixture(2), [c, other] = ids;
  f.st.blocks = [block('b1', '2027-01-24', 'morning', { done: true }),
    block('b2', '2027-01-25', 'morning'), block('b3', '2027-01-24', 'afternoon', { course: other, done: true }),
    block('b4', '2027-01-26', 'morning', { course: other }), block('b5', '2027-01-27', 'morning')];
  f.st.locks = [{ date: '2027-01-25', blocks: [f.st.blocks[1]] },
    { date: '2027-01-26', blocks: [f.st.blocks[3]] }, { date: '2027-01-28', blocks: [] }];
  f.source.courses = f.source.courses.filter(course => course.id !== c);
  const state = learn.normalizeLearn(f.st, f.source, today);
  assert.deepEqual(Object.keys(state.choices), [other]);
  assert.deepEqual(state.blocks.map(b => b.id), ['b3', 'b4']);
  assert.deepEqual(state.locks.map(l => l.date), ['2027-01-26', '2027-01-28']);
  const next = learn.replanLearn(state, f.source, today);
  assert.ok(next.state.blocks.every(b => b.course === other));
  assert.ok(next.state.blocks.some(b => b.id === 'b3' && b.done));
});

test('earlier exam retains done but removes illegal locks', () => {
  const f = fixture();
  f.st.blocks = [block('b1', '2027-02-01', 'morning', { done: true }),
    block('b2', '2027-01-28', 'morning', { fixed: true }), block('b3', '2027-01-25', 'morning')];
  f.st.locks = [{ date: '2027-01-28', blocks: [f.st.blocks[1]] }, { date: '2027-01-25', blocks: [f.st.blocks[2]] }];
  // A registered group switch changes the projected date but keeps the dataset key.
  const edit = loadSchedule(emptyEdit(), lessonsOf(f.part.res.groups, f.app.data), f.part.dataset, true);
  f.app.data.courses[ids[0]].groups[0].exams[0].date = '2027-01-27';
  f.source = selectLearnSource(f.app, edit, []);
  const n = learn.replanLearn(f.st, f.source, today);
  assert.equal(n.state.choices[ids[0]].examDate, '2027-01-27');
  assert.ok(n.state.blocks.some(b => b.id === 'b1' && b.done));
  assert.ok(!n.state.blocks.some(b => b.id === 'b2'));
  assert.deepEqual(n.state.locks.map(l => l.date), ['2027-01-25']);
  assert.equal(n.result.metrics[0].target, 5);
  const b = learn.editLearn(n.state, f.source, n.result, { type: 'choice', course: ids[0], choice: 'b' }, today);
  assert.equal(b.state.choices[ids[0]].examDate, '2027-02-02');
  assert.deepEqual(b.state.locks, n.state.locks);
  const a = learn.editLearn(b.state, f.source, b.result, { type: 'choice', course: ids[0], choice: 'a' }, today);
  assert.ok(a.state.blocks.some(b => b.id === 'b1'));
  assert.ok(a.state.blocks.filter(b => !b.done).every(b => b.date < '2027-01-27'));
});

test('bad storage and unknown versions clean start without throwing', t => {
  const f = fixture(), clean = emptyLearn(f.source, today);
  const corruptions = [null, [], {}, { ...f.st, v: 2 },
    ...[
      s => { s.start = '2027-02-30'; }, s => { s.saturday = 1; }, s => { s.serial = -1; },
      s => { s.view = 'tiles'; }, s => { s.capacity.ordinary = 4; }, s => { s.capacity.friday = 4; },
      s => { s.choices[ids[0]].target = -1; }, s => { s.choices[ids[0]].target = 1.5; },
      s => { s.choices[ids[0]].target = 2001; }, s => { s.choices[ids[0]].target = Infinity; },
      s => { s.choices[ids[0]].choice = 'toString'; }, s => { delete s.choices[ids[0]].readiness; },
      s => { s.choices = Object.create({ [ids[0]]: s.choices[ids[0]] }); },
      s => { s.blocks = [block('b1', today, 'night')]; },
      s => { s.blocks = [block('b1', '2027-02-30', 'morning')]; },
      s => { s.blocks = [block('b1', today, 'morning', { done: 1 })]; },
      s => { s.blocks = [block('b1', today, 'morning'), block('b1', today, 'afternoon')]; },
      s => { s.blocks = [block('b1', today, 'morning'), block('b2', today, 'morning')]; },
      s => { s.locks = [{ date: today, blocks: null }]; },
      s => { s.locks = [{ date: today, blocks: [block('b1', '2027-01-25', 'morning')] }]; },
      s => { s.blocks = [block('b1', today, 'morning')]; s.locks = [{ date: today, blocks: [block('b1', today, 'afternoon')] }]; },
      s => { s.locks = [{ date: today, blocks: [] }, { date: today, blocks: [] }]; },
      s => { s.choices = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [i, s.choices[ids[0]]])); },
      s => { s.blocks = Array(2001).fill(block('b1', today, 'morning')); },
      s => { s.locks = Array(731).fill({ date: today, blocks: [] }); }
    ].map(change => { const s = structuredClone(f.st); change(s); return s; })];
  for (const raw of corruptions) assert.deepEqual(learn.normalizeLearn(raw, f.source, today), clean);
  let saved = '{broken';
  storage(t, { value: { getItem: () => saved } });
  for (const raw of ['{broken', 'null', '[]', '{"v":2}']) {
    saved = raw;
    assert.deepEqual(learn.loadLearn(f.source, today), clean);
  }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw Error('blocked'); } });
  assert.deepEqual(learn.loadLearn(f.source, today), clean);
  assert.equal(learn.saveLearn(f.st), false);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem() { throw Error('blocked'); }, setItem() { throw Error('full'); }
  } });
  assert.deepEqual(learn.loadLearn(f.source, today), clean);
  assert.equal(learn.saveLearn(f.st), false);
});

test('different dataset cannot borrow progress', () => {
  const f = fixture();
  f.st.blocks = [block('b1', today, 'morning', { done: true }), block('b2', '2027-01-25', 'morning', { fixed: true })];
  f.st.locks = [{ date: '2027-01-25', blocks: [f.st.blocks[1]] }];
  for (const [field, value] of [['program', 32], ['startYear', 2025], ['year', 2028], ['sem', 'ב']]) {
    const part = { ...f.part, dataset: { ...f.part.dataset, [field]: value } };
    part.data = { ...part.data, [field === 'sem' ? 'semester' : field]: value };
    const source = selectLearnSource(f.app, emptyEdit(), [part]);
    assert.notEqual(source.key, f.source.key);
    assert.deepEqual(learn.normalizeLearn(f.st, source, today), emptyLearn(source, today));
  }
  const r = learn.replanLearn(f.st, f.source, today);
  const d = learn.editLearn(r.state, f.source, r.result, { type: 'choice', course: ids[0], choice: 'defer' }, today);
  assert.deepEqual(d.state.blocks.map(b => b.id), ['b1']);
  assert.deepEqual(d.state.locks, []);
  assert.equal(d.result.missing, 0);
  const a = learn.editLearn(d.state, f.source, d.result, { type: 'choice', course: ids[0], choice: 'a' }, today);
  assert.ok(a.state.blocks.some(b => b.id === 'b1' && b.done));
  assert.equal(a.result.metrics[0].planned, 5);
});

test('done plus lock reduces need and capacity exactly once', () => {
  const f = fixture();
  f.st.blocks = [block('b1', today, 'morning', { done: true }), block('b2', '2027-01-25', 'morning')];
  f.st.locks = [{ date: today, blocks: [f.st.blocks[0]] }, { date: '2027-01-25', blocks: [f.st.blocks[1]] }];
  const r = learn.replanLearn(f.st, f.source, today);
  assert.equal(r.result.metrics[0].planned, 5);
  assert.equal(r.state.blocks.filter(b => b.course === ids[0]).length, 5);
  assert.ok(!r.result.slots.some(s => s.date === today));
  assert.deepEqual(r.result.slots.filter(s => s.date === '2027-01-25').map(s => s.period), ['morning']);
  assert.deepEqual(buildStudyModel(f.source, r.state, today).input.days.find(d => d.date === today).periods, ['morning', 'afternoon', 'evening']);
  const unlocked = learn.editLearn(r.state, f.source, r.result, { type: 'lock', date: today, on: false }, today);
  assert.ok(unlocked.state.blocks.find(b => b.id === 'b1').done);
  assert.ok(unlocked.result.slots.some(s => s.date === today && s.period === 'afternoon'));
  const undone = learn.editLearn(unlocked.state, f.source, unlocked.result, { type: 'done', id: 'b1', on: false }, today);
  assert.equal(undone.state.blocks.filter(b => b.done).length, 0);
  assert.equal(undone.result.metrics[0].planned, 5);
  assert.equal(buildStudyModel(f.source, undone.state, today).input.history.length, 0);
});

test('invalid move leaves state intact', () => {
  const f = planned(2), b = f.state.blocks[0];
  const occupied = f.state.blocks.find(x => x.id !== b.id);
  const locked = act(f, { type: 'lock', date: '2027-01-27', on: true });
  for (const action of [
    { type: 'move', id: b.id, date: occupied.date, period: occupied.period },
    { type: 'move', id: b.id, date: '2027-01-29', period: 'morning' },
    { type: 'move', id: b.id, date: '2027-01-08', period: 'evening' },
    { type: 'move', id: b.id, date: '2027-02-02', period: 'morning' },
    { type: 'move', id: b.id, date: '2027-01-26', period: 'night' },
    { type: 'move', id: 'unknown', date: '2027-01-26', period: 'morning' },
    { type: 'choice', course: 'toString', choice: 'a' }
  ]) {
    const r = act(f, action);
    assert.ok(r.error);
    assert.equal(r.state, f.state);
    assert.equal(r.result, f.result);
  }
  const r = learn.editLearn(locked.state, f.source, locked.result,
    { type: 'move', id: b.id, date: '2027-01-27', period: 'evening' }, today);
  assert.ok(r.error);
  assert.equal(r.state, locked.state);
  const teaching = fixture();
  const p = learn.replanLearn(teaching.st, teaching.source, teaching.st.start);
  assert.ok(learn.editLearn(p.state, teaching.source, p.result,
    { type: 'move', id: p.state.blocks[0].id, date: '2027-01-11', period: 'morning' }, teaching.st.start).error);
});

test('retake keeps history and starts today', () => {
  const f = fixture();
  f.st.start = '2027-02-01';
  f.st.blocks = ['morning', 'afternoon', 'evening'].map((p, i) => block(`b${i + 1}`, '2027-01-24', p, { done: true }));
  f.st.blocks.push(block('b4', '2027-02-02', 'morning', { fixed: true }));
  f.st.locks = [{ date: '2027-02-02', blocks: [f.st.blocks[3]] }];
  const r = learn.editLearn(f.st, f.source, planStudy(buildStudyModel(f.source, f.st, today).input),
    { type: 'retake', course: ids[0], readiness: 'partial', remaining: 8 }, '2027-01-30');
  assert.equal(r.error, null);
  assert.equal(r.state.start, '2027-01-30');
  assert.equal(r.state.choices[ids[0]].target, 11);
  assert.equal(r.state.choices[ids[0]].choice, 'b');
  assert.deepEqual(r.state.blocks.filter(b => b.done).map(b => b.id), ['b1', 'b2', 'b3']);
  assert.ok(r.state.blocks.filter(b => !b.done).every(b => b.date >= '2027-01-30' && b.date < '2027-02-02'));
  assert.equal(r.state.blocks.filter(b => !b.done).length + r.result.missing, 8);
  assert.deepEqual(r.state.locks, []);
});

test('next-day reload moves the horizon', t => {
  const f = fixture();
  f.st.choices[ids[0]].target = 25;
  const r = learn.replanLearn(f.st, f.source, today);
  const b = r.state.blocks.find(b => b.date === today);
  assert.ok(b);
  const done = learn.editLearn(r.state, f.source, r.result, { type: 'done', id: b.id, on: true }, today);
  let saved;
  storage(t, { value: { getItem: key => { assert.equal(key, learn.LEARN_KEY); return saved; },
    setItem: (key, value) => { assert.equal(key, 'afeka-sched-v1-learn'); saved = value; } } });
  assert.equal(learn.saveLearn(done.state), true);
  const state = learn.loadLearn(f.source, '2027-01-25');
  assert.ok(state.blocks.some(x => x.id === b.id && x.done));
  const next = learn.replanLearn(state, f.source, '2027-01-25');
  assert.ok(next.result.assignments.every(b => b.date >= '2027-01-25'));
  assert.ok(next.result.missing > done.result.missing);
  assert.equal(next.result.algorithmicShortfall, 0);
});

test('yesterday\'s unmarked block survives reload and late completion reduces need once', t => {
  const f = planned(), yesterday = f.state.blocks.find(b => b.date === today);
  assert.ok(yesterday);
  const saved = JSON.stringify(f.state);
  storage(t, { value: { getItem: () => saved } });
  const tomorrow = add(today, 1), loaded = learn.loadLearn(f.source, tomorrow);
  assert.deepEqual(loaded.blocks.find(b => b.id === yesterday.id), yesterday);
  const next = learn.replanLearn(loaded, f.source, tomorrow);
  assert.deepEqual(next.state.blocks.find(b => b.id === yesterday.id), yesterday);
  const input = buildStudyModel(f.source, next.state, tomorrow).input;
  assert.deepEqual(input.history, []);
  assert.deepEqual(input.fixed, []);
  assert.ok(next.result.slots.every(s => s.date >= tomorrow));
  const done = learn.editLearn(next.state, f.source, next.result,
    { type: 'done', id: yesterday.id, on: true }, tomorrow);
  assert.equal(done.error, null);
  assert.deepEqual(buildStudyModel(f.source, done.state, tomorrow).input.history,
    [{ ...yesterday, done: true }]);
  assert.equal(done.result.assignments.length + done.result.missing,
    next.result.assignments.length + next.result.missing - 1);
});

test('late-completion window retains seven days, clears commitments and expires eight-day-old blocks', t => {
  const f = fixture();
  f.st.blocks = [block('b1', add(today, -1), 'morning', { fixed: true }),
    block('b2', add(today, -7), 'evening'), block('b3', add(today, -8), 'evening')];
  f.st.locks = [{ date: add(today, -1), blocks: [f.st.blocks[0]] }];
  f.st.choices[ids[0]].target = 0;
  storage(t, { value: { getItem: () => JSON.stringify(f.st) } });
  const loaded = learn.loadLearn(f.source, today);
  assert.deepEqual(loaded.blocks, f.st.blocks.slice(0, 2).map(b => ({ ...b, fixed: false })));
  assert.deepEqual(loaded.locks, []);
  assert.equal(loaded.choices[ids[0]].target, 0);
  for (const missingInfo of [false, true]) {
    const source = structuredClone(f.source);
    if (missingInfo) source.courses[0].exams.a = null;
    const next = learn.replanLearn(loaded, source, today);
    assert.equal(next.missingInfo.length > 0, missingInfo);
    assert.deepEqual(next.state.blocks, loaded.blocks);
    const input = buildStudyModel(source, next.state, today).input;
    assert.deepEqual(input.history, []);
    assert.deepEqual(input.fixed, []);
    assert.ok(next.result.slots.every(s => s.date >= today));
  }
  const removed = { ...f.source, courses: [] };
  assert.deepEqual(learn.normalizeLearn(loaded, removed, today).blocks, []);
});

test('estimate converts remaining to total and rejects below fixed', () => {
  const f = fixture();
  f.st.blocks = ['morning', 'afternoon', 'evening'].map((p, i) => block(`b${i + 1}`, today, p, { done: true }));
  f.st.blocks.push(block('b4', '2027-01-25', 'morning', { fixed: true }), block('b5', '2027-01-25', 'afternoon'));
  f.st.locks = [{ date: '2027-01-25', blocks: f.st.blocks.slice(3) }];
  const p = learn.replanLearn(f.st, f.source, today);
  const r = learn.editLearn(p.state, f.source, p.result,
    { type: 'estimate', course: ids[0], readiness: 'partial', remaining: 5 }, today);
  assert.equal(r.error, null);
  assert.equal(r.state.choices[ids[0]].target, 8);
  assert.equal(r.state.blocks.filter(b => !b.done).length + r.result.missing, 5);
  const tooLow = learn.editLearn(p.state, f.source, p.result,
    { type: 'estimate', course: ids[0], readiness: 'partial', remaining: 1 }, today);
  assert.equal(tooLow.error, 'ההערכה צריכה לכלול את שעות הלימוד הקבועות שנותרו.');
  assert.doesNotMatch(tooLow.error, /בלוק/);
  for (const remaining of [1, -1, 0.5, NaN, 2000]) {
    const bad = learn.editLearn(p.state, f.source, p.result,
      { type: 'estimate', course: ids[0], readiness: 'partial', remaining }, today);
    assert.ok(bad.error);
    assert.equal(bad.state, p.state);
  }
  const lower = structuredClone(p.state);
  lower.choices[ids[0]].target = 0;
  assert.equal(learn.normalizeLearn(lower, f.source, today).choices[ids[0]].target, 5,
    'normalization raises target to all retained commitments');
});

test('refresher cooldown survives replanning', () => {
  const f = fixture();
  f.source.courses[0].exams.a.date = '2027-02-15';
  f.st.blocks = [block('b1', '2027-01-24', 'morning', { done: true, kind: 'refresher' })];
  f.st.choices[ids[0]].target = 20;
  for (const days of [5, 6, 7]) {
    const date = add('2027-01-24', days), r = learn.replanLearn(f.st, f.source, date);
    const reviews = r.state.blocks.filter(b => !b.done && b.kind === 'refresher');
    assert.ok(reviews.every(b => b.date >= '2027-01-31'));
    if (days === 7) assert.ok(reviews.some(b => b.date === date));
  }
});

test('teaching capacity above 1 is rejected', () => {
  const f = planned();
  for (const [day, values] of [['teaching', [0, 1]], ['ordinary', [0, 3]], ['friday', [0, 3]]]) {
    for (const blocks of values) {
      const r = act(f, { type: 'capacity', day, blocks });
      assert.equal(r.error, null);
      assert.equal(r.state.capacity[day], blocks);
      assert.equal(learn.normalizeLearn(r.state, f.source, today).capacity[day], blocks);
    }
    const blocks = day === 'teaching' ? 2 : 4;
    assert.equal(act(f, { type: 'capacity', day, blocks }).state, f.state);
    const corrupt = structuredClone(f.state);
    corrupt.capacity[day] = blocks;
    assert.deepEqual(learn.normalizeLearn(corrupt, f.source, today), emptyLearn(f.source, today));
  }
});

test('stable block IDs survive unchanged plans and moves', () => {
  const f = planned(), before = structuredClone(f.state);
  frozen(f.state); frozen(f.result); frozen(f.source);
  const again = learn.replanLearn(f.state, f.source, today);
  assert.deepEqual(again.state, before);
  const view = act(f, { type: 'view', view: 'grid' });
  assert.equal(view.result, f.result);
  assert.deepEqual(view.state.blocks, f.state.blocks);
  assert.equal(view.state.view, 'grid');
  const b = f.state.blocks[0];
  const slot = f.result.slots.find(s => !f.state.blocks.some(b => b.date === s.date && b.period === s.period));
  assert.ok(slot);
  const moved = act(f, { type: 'move', id: b.id, date: slot.date, period: slot.period });
  assert.equal(moved.error, null);
  assert.deepEqual(moved.state.blocks.find(x => x.id === b.id), { ...b, date: slot.date, period: slot.period, fixed: true });
  const againMoved = learn.replanLearn(moved.state, f.source, today);
  assert.deepEqual(againMoved.state, moved.state);
  const more = learn.editLearn(moved.state, f.source, moved.result,
    { type: 'estimate', course: ids[0], readiness: 'partial', remaining: 10 }, today);
  assert.ok(more.state.serial > moved.state.serial);
  const oldIds = new Set(moved.state.blocks.map(b => b.id));
  assert.ok(more.state.blocks.filter(b => !oldIds.has(b.id)).every(b => Number(b.id.slice(1)) > moved.state.serial));
  assert.deepEqual(f.state, before);
});

test('clearSaved covers Learn but leaves unrelated storage', t => {
  const store = { [learn.LEARN_KEY]: '{}', unrelated: 'keep', removeItem(key) { delete this[key]; } };
  storage(t, { value: store });
  clearSaved();
  assert.equal(Object.hasOwn(store, learn.LEARN_KEY), false);
  assert.equal(store.unrelated, 'keep');
});

test('missing metadata cannot bypass the fixed estimate minimum', () => {
  const f = fixture(2);
  f.source.courses[1].credits = null;
  f.st.choices[ids[1]].target = null;
  f.st.blocks = [block('b1', '2027-01-25', 'morning', { fixed: true }),
    block('b2', '2027-01-26', 'morning'), block('b3', '2027-01-27', 'morning')];
  f.st.locks = [{ date: '2027-01-26', blocks: [f.st.blocks[1]] }];
  const r = learn.replanLearn(f.st, f.source, today);
  assert.deepEqual(r.missingInfo, [ids[1]]);
  assert.deepEqual(r.state.blocks.map(b => b.id), ['b1', 'b2'], 'retain commitments while the model needs information');
  const bad = learn.editLearn(r.state, f.source, r.result,
    { type: 'estimate', course: ids[0], readiness: 'partial', remaining: 1 }, today);
  assert.ok(bad.error);
  assert.equal(bad.state, r.state);
});

test('unlocking a day preserves an explicit move but releases its other assignments', () => {
  const f = fixture();
  f.st.blocks = [block('b1', '2027-01-25', 'morning', { fixed: true }),
    block('b2', '2027-01-25', 'afternoon')];
  f.st.locks = [{ date: '2027-01-25', blocks: [...f.st.blocks] }];
  const r = learn.replanLearn(f.st, f.source, today);
  const unlocked = learn.editLearn(r.state, f.source, r.result, { type: 'lock', date: '2027-01-25', on: false }, today);
  assert.deepEqual(unlocked.state.locks, []);
  const fixed = buildStudyModel(f.source, unlocked.state, today).input.fixed;
  assert.deepEqual(fixed.map(b => b.id), ['b1']);
  assert.equal(fixed[0].date, '2027-01-25');
  assert.equal(fixed[0].period, 'morning');
  const marked = learn.editLearn(r.state, f.source, r.result, { type: 'done', id: 'b2', on: true }, today);
  const model = buildStudyModel(f.source, marked.state, today);
  assert.deepEqual(model.input.history.map(b => b.id), ['b2']);
  assert.deepEqual(model.input.fixed.map(b => b.id), ['b1']);
  const undone = learn.editLearn(marked.state, f.source, marked.result, { type: 'done', id: 'b2', on: false }, today);
  assert.deepEqual(buildStudyModel(f.source, undone.state, today).input.fixed.map(b => b.id).sort(), ['b1', 'b2']);
});

test('start and Saturday edits use legal source dates without mutating inputs', () => {
  const f = planned(), before = structuredClone(f.state);
  const start = act(f, { type: 'start', date: '2027-01-27' });
  assert.equal(start.error, null);
  assert.equal(start.state.start, '2027-01-27');
  assert.ok(start.result.assignments.every(b => b.date >= '2027-01-27'));
  const sat = act(f, { type: 'saturday', on: true }, '2027-01-23');
  assert.equal(sat.error, null);
  assert.equal(sat.state.saturday, true);
  for (const action of [{ type: 'start', date: '0001-01-01' }, { type: 'start', date: '9999-12-31' },
    { type: 'start', date: '2027-02-30' }, { type: 'saturday', on: 1 }]) {
    const bad = act(f, action);
    assert.ok(bad.error);
    assert.equal(bad.state, f.state);
  }
  const distant = { ...f.state, start: '0001-01-01' };
  const r = learn.replanLearn(distant, f.source, today);
  assert.ok(r.result.days.length < 400, 'persisted starts cannot manufacture millennia of capacity');
  assert.deepEqual(f.state, before);
});

test('lock copies deduplicate by ID and slot and completed history sets the target floor', () => {
  const f = fixture();
  const done = block('b9', today, 'morning', { done: true, kind: 'refresher' });
  f.st.blocks = [done];
  f.st.locks = [{ date: today, blocks: [{ ...done, done: false }] }];
  f.st.choices[ids[0]].target = 0;
  const r = learn.replanLearn(f.st, f.source, today);
  assert.deepEqual(r.state.blocks, [done]);
  assert.equal(r.state.choices[ids[0]].target, 1);
  assert.equal(r.result.metrics[0].planned, 1);
  assert.equal(r.state.serial, 9);
  assert.deepEqual(buildStudyModel(f.source, r.state, today).input.history, [done]);
  assert.deepEqual(learn.normalizeLearn(r.state, f.source, today), r.state);
});

// Issue 67: the seven days are counted from today, not from the start the student chose.
test('a start pushed later leaves no planned study before it, and keeps what was missed last week', () => {
  const { source } = fixture(2), today = '2027-01-12';
  const planned = learn.replanLearn(emptyLearn(source, today), source, today);
  assert.ok(planned.state.blocks.some(b => b.date >= today && b.date < '2027-01-20'), 'there is study to push');
  const missed = { ...block('b900', '2027-01-08', 'evening'), course: source.courses[0].id };
  const old = { ...block('b901', '2027-01-04', 'evening'), course: source.courses[0].id };
  const state = { ...planned.state, serial: 901, blocks: [old, missed, ...planned.state.blocks] };
  const next = learn.editLearn(state, source, planned.result, { type: 'start', date: '2027-01-20' }, today);
  assert.equal(next.error, null);
  assert.deepEqual(next.state.blocks.filter(b => b.date >= today && b.date < '2027-01-20'), [], 'nothing ahead, before the new start');
  assert.ok(next.state.blocks.some(b => b.id === 'b900'), 'last week’s missed study stays');
  assert.ok(!next.state.blocks.some(b => b.id === 'b901'), 'older than a week goes');
  assert.ok(next.state.blocks.some(b => b.date >= '2027-01-20'));
});

// Issue 68: "start earlier" is offered only when it adds hours, and the page can say from when each course opens.
test('an earlier start is offered only when it covers more', () => {
  const { source } = fixture(2), today = '2026-12-22';
  const opens = learn.studyOpens(source, emptyLearn(source, today), today);
  assert.deepEqual(opens, [{ date: add(source.courses[0].teachingEnd, -13), courses: ids }]);
  const open = opens[0].date;
  const hungry = st => { for (const c of source.courses) choice(st, c.id, { target: 40 }); return st; };
  const at = start => {
    const st = hungry(emptyLearn(source, start)), planned = learn.replanLearn(st, source, today);
    return { missing: planned.result.missing, offer: learn.earlierStart(source, planned.state, planned.result, today) };
  };
  assert.ok(at(today).missing > 0);
  assert.equal(at(today).offer, null, 'today already');
  assert.equal(at('2027-01-01').missing, at(today).missing);
  assert.equal(at('2027-01-01').offer, null, 'before the courses open: an earlier start changes nothing');
  assert.equal(at(add(open, 5)).offer, open, 'after they open: the day that covers the most');
  const enough = learn.replanLearn(emptyLearn(source, add(open, 1)), source, today);
  if (!enough.result.missing) assert.equal(learn.earlierStart(source, enough.state, enough.result, today), null);
  const mastered = emptyLearn(source, today);
  choice(mastered, ids[0], { readiness: 'mastered' });
  assert.deepEqual(learn.studyOpens(source, mastered, today).map(o => o.courses), [[ids[1]], [ids[0]]]);
});
